// Small, dependency-free geo helpers so the game engine can run anywhere
// (browser, tests, a future server) without the Google Maps geometry library.

const R = 6371008.8; // mean Earth radius in metres
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

/** Great-circle distance in metres between two {lat, lng} points. */
export function distance(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing from a to b in degrees, 0..360 (0 = north, 90 = east). */
export function bearing(a, b) {
  const φ1 = toRad(a.lat);
  const φ2 = toRad(b.lat);
  const Δλ = toRad(b.lng - a.lng);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return normalizeHeading(toDeg(Math.atan2(y, x)));
}

/** Point reached by travelling `metres` from `p` along `headingDeg`. */
export function offset(p, metres, headingDeg) {
  const δ = metres / R;
  const θ = toRad(headingDeg);
  const φ1 = toRad(p.lat);
  const λ1 = toRad(p.lng);
  const φ2 = Math.asin(Math.sin(φ1) * Math.cos(δ) + Math.cos(φ1) * Math.sin(δ) * Math.cos(θ));
  const λ2 =
    λ1 + Math.atan2(Math.sin(θ) * Math.sin(δ) * Math.cos(φ1), Math.cos(δ) - Math.sin(φ1) * Math.sin(φ2));
  return { lat: toDeg(φ2), lng: ((toDeg(λ2) + 540) % 360) - 180 };
}

export function normalizeHeading(h) {
  return ((h % 360) + 360) % 360;
}

/** Signed smallest difference b - a in degrees, in (-180, 180]. */
export function angleDiff(a, b) {
  let d = normalizeHeading(b) - normalizeHeading(a);
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

/** "ahead" | "right" | "behind" | "left", for a target bearing relative to a facing. */
export function relativeDirection(facing, targetBearing) {
  const d = angleDiff(facing, targetBearing);
  if (Math.abs(d) <= 45) return 'ahead';
  if (Math.abs(d) >= 135) return 'behind';
  return d > 0 ? 'right' : 'left';
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export function compassName(h) {
  return COMPASS[Math.round(normalizeHeading(h) / 45) % 8];
}
