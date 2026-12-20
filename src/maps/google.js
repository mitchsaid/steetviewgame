import { MARKER_COLORS } from '../ui/colors.js';

// Google Maps world: Street View panoramas are the board, their links are the moves.
// Google's terms don't allow caching imagery, so we only keep link metadata in memory
// for the current page session, and every view streams live from Google.

let loading = null;

export function loadGoogleMaps(key) {
  if (window.google?.maps?.StreetViewService) return Promise.resolve(window.google.maps);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const cb = `__scMapsReady${Date.now()}`;
    window[cb] = () => resolve(window.google.maps);
    window.gm_authFailure = () => {
      document.dispatchEvent(new CustomEvent('maps-auth-failure'));
    };
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=${cb}`;
    s.async = true;
    s.onerror = () => reject(new Error('Could not load Google Maps. Check your connection and API key.'));
    document.head.appendChild(s);
  });
  return loading;
}

export async function googleWorld(key) {
  const maps = await loadGoogleMaps(key);
  const sv = new maps.StreetViewService();
  const cache = new Map();

  const toNode = (data) => {
    const node = {
      pano: data.location.pano,
      lat: data.location.latLng.lat(),
      lng: data.location.latLng.lng(),
      links: (data.links || []).filter((l) => l.pano).map((l) => ({ pano: l.pano, heading: Number(l.heading) || 0 })),
      description: data.location.description || '',
    };
    cache.set(node.pano, node);
    return node;
  };

  // Prefer Google's own car/trekker imagery: user photospheres have no links to walk along.
  const sourceOpts = () =>
    maps.StreetViewSource?.GOOGLE ? { sources: [maps.StreetViewSource.GOOGLE] } : { source: maps.StreetViewSource?.OUTDOOR };

  async function node(pano) {
    if (cache.has(pano)) return cache.get(pano);
    try {
      const { data } = await sv.getPanorama({ pano });
      return toNode(data);
    } catch {
      return null;
    }
  }

  async function snap(latLng, radius = 60) {
    try {
      const { data } = await sv.getPanorama({
        location: latLng,
        radius,
        preference: maps.StreetViewPreference.NEAREST,
        ...sourceOpts(),
      });
      return toNode(data);
    } catch {
      return null;
    }
  }

  function createView(el) {
    const pano = new maps.StreetViewPanorama(host(el), {
      // Street View's own arrows are how you pick a move. Clicking the ground is off,
      // so you can only step along real links.
      linksControl: true,
      clickToGo: false,
      disableDefaultUI: true,
      showRoadLabels: false,
      addressControl: false,
      motionTracking: false,
      motionTrackingControl: false,
      disableDoubleClickZoom: true,
      scrollwheel: true,
      visible: true,
    });
    let expected = null; // the pano the game wants on screen
    const navListeners = [];
    pano.addListener('pano_changed', () => {
      const id = pano.getPano();
      if (!id || id === expected) return;
      // The player clicked an arrow. Ask the game whether that's a legal move.
      const ok = navListeners.some((cb) => cb(id));
      if (ok) expected = id;
      else pano.setPano(expected);
    });
    return {
      arrows: true,
      // Hide the arrows when there's no walking to do (a standoff, game over).
      setArrows(on) {
        if (pano.get('linksControl') !== on) pano.setOptions({ linksControl: on });
      },
      show(n, heading) {
        expected = n.pano;
        if (pano.getPano() !== n.pano) pano.setPano(n.pano);
        pano.setPov({ heading, pitch: 0 });
        pano.setZoom(1);
      },
      getPov() {
        const pov = pano.getPov();
        return { heading: pov.heading, pitch: pov.pitch, zoom: pano.getZoom() ?? 1 };
      },
      onPov(cb) {
        pano.addListener('pov_changed', cb);
        pano.addListener('zoom_changed', cb);
      },
      // cb(panoId) -> true to accept the step, false to snap back.
      onNavigate(cb) {
        navListeners.push(cb);
      },
    };
  }

  // Google rewrites its container's inline styles (position: relative, overflow) and
  // stacks its own layers with z-index. Give it a fresh inner box so our layout
  // (position: absolute overlays, the round mini-map) is never touched.
  function host(el) {
    el.innerHTML = '';
    const inner = document.createElement('div');
    inner.className = 'gm-host';
    inner.style.width = '100%';
    inner.style.height = '100%';
    el.appendChild(inner);
    return inner;
  }

  function mapOpts(extra) {
    return {
      disableDefaultUI: true,
      clickableIcons: false,
      gestureHandling: 'greedy',
      mapTypeId: 'roadmap',
      styles: [{ featureType: 'poi', stylers: [{ visibility: 'off' }] }],
      ...extra,
    };
  }

  function createMiniMap(el) {
    const map = new maps.Map(host(el), mapOpts({ zoom: 17, gestureHandling: 'none', keyboardShortcuts: false }));
    let overlays = [];
    return {
      render({ centre, heading, items }) {
        overlays.forEach((o) => o.setMap(null));
        overlays = [];
        map.setCenter(centre);
        overlays.push(marker(map, centre, { kind: 'me', heading }));
        for (const it of items) {
          if (it.kind === 'ping') {
            overlays.push(new maps.Circle({ map, center: it, radius: it.radius, strokeColor: '#ff3b6b', strokeWeight: 2, fillColor: '#ff3b6b', fillOpacity: 0.15 }));
          } else {
            overlays.push(marker(map, it, it));
          }
        }
      },
    };
  }

  function createReplayMap(el, history, escape) {
    const map = new maps.Map(host(el), mapOpts({ zoom: 17 }));
    const bounds = new maps.LatLngBounds();
    history.forEach((h) => {
      bounds.extend(h.runner);
      bounds.extend(h.chaser);
    });
    if (escape) bounds.extend(escape);
    map.fitBounds(bounds, 40);
    const lines = {
      runner: new maps.Polyline({ map, path: [], strokeColor: '#ff9f1c', strokeWeight: 5 }),
      chaser: new maps.Polyline({ map, path: [], strokeColor: '#7b5cff', strokeWeight: 5 }),
    };
    if (escape) marker(map, escape, { kind: 'escape' });
    const dots = { runner: marker(map, history[0].runner, { kind: 'runner' }), chaser: marker(map, history[0].chaser, { kind: 'chaser' }) };
    return {
      draw(upTo) {
        for (const role of ['runner', 'chaser']) {
          const path = history.slice(0, upTo + 1).map((h) => h[role]);
          lines[role].setPath(path);
          dots[role].setPosition(path.at(-1));
        }
      },
    };
  }

  function createPicker(el, centre, onPick) {
    const map = new maps.Map(host(el), mapOpts({ zoom: 15, center: centre, disableDefaultUI: false, streetViewControl: false, mapTypeControl: false }));
    const layer = new maps.StreetViewCoverageLayer();
    layer.setMap(map);
    let pin = null;
    map.addListener('click', (e) => {
      const p = { lat: e.latLng.lat(), lng: e.latLng.lng() };
      if (pin) pin.setMap(null);
      pin = marker(map, p, { kind: 'escape' });
      onPick(p);
    });
    return { setCentre: (c) => map.setCenter(c) };
  }

  // Map dots drawn as small HTML overlays. This avoids google.maps.Marker (deprecated)
  // and AdvancedMarkerElement (which needs a cloud Map ID you'd have to create).
  class Dot extends maps.OverlayView {
    constructor(map, pos, { kind, heading }) {
      super();
      const style = MARKER_COLORS[kind] || MARKER_COLORS.me;
      this.pos = pos;
      this.el = document.createElement('div');
      this.el.className = `map-dot ${kind}`;
      if (kind === 'me' && typeof heading === 'number') {
        this.el.innerHTML = `<div class="map-arrow" style="transform:rotate(${heading}deg);border-bottom-color:${style.color}"></div>`;
      } else {
        const d = style.size * 2;
        Object.assign(this.el.style, { width: `${d}px`, height: `${d}px`, background: style.color, opacity: style.opacity });
        this.el.textContent = style.label || '';
      }
      this.setMap(map);
    }
    onAdd() {
      this.getPanes().overlayMouseTarget.appendChild(this.el);
    }
    draw() {
      const p = this.getProjection()?.fromLatLngToDivPixel(new maps.LatLng(this.pos));
      if (!p) return;
      this.el.style.left = `${p.x}px`;
      this.el.style.top = `${p.y}px`;
    }
    onRemove() {
      this.el.remove();
    }
    setPosition(pos) {
      this.pos = pos;
      this.draw();
    }
  }

  function marker(map, pos, opts) {
    return new Dot(map, pos, opts);
  }

  return { kind: 'google', node, snap, createView, createMiniMap, createReplayMap, createPicker };
}

