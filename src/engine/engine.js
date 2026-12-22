// The game engine: pure functions over plain data. No DOM, no Google, no Firebase.
//
// A "node" is one Street View panorama:
//   { pano: string, lat: number, lng: number, links: [{ pano: string, heading: number }] }
//
// An "action" is what a player secretly locks in for a turn:
//   { kind: 'move', to: panoId }          step along one of your node's links
//   { kind: 'wait', facing: degrees }     stay put, look in that direction
//   { kind: 'tag',  facing: degrees }     Chaser only: stay put and try to grab the Runner

import { RULES } from './rules.js';
import { resolveDuelTurn, COMBAT_MOVES, KNIFE_MOVES, knifeMoves } from './duel.js';
import { angleDiff, bearing, distance, offset, relativeDirection, compassName } from './geo.js';

export const ROLES = ['runner', 'chaser'];
export const other = (role) => (role === 'runner' ? 'chaser' : 'runner');

/** Build the opening state from three snapped nodes. `seed` makes pings deterministic. */
export function createGame({ runner, chaser, escape, seed = 1, pingEvery, mode = 'chase', weapon = 'gun', rules = RULES }) {
  const runnerFacing = mode === 'duel' ? bearing(runner, chaser) : bearing(runner, escape);
  const chaserFacing = bearing(chaser, runner);
  const state = {
    turn: 1,
    turnLimit: rules.turnLimit,
    pingEvery: pingEvery || rules.pingEvery,
    seed,
    status: 'playing',
    winner: null,
    reason: null,
    escape: pick(escape),
    players: {
      runner: { ...nodeOf(runner), facing: snapFacing(runner, runnerFacing) },
      chaser: { ...nodeOf(chaser), facing: snapFacing(chaser, chaserFacing) },
    },
    intel: { runner: {}, chaser: {} },
    events: { runner: [{ type: 'start', role: 'runner' }], chaser: [{ type: 'start', role: 'chaser' }] },
    history: [{ turn: 0, runner: pick(runner), chaser: pick(chaser) }],
  };
  if (mode === 'duel') {
    state.mode = 'duel';
    state.weapon = weapon === 'knife' ? 'knife' : 'gun';
    state.phase = 'hunt';
    state.turnLimit = rules.duel.turnLimit;
    state.hp = { runner: rules.duel.hits, chaser: rules.duel.hits };
    state.events = { runner: [{ type: 'start', role: 'runner', mode: 'duel', weapon: state.weapon }], chaser: [{ type: 'start', role: 'chaser', mode: 'duel', weapon: state.weapon }] };
  }
  return state;
}

/** Pano ids whose node data the resolver needs before it can resolve these actions. */
export function nodesNeeded(actions) {
  // Moves, plus the standoff moves that step to a neighbouring spot.
  return ROLES.map((r) => actions[r]).filter((a) => a && a.to && ['move', 'charge', 'flee', 'creep', 'slip', 'break'].includes(a.kind)).map((a) => a.to);
}

/** Is this a legal action for `role` in `state`? */
export function isValidAction(state, role, action) {
  if (!action || !state.players[role]) return false;
  if (state.mode === 'duel') {
    if (state.phase === 'standoff') {
      if (state.weapon === 'knife') return knifeMoves(state).includes(action.kind);
      if (action.kind === 'shoot' && state.standoff?.cantShoot?.[role]) return false; // facing away
      return COMBAT_MOVES.includes(action.kind);
    }
    if (action.kind === 'tag' || COMBAT_MOVES.includes(action.kind) || KNIFE_MOVES.includes(action.kind)) return false;
  }
  if (action.kind === 'move') return state.players[role].links.some((l) => l.pano === action.to);
  if (action.kind === 'wait') return true;
  if (action.kind === 'tag') return role === 'chaser';
  return false;
}

/**
 * Resolve one turn. Both actions are applied simultaneously.
 * `nodes` maps pano id -> node for every pano in nodesNeeded(actions).
 * Returns a brand-new state; the input is not mutated.
 */
export function resolveTurn(state, actions, nodes, rules = RULES) {
  if (state.status !== 'playing') return state;
  if (state.mode === 'duel') return resolveDuelTurn(state, actions, nodes, rules);
  const next = structuredClone(state);
  const prev = state.players;
  const events = { runner: [], chaser: [] };

  // 1. Movement and facing.
  for (const role of ROLES) {
    const a = isValidAction(state, role, actions[role]) ? actions[role] : { kind: 'wait' };
    const p = prev[role];
    if (a.kind === 'move' && nodes[a.to]) {
      const link = p.links.find((l) => l.pano === a.to);
      const node = nodes[a.to];
      next.players[role] = { ...nodeOf(node), facing: link ? link.heading : bearing(p, node) };
    } else if (typeof a.facing === 'number') {
      next.players[role] = { ...p, facing: a.facing };
    }
  }
  const R = next.players.runner;
  const C = next.players.chaser;
  const gap = distance(R, C);

  // 2. Catches: same spot, swapped spots (ran through each other), or a successful tag.
  let caught = null;
  const swapped = R.pano === prev.chaser.pano && C.pano === prev.runner.pano;
  if (R.pano === C.pano || gap <= rules.catchRange || swapped) {
    caught = swapped ? 'collision' : 'contact';
  } else if (actions.chaser?.kind === 'tag') {
    if (gap <= rules.tagRange && inLine(C, R, rules)) {
      caught = 'tag';
    } else {
      events.chaser.push({ type: 'tagMissed' });
      if (gap <= rules.hearRange) events.runner.push({ type: 'tagDodged' });
    }
  }

  // 3. Outcome.
  if (caught) {
    finish(next, 'chaser', caught);
  } else if (distance(R, state.escape) <= rules.escapeRadius) {
    finish(next, 'runner', 'escaped');
  } else if (state.turn >= state.turnLimit) {
    finish(next, 'chaser', 'timeout');
  }

  // 4. Senses: sight, footsteps, last-known position.
  for (const role of ROLES) {
    const me = next.players[role];
    const them = next.players[other(role)];
    const intel = (next.intel[role] = { ...state.intel[role] });
    const sees = canSee(me, them, rules);
    const wasSeeing = !!state.intel[role]?.sees;
    const d = distance(me, them);
    intel.sees = sees;
    intel.heard = null;
    if (sees) {
      intel.lastSeen = { lat: them.lat, lng: them.lng, turn: state.turn, facing: them.facing };
      events[role].push({ type: 'spotted', distance: Math.round(d), dir: relativeDirection(me.facing, bearing(me, them)) });
    } else {
      if (wasSeeing) events[role].push({ type: 'lost' });
      if (d <= rules.hearRange) {
        const dir = relativeDirection(me.facing, bearing(me, them));
        intel.heard = { dir, distance: Math.round(d), compass: compassName(bearing(me, them)) };
        events[role].push({ type: 'footsteps', dir, distance: Math.round(d), compass: compassName(bearing(me, them)) });
      }
    }
    // Were you seen? (Only revealed as a feeling, not a position.)
    if (canSee(them, me, rules) && !sees) events[role].push({ type: 'watched' });
  }

  // 5. Periodic ping: the Chaser gets a fuzzy fix on the Runner.
  if (next.status === 'playing' && state.turn % (state.pingEvery || rules.pingEvery) === 0) {
    const rnd = rng(state.seed * 7919 + state.turn);
    const fuzzed = offset(R, rnd() * rules.pingFuzz, rnd() * 360);
    next.intel.chaser.ping = { lat: fuzzed.lat, lng: fuzzed.lng, radius: rules.pingFuzz, turn: state.turn };
    events.chaser.push({ type: 'ping', heading: compassName(bearing(C, fuzzed)), distance: Math.round(distance(C, fuzzed) / 10) * 10 });
    events.runner.push({ type: 'pinged' });
  }

  if (next.status === 'over') {
    for (const role of ROLES) events[role].push({ type: 'gameOver', winner: next.winner, reason: next.reason, you: role });
  }

  next.events = events;
  next.history = [...(state.history || []), { turn: state.turn, runner: pick(R), chaser: pick(C) }];
  if (next.status === 'playing') next.turn = state.turn + 1;
  return next;
}

/**
 * "Same street" test: B is roughly along one of A's street axes, or A along one of B's.
 * This approximates line of sight without any building geometry: around a corner,
 * the bearing between you won't match either of your street directions.
 */
export function inLine(a, b, rules = RULES) {
  const d = distance(a, b);
  if (d <= rules.nearSight) return true;
  const ab = bearing(a, b);
  const ba = bearing(b, a);
  const along = (node, brg) => (node.links || []).some((l) => Math.abs(angleDiff(l.heading, brg)) <= rules.straightTolerance);
  return along(a, ab) || along(b, ba);
}

/** Can `viewer` see `target`? Range, view cone and a straight street between you. */
export function canSee(viewer, target, rules = RULES) {
  const d = distance(viewer, target);
  if (d > rules.sightRange) return false;
  if (d <= rules.nearSight) return true;
  if (Math.abs(angleDiff(viewer.facing, bearing(viewer, target))) > rules.viewCone) return false;
  return inLine(viewer, target, rules);
}

/** What `role` is allowed to know. Used by the UI; keeps rendering honest. */
export function viewFor(state, role) {
  const me = state.players[role];
  const them = state.players[other(role)];
  const intel = state.intel?.[role] || {};
  const view = {
    role,
    turn: state.turn,
    turnLimit: state.turnLimit,
    status: state.status,
    winner: state.winner,
    reason: state.reason,
    me,
    sees: !!intel.sees,
    heard: intel.heard || null,
    lastSeen: intel.lastSeen || null,
    ping: intel.ping || null,
    events: state.events?.[role] || [],
    opponent: intel.sees ? { ...them, distance: distance(me, them), bearing: bearing(me, them) } : null,
    escape: role === 'runner' || state.status === 'over' ? state.escape : null,
    escapeDistance: role === 'runner' ? Math.round(distance(me, state.escape)) : null,
  };
  if (state.mode === 'duel') {
    view.mode = 'duel';
    view.phase = state.phase;
    view.hp = { me: state.hp?.[role] ?? 0, them: state.hp?.[other(role)] ?? 0 };
    view.escape = null;
    view.escapeDistance = null;
    view.weapon = state.weapon || 'gun';
    view.knifeClose = state.weapon === 'knife' && state.phase === 'standoff' ? knifeMoves(state).includes('slash') : null;
    view.edge = state.standoff?.edge === role;
    view.standoffRound = state.phase === 'standoff' ? state.standoff?.round || 1 : null;
    view.canShoot = state.phase !== 'standoff' || !state.standoff?.cantShoot?.[role];
    // In a standoff you're face to face.
    if (state.phase === 'standoff' && !view.opponent) view.opponent = { ...them, distance: distance(me, them), bearing: bearing(me, them) };
  }
  return view;
}

export function finish(state, winner, reason) {
  state.status = 'over';
  state.winner = winner;
  state.reason = reason;
}

export function nodeOf(n) {
  return { pano: n.pano, lat: n.lat, lng: n.lng, links: (n.links || []).map((l) => ({ pano: l.pano, heading: l.heading })) };
}

export function pick(n) {
  return { pano: n.pano, lat: n.lat, lng: n.lng };
}

// Face down the street that best matches a desired heading.
function snapFacing(node, desired) {
  if (!node.links?.length) return desired;
  return node.links.reduce((best, l) =>
    Math.abs(angleDiff(l.heading, desired)) < Math.abs(angleDiff(best.heading, desired)) ? l : best,
  ).heading;
}

// Tiny deterministic PRNG (mulberry32) so both clients would compute identical pings.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Firebase drops nulls and empty arrays, and can turn arrays into objects.
 * Run every state read from the network through this before using it.
 */
export function normalizeState(s) {
  if (!s) return s;
  const arr = (v) => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v) : []);
  const node = (p) => (p ? { ...p, links: arr(p.links) } : p);
  return {
    ...s,
    winner: s.winner ?? null,
    reason: s.reason ?? null,
    players: { runner: node(s.players?.runner), chaser: node(s.players?.chaser) },
    intel: { runner: { ...(s.intel?.runner || {}) }, chaser: { ...(s.intel?.chaser || {}) } },
    events: { runner: arr(s.events?.runner), chaser: arr(s.events?.chaser) },
    history: arr(s.history),
    ...(s.mode === 'duel' ? { hp: { runner: s.hp?.runner ?? 0, chaser: s.hp?.chaser ?? 0 }, standoff: s.standoff || null } : {}),
  };
}
