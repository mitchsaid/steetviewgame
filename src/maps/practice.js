// Practice world: a synthetic grid of streets drawn without any Google services.
// It lets you play-test the rules (and develop) with no API key and no billing.

import { createGridWorld } from './gridWorld.js';
import { normalizeHeading } from '../engine/geo.js';
import { MARKER_COLORS } from '../ui/colors.js';

export function practiceWorld(centre) {
  const grid = createGridWorld(centre);

  function createView(el) {
    el.classList.add('practice-view');
    el.innerHTML = `
      <div class="pv-sky"></div><div class="pv-ground"></div>
      <div class="pv-streets"></div>
      <div class="pv-compass"><div class="pv-strip"></div></div>
      <div class="pv-label">Practice street · drag to look around</div>`;
    const streets = el.querySelector('.pv-streets');
    const strip = el.querySelector('.pv-strip');
    let pov = { heading: 0, pitch: 0, zoom: 1 };
    let node = null;
    const listeners = [];
    const emit = () => listeners.forEach((cb) => cb());

    function paint() {
      const w = el.clientWidth || 1;
      const fov = 180 / 2 ** pov.zoom;
      strip.style.transform = `translateX(${-((pov.heading / 360) * 1440) + w / 2}px)`;
      // Draw an opening for each street you could walk down.
      streets.innerHTML = '';
      for (const l of node?.links || []) {
        let d = normalizeHeading(l.heading - pov.heading);
        if (d > 180) d -= 360;
        if (Math.abs(d) > fov / 2 + 20) continue;
        const x = w / 2 + (Math.tan((d * Math.PI) / 180) / Math.tan(((fov / 2) * Math.PI) / 180)) * (w / 2);
        const road = document.createElement('div');
        road.className = 'pv-road';
        road.style.left = `${x}px`;
        streets.appendChild(road);
      }
    }

    let drag = null;
    el.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, h: pov.heading };
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!drag) return;
      pov = { ...pov, heading: normalizeHeading(drag.h - (e.clientX - drag.x) * 0.3) };
      paint();
      emit();
    });
    el.addEventListener('pointerup', () => (drag = null));
    window.addEventListener('resize', paint);

    // Compass strip: N/E/S/W labels repeated so it can scroll forever.
    strip.innerHTML = Array.from({ length: 3 }, () =>
      ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'].map((t) => `<span>${t}</span>`).join(''),
    ).join('');
    strip.style.marginLeft = '-1440px';

    return {
      show(n, heading) {
        node = n;
        pov = { ...pov, heading: normalizeHeading(heading) };
        paint();
        emit();
      },
      getPov: () => pov,
      onPov: (cb) => listeners.push(cb),
    };
  }

  // Simple canvas maps for the mini-map, the replay and the arena picker.
  function canvasMap(el, { zoomMetres = 180 } = {}) {
    const canvas = document.createElement('canvas');
    canvas.className = 'practice-map';
    el.innerHTML = '';
    el.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    let view = { centre, span: zoomMetres };
    const mLat = 111320;
    const mLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);
    const project = (p) => {
      const w = canvas.width;
      const h = canvas.height;
      const s = Math.min(w, h) / view.span;
      return [w / 2 + (p.lng - view.centre.lng) * mLng * s, h / 2 - (p.lat - view.centre.lat) * mLat * s];
    };
    function frame() {
      const r = window.devicePixelRatio || 1;
      canvas.width = el.clientWidth * r;
      canvas.height = el.clientHeight * r;
      ctx.fillStyle = '#e9e4da';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      // Streets
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(3, (canvas.width / view.span) * 8);
      ctx.lineCap = 'round';
      const { extent, block, spacing } = grid;
      for (let k = -extent; k <= extent; k += block) {
        const a = grid.node(grid.id(k, -extent));
        const b = grid.node(grid.id(k, extent));
        const c = grid.node(grid.id(-extent, k));
        const d = grid.node(grid.id(extent, k));
        for (const [p, q] of [[a, b], [c, d]]) {
          ctx.beginPath();
          ctx.moveTo(...project(p));
          ctx.lineTo(...project(q));
          ctx.stroke();
        }
      }
      return { ctx, project, r: window.devicePixelRatio || 1, spacing };
    }
    function dot({ ctx, project, r }, p, color, size = 7, alpha = 1, label) {
      const [x, y] = project(p);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 * r;
      ctx.beginPath();
      ctx.arc(x, y, size * r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      if (label) {
        ctx.fillStyle = '#fff';
        ctx.font = `bold ${10 * r}px system-ui`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, x, y + 0.5);
      }
      ctx.globalAlpha = 1;
    }
    return { canvas, frame, dot, project, setView: (v) => (view = { ...view, ...v }) };
  }

  function createMiniMap(el) {
    const m = canvasMap(el);
    return {
      render({ centre: c, heading, items }) {
        m.setView({ centre: c });
        const f = m.frame();
        for (const it of items) {
          if (it.kind === 'ping') {
            const [x, y] = f.project(it);
            const rad = (it.radius / 180) * Math.min(m.canvas.width, m.canvas.height);
            f.ctx.fillStyle = 'rgba(255,59,107,0.15)';
            f.ctx.strokeStyle = '#ff3b6b';
            f.ctx.lineWidth = 2 * f.r;
            f.ctx.beginPath();
            f.ctx.arc(x, y, rad, 0, Math.PI * 2);
            f.ctx.fill();
            f.ctx.stroke();
          } else {
            const s = MARKER_COLORS[it.kind];
            m.dot(f, it, s.color, s.size, s.opacity, s.label);
          }
        }
        // Me, with a heading wedge.
        const [x, y] = f.project(c);
        f.ctx.save();
        f.ctx.translate(x, y);
        f.ctx.rotate((heading * Math.PI) / 180);
        f.ctx.fillStyle = MARKER_COLORS.me.color;
        f.ctx.strokeStyle = '#fff';
        f.ctx.lineWidth = 2 * f.r;
        f.ctx.beginPath();
        f.ctx.moveTo(0, -11 * f.r);
        f.ctx.lineTo(7 * f.r, 7 * f.r);
        f.ctx.lineTo(-7 * f.r, 7 * f.r);
        f.ctx.closePath();
        f.ctx.fill();
        f.ctx.stroke();
        f.ctx.restore();
      },
    };
  }

  function createReplayMap(el, history, escape) {
    const m = canvasMap(el, { zoomMetres: 420 });
    const all = history.flatMap((h) => [h.runner, h.chaser]).concat(escape ? [escape] : []);
    const mid = { lat: all.reduce((s, p) => s + p.lat, 0) / all.length, lng: all.reduce((s, p) => s + p.lng, 0) / all.length };
    m.setView({ centre: mid });
    return {
      draw(upTo) {
        const f = m.frame();
        if (escape) m.dot(f, escape, MARKER_COLORS.escape.color, 9, 1, 'E');
        for (const role of ['runner', 'chaser']) {
          const path = history.slice(0, upTo + 1).map((h) => h[role]);
          f.ctx.strokeStyle = MARKER_COLORS[role].color;
          f.ctx.lineWidth = 5 * f.r;
          f.ctx.lineJoin = 'round';
          f.ctx.beginPath();
          path.forEach((p, i) => (i ? f.ctx.lineTo(...f.project(p)) : f.ctx.moveTo(...f.project(p))));
          f.ctx.stroke();
          m.dot(f, path.at(-1), MARKER_COLORS[role].color, 7);
        }
      },
    };
  }

  function createPicker(el) {
    el.innerHTML = '<div class="picker-note">Practice mode uses a made-up street grid, so there is nothing to pick. Add a Maps key to choose a real place.</div>';
    return { setCentre() {} };
  }

  return {
    kind: 'practice',
    node: async (pano) => grid.node(pano),
    snap: async (p, radius) => grid.snap(p, radius),
    createView,
    createMiniMap,
    createReplayMap,
    createPicker,
  };
}
