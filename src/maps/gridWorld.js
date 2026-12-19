// A synthetic city-block world: a graph shaped like Street View data, with no network.
// Used by practice mode (no Maps key) and by the engine tests.

import { offset } from '../engine/geo.js';

export function createGridWorld(centre, { spacing = 10, block = 6, extent = 36 } = {}) {
  const exists = (i, j) => Math.abs(i) <= extent && Math.abs(j) <= extent && (i % block === 0 || j % block === 0);
  const id = (i, j) => `g:${i}:${j}`;
  const parse = (pano) => {
    const m = /^g:(-?\d+):(-?\d+)$/.exec(pano || '');
    return m ? [Number(m[1]), Number(m[2])] : null;
  };
  const pos = (i, j) => offset(offset(centre, j * spacing, 0), i * spacing, 90);
  const metresPerDegLat = 111320;
  const metresPerDegLng = 111320 * Math.cos((centre.lat * Math.PI) / 180);

  function node(pano) {
    const ij = parse(pano);
    if (!ij || !exists(...ij)) return null;
    const [i, j] = ij;
    const links = [
      [0, 1, 0],
      [1, 0, 90],
      [0, -1, 180],
      [-1, 0, 270],
    ]
      .filter(([di, dj]) => exists(i + di, j + dj))
      .map(([di, dj, heading]) => ({ pano: id(i + di, j + dj), heading }));
    return { pano, ...pos(i, j), links };
  }

  function snap(p, radius = 60) {
    const x = ((p.lng - centre.lng) * metresPerDegLng) / spacing;
    const y = ((p.lat - centre.lat) * metresPerDegLat) / spacing;
    let best = null;
    const r = Math.ceil(radius / spacing);
    for (let i = Math.round(x) - r; i <= Math.round(x) + r; i++) {
      for (let j = Math.round(y) - r; j <= Math.round(y) + r; j++) {
        if (!exists(i, j)) continue;
        const d = Math.hypot(i - x, j - y) * spacing;
        if (d <= radius && (!best || d < best.d)) best = { d, i, j };
      }
    }
    return best ? node(id(best.i, best.j)) : null;
  }

  return { node, snap, id, isGrid: true, spacing, block, extent, centre };
}
