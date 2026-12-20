// Duel mode, in the spirit of Ace of Aces: both players hunt each other.
//
// Phase 'hunt':     move / wait, exactly like the chase (sight, footsteps, tip-offs).
//                   The moment you can see each other, the game enters a standoff.
// Phase 'standoff': both secretly pick shoot / dodge / charge.
//                     shoot  beats charge  (you run into the shot)
//                     charge beats dodge   (you tackle them as they dive)
//                     dodge  beats shoot   (they miss, you fire back from cover)
//                     same vs same: shoot+shoot and charge+charge hurt both,
//                     dodge+dodge means you both dive for cover: back to the hunt.
//                   Catch someone from behind and your first exchange hits twice as hard.
//                   You can only Shoot if you're facing them: whoever is facing away
//                   must Dodge or Charge that round. After the first exchange you've
//                   both turned to face each other.
//                   The standoff goes on, round after round, until someone is out of
//                   health or you both Dodge (and break away back to the hunt).
// First to run out of health loses. At the turn limit, more health left wins.

import { RULES } from './rules.js';
import { ROLES, other, canSee, nodeOf, pick, rng, finish, isValidAction } from './engine.js';
import { angleDiff, bearing, distance, offset, relativeDirection, compassName } from './geo.js';

export const COMBAT_MOVES = ['shoot', 'dodge', 'charge'];

// Damage dealt to [me, them] when I pick `a` and they pick `b`.
const TABLE = {
  shoot: { shoot: [1, 1], charge: [0, 1], dodge: [1, 0] },
  charge: { shoot: [1, 0], charge: [1, 1], dodge: [0, 1] },
  dodge: { shoot: [0, 1], charge: [1, 0], dodge: [0, 0] },
};

export function exchange(a, b) {
  return TABLE[a]?.[b] || [0, 0];
}

export function resolveDuelTurn(state, actions, nodes, rules = RULES) {
  const next = structuredClone(state);
  const events = { runner: [], chaser: [] };
  const D = rules.duel;

  if (state.phase === 'standoff') {
    const pickOf = (role) => (isValidAction(state, role, actions[role]) ? actions[role].kind : 'dodge');
    const picks = { runner: pickOf('runner'), chaser: pickOf('chaser') };
    const [toRunner, toChaser] = exchange(picks.runner, picks.chaser);
    const surprise = state.standoff?.surprise || null; // role that caught the other from behind
    const dmg = {
      runner: toRunner * (surprise === 'chaser' ? 2 : 1),
      chaser: toChaser * (surprise === 'runner' ? 2 : 1),
    };
    next.hp = { runner: Math.max(0, state.hp.runner - dmg.runner), chaser: Math.max(0, state.hp.chaser - dmg.chaser) };
    for (const role of ROLES) {
      events[role].push({
        type: 'exchange',
        mine: picks[role],
        theirs: picks[other(role)],
        hurtMe: dmg[role],
        hurtThem: dmg[other(role)],
        hpMe: next.hp[role],
        hpThem: next.hp[other(role)],
        surprise: surprise ? (surprise === role ? 'mine' : 'theirs') : null,
      });
    }
    next.standoff = null;
    // Whatever happened, you've both turned to face each other now.
    next.players.runner = { ...next.players.runner, facing: bearing(next.players.runner, next.players.chaser) };
    next.players.chaser = { ...next.players.chaser, facing: bearing(next.players.chaser, next.players.runner) };
    if (next.hp.runner === 0 && next.hp.chaser === 0) finish(next, 'draw', 'bothDown');
    else if (next.hp.runner === 0) finish(next, 'chaser', 'shotDown');
    else if (next.hp.chaser === 0) finish(next, 'runner', 'shotDown');
    else if (picks.runner === 'dodge' && picks.chaser === 'dodge') {
      next.phase = 'hunt';
      for (const role of ROLES) events[role].push({ type: 'breakaway' });
    } else {
      next.standoff = { surprise: null, cantShoot: { runner: false, chaser: false }, round: (state.standoff?.round || 1) + 1 }; // still face to face
      for (const role of ROLES) events[role].push({ type: 'stillStandoff', round: next.standoff.round });
    }
  } else {
    // Hunt: movement and senses, as in the chase.
    for (const role of ROLES) {
      const a = isValidAction(state, role, actions[role]) ? actions[role] : { kind: 'wait' };
      const p = state.players[role];
      if (a.kind === 'move' && nodes[a.to]) {
        const link = p.links.find((l) => l.pano === a.to);
        next.players[role] = { ...nodeOf(nodes[a.to]), facing: link ? link.heading : bearing(p, nodes[a.to]) };
      } else if (typeof a.facing === 'number') {
        next.players[role] = { ...p, facing: a.facing };
      }
    }
    const R = next.players.runner;
    const C = next.players.chaser;
    // Ran into each other or into sight: standoff.
    const swapped = R.pano === state.players.chaser.pano && C.pano === state.players.runner.pano;
    const meet = R.pano === C.pano || swapped || canSee(R, C, rules) || canSee(C, R, rules);
    for (const role of ROLES) {
      const me = next.players[role];
      const them = next.players[other(role)];
      const intel = (next.intel[role] = { ...state.intel[role] });
      const d = distance(me, them);
      intel.sees = meet;
      intel.heard = null;
      if (meet) {
        intel.lastSeen = { lat: them.lat, lng: them.lng, turn: state.turn, facing: them.facing };
      } else if (d <= rules.hearRange) {
        const dir = relativeDirection(me.facing, bearing(me, them));
        intel.heard = { dir, distance: Math.round(d), compass: compassName(bearing(me, them)) };
        events[role].push({ type: 'footsteps', ...intel.heard });
      }
    }
    if (meet) {
      // Who caught whom from behind? (Both, or neither, means no surprise.)
      const behind = (victim, attacker) => Math.abs(angleDiff(victim.facing, bearing(victim, attacker))) > D.surpriseAngle;
      const rSurprised = behind(R, C);
      const cSurprised = behind(C, R);
      const surprise = rSurprised && !cSurprised ? 'chaser' : cSurprised && !rSurprised ? 'runner' : null;
      next.phase = 'standoff';
      next.standoff = { surprise, cantShoot: { runner: rSurprised, chaser: cSurprised }, round: 1 };
      for (const role of ROLES) {
        const me = next.players[role];
        const them = next.players[other(role)];
        events[role].push({
          type: 'standoff',
          distance: Math.round(distance(me, them)),
          dir: relativeDirection(me.facing, bearing(me, them)),
          surprise: surprise ? (surprise === role ? 'mine' : 'theirs') : null,
          facingAway: next.standoff.cantShoot[role],
        });
      }
    } else if (state.turn % (D.pingEvery || rules.pingEvery) === 0) {
      // Radar sweep: both get a rough fix on each other.
      for (const role of ROLES) {
        const me = next.players[role];
        const them = next.players[other(role)];
        const rnd = rng(state.seed * 7919 + state.turn + (role === 'runner' ? 1 : 2));
        const f = offset(them, rnd() * rules.pingFuzz, rnd() * 360);
        next.intel[role].ping = { lat: f.lat, lng: f.lng, radius: rules.pingFuzz, turn: state.turn };
        events[role].push({ type: 'ping', heading: compassName(bearing(me, f)), distance: Math.round(distance(me, f) / 10) * 10 });
      }
    }
  }

  if (next.status === 'playing' && state.turn >= state.turnLimit) {
    if (next.hp.runner === next.hp.chaser) finish(next, 'draw', 'timeout');
    else finish(next, next.hp.runner > next.hp.chaser ? 'runner' : 'chaser', 'timeout');
  }
  if (next.status === 'over') {
    for (const role of ROLES) events[role].push({ type: 'gameOver', winner: next.winner, reason: next.reason, you: role });
  }
  next.events = events;
  next.history = [...(state.history || []), { turn: state.turn, runner: pick(next.players.runner), chaser: pick(next.players.chaser) }];
  if (next.status === 'playing') next.turn = state.turn + 1;
  return next;
}
