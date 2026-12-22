// Draws the opponent inside your panorama: placed by bearing, scaled by distance,
// and drawn from the front, back or side depending on which way they face.

import { angleDiff, bearing } from '../engine/geo.js';
import { SIZES } from '../art/sizes.js';

// Noir sprites cut from the Nano Banana sheets: src/art/<role>-<pose>.webp.
const ART = import.meta.glob('../art/*.webp', { eager: true, query: '?url', import: 'default' });
const STANDING = 300; // px height of a standing figure in the art

// Knife poses fall back to the closest gun-sheet pose until their own art exists.
const STAND_IN = { slash: 'charge', lunge: 'charge', parry: 'side', creep: 'side', hold: 'front', slip: 'flee', 'knife-ready': 'front', 'knife-hit': 'hit', break: 'slip' };

function artKey(role, pose) {
  if (ART[`../art/${role}-${pose}.webp`]) return `${role}-${pose}`;
  if (STAND_IN[pose] && ART[`../art/${role}-${STAND_IN[pose]}.webp`]) return `${role}-${STAND_IN[pose]}`;
  return null;
}

export function artUrl(role, pose) {
  const k = artKey(role, pose);
  return k ? ART[`../art/${k}.webp`] : null;
}

/** Size of the art for a pose, relative to a standing figure (height 1). */
export function artScale(role, pose) {
  const [w, h] = SIZES[artKey(role, pose)] || [STANDING * 0.5, STANDING];
  return { w: w / STANDING, h: h / STANDING };
}

/** The figure for role + pose: the noir art when we have it, otherwise the simple drawing. */
export function figure(role, pose, cls = '') {
  const url = artUrl(role, pose);
  if (url) return `<img class="fig art ${cls}" src="${url}" alt="" draggable="false">`;
  return figureSvg(role, pose === 'front' || pose === 'back' ? pose : pose === 'aim' ? 'front' : 'side');
}

const EYE_HEIGHT = 2.5; // metres: Street View cameras sit roughly this high
const PERSON_HEIGHT = 1.75;
const SIZE_BOOST = 1.5;
const rad = (d) => (d * Math.PI) / 180;

export function figureSvg(role, pose) {
  const body = role === 'runner' ? '#ff9f1c' : '#7b5cff';
  const dark = role === 'runner' ? '#c46a00' : '#4a2fc2';
  const skin = '#f1c7a5';
  const legs = '#2b2d42';
  if (pose === 'side') {
    return `<svg viewBox="0 0 60 175" xmlns="http://www.w3.org/2000/svg">
      <ellipse cx="30" cy="172" rx="22" ry="3" fill="rgba(0,0,0,.35)"/>
      <path d="M24 108 L16 168 L26 168 L31 116 Z" fill="${legs}"/>
      <path d="M32 108 L44 166 L34 168 L27 116 Z" fill="${legs}"/>
      <rect x="18" y="40" width="26" height="72" rx="11" fill="${body}"/>
      <path d="M36 52 L48 86 L42 90 L30 60 Z" fill="${dark}"/>
      <circle cx="31" cy="22" r="15" fill="${skin}"/>
      <path d="M16 22 a15 15 0 0 1 30 -5 L30 18 Z" fill="${dark}"/>
      <circle cx="40" cy="22" r="2" fill="#222"/>
      <path d="M45 24 l4 3 l-4 1 Z" fill="${skin}"/>
    </svg>`;
  }
  const face =
    pose === 'front'
      ? `<circle cx="24" cy="22" r="2.2" fill="#222"/><circle cx="36" cy="22" r="2.2" fill="#222"/><path d="M24 31 q6 4 12 0" stroke="#222" stroke-width="2" fill="none"/>`
      : `<path d="M15 24 a15 15 0 0 1 30 0 v4 a15 12 0 0 1 -30 0 Z" fill="${dark}"/>`;
  return `<svg viewBox="0 0 60 175" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="30" cy="172" rx="22" ry="3" fill="rgba(0,0,0,.35)"/>
    <rect x="17" y="106" width="11" height="62" rx="5" fill="${legs}"/>
    <rect x="32" y="106" width="11" height="62" rx="5" fill="${legs}"/>
    <rect x="12" y="40" width="36" height="72" rx="13" fill="${body}"/>
    <rect x="4" y="46" width="10" height="52" rx="5" fill="${dark}"/>
    <rect x="46" y="46" width="10" height="52" rx="5" fill="${dark}"/>
    <circle cx="30" cy="24" r="15" fill="${skin}"/>
    ${face}
  </svg>`;
}

/** Which side of them you're looking at: 'front' | 'back' | 'side' (+ flip). */
export function poseOf(opponent, viewer) {
  const towardViewer = bearing(opponent, viewer);
  const d = angleDiff(opponent.facing, towardViewer);
  if (Math.abs(d) <= 50) return { pose: 'front', flip: false };
  if (Math.abs(d) >= 130) return { pose: 'back', flip: false };
  // The side drawing faces right. d > 0 means they face towards the viewer's right.
  return { pose: 'side', flip: d < 0 };
}

/**
 * Screen placement for a person `distance` metres away at `targetBearing`,
 * given the panorama POV and the viewport size. Returns null when off screen.
 */
export function project({ heading, pitch = 0, zoom = 1 }, w, h, targetBearing, distance) {
  const hfov = Math.min(170, 180 / 2 ** zoom);
  const halfH = rad(hfov / 2);
  const halfV = Math.atan(Math.tan(halfH) * (h / w));
  const dx = angleDiff(heading, targetBearing);
  if (Math.abs(dx) > hfov / 2 + 8) return null;
  const x = w / 2 + (Math.tan(rad(dx)) / Math.tan(halfH)) * (w / 2);
  // Angle below the horizon of a point at this height, shifted by camera pitch (up = positive).
  const toY = (heightAboveGround) => {
    const below = Math.atan((EYE_HEIGHT - heightAboveGround) / Math.max(distance, 1));
    return h / 2 + (Math.tan(below + rad(pitch)) / Math.tan(halfV)) * (h / 2);
  };
  const feet = toY(0);
  const head = toY(PERSON_HEIGHT);
  // Drawn a little larger than life so a figure down the street still reads on a phone.
  return { x, feet, height: Math.max(48, (feet - head) * SIZE_BOOST) };
}

export function renderSprite(layer, view, pov) {
  if (!view.opponent) {
    layer.innerHTML = '';
    return;
  }
  const { opponent, me } = view;
  const w = layer.clientWidth;
  const h = layer.clientHeight;
  const p = project(pov, w, h, opponent.bearing, opponent.distance);
  // Right on top of you: keep them on screen rather than towering out of the frame.
  if (p && p.height > h * 0.85) {
    p.feet = Math.min(p.feet, h);
    p.height = h * 0.85;
  }
  if (!p) {
    const side = angleDiff(pov.heading, opponent.bearing) > 0 ? 'right' : 'left';
    layer.innerHTML = `<div class="offscreen ${side}${opponent.ghost ? ' ghost' : ''}">${side === 'left' ? '◀' : ''} ${Math.round(opponent.distance)} m ${side === 'right' ? '▶' : ''}</div>`;
    return;
  }
  let { pose, flip } = poseOf(opponent, me);
  // Face to face in a duel standoff: they've drawn on you.
  if (view.phase === 'standoff' && pose === 'front') pose = view.weapon === 'knife' ? 'knife-ready' : 'aim';
  if (view.phase === 'standoff' && pose === 'side' && view.weapon === 'knife') pose = 'creep';
  const oppRole = view.role === 'runner' ? 'chaser' : 'runner';
  const sc = artUrl(oppRole, pose) ? artScale(oppRole, pose) : { w: 60 / 175, h: 1 };
  const width = p.height * sc.w;
  const ghost = opponent.ghost ? ' ghost' : '';
  layer.innerHTML = `<div class="sprite${ghost}" style="left:${p.x - width / 2}px;top:${p.feet - p.height}px;width:${width}px;height:${p.height}px;${flip ? 'transform:scaleX(-1)' : ''}">
      ${figure(oppRole, pose)}
    </div>
    <div class="sprite-tag${ghost}" style="left:${p.x}px;top:${p.feet - p.height - 26}px">${view.opponentName || (oppRole === 'runner' ? 'Runner' : 'Chaser')} · ${Math.round(opponent.distance)} m${ghost ? ' · hidden' : ''}</div>`;
}
