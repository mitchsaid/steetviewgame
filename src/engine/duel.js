// Duel mode, in the spirit of Ace of Aces: both players hunt each other.
//
// Phase 'hunt':     move / wait, exactly like the chase (sight, footsteps, tip-offs).
//                   The moment you can see each other, the game enters a standoff.
// Phase 'standoff': both secretly pick shoot / dodge / charge / flee.
//                     shoot: the further away they are, the likelier you miss.
//                     charge: only tackles from the same spot or the next one;
//                             further away it spends the round closing in.
//                     flee: step away down a street. If they don't hit you this
//                           round, you're out of the standoff and back to hunting.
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

export const COMBAT_MOVES = ['shoot', 'dodge', 'charge', 'flee'];

// Knife duel: at range you stalk (creep in / hold / slip off); up close it's blades.
export const STALK_MOVES = ['creep', 'hold', 'slip'];
export const BLADE_MOVES = ['slash', 'parry', 'lunge', 'break'];
export const KNIFE_MOVES = [...STALK_MOVES, ...BLADE_MOVES];

/** The moves on offer in a knife standoff right now: blades within reach, stalking otherwise. */
export function knifeMoves(state, rules = RULES) {
  const { runner, chaser } = state.players;
  return adjacent(runner, chaser, rules) ? BLADE_MOVES : STALK_MOVES;
}

// Damage dealt to [me, them] with blades: Slash beats Lunge, Lunge beats Parry, Parry beats Slash.
const BLADES = {
  slash: { slash: [1, 1], lunge: [0, 1], parry: [1, 0] },
  lunge: { lunge: [1, 1], parry: [0, 1], slash: [1, 0] },
  parry: { parry: [0, 0], slash: [0, 1], lunge: [1, 0] },
};

// Damage dealt to [me, them] when I pick `a` and they pick `b`.
const TABLE = {
  shoot: { shoot: [1, 1], charge: [0, 1], dodge: [1, 0] },
  charge: { shoot: [1, 0], charge: [1, 1], dodge: [0, 1] },
  dodge: { shoot: [0, 1], charge: [1, 0], dodge: [0, 0] },
};

export function exchange(a, b) {
  return TABLE[a]?.[b] || [0, 0];
}

/** Chance that a shot hits at distance d (metres). */
export function hitChance(d, rules = RULES) {
  const D = rules.duel;
  if (d <= D.sureShot) return 1;
  const t = Math.min(1, (d - D.sureShot) / (D.longShot - D.sureShot));
  return 1 - t * (1 - D.minShot);
}

/** Close enough to tackle: same spot, neighbouring spots, or within melee range. */
export function adjacent(a, b, rules = RULES) {
  return a.pano === b.pano || (a.links || []).some((l) => l.pano === b.pano) || (b.links || []).some((l) => l.pano === a.pano) || distance(a, b) <= rules.duel.meleeRange;
}

/** The action to submit for a standoff pick (Charge and Flee carry the spot they step to). */
export function combatAction(me, them, kind) {
  if (!['charge', 'flee', 'creep', 'slip', 'break'].includes(kind)) return { kind };
  const l = them ? stepFor(me, them, kind === 'creep' ? 'charge' : kind === 'slip' || kind === 'break' ? 'flee' : kind) : null;
  return l ? { kind, to: l.pano } : { kind };
}

/** The neighbouring spot a Charge (towards them) or a Flee (away from them) steps to. */
export function stepFor(me, them, kind) {
  const toThem = bearing(me, them);
  const score = (l) => Math.abs(angleDiff(l.heading, toThem));
  const links = [...(me.links || [])].sort((x, y) => score(x) - score(y));
  if (!links.length) return null;
  if (kind === 'charge') return links[0];
  // Flee: the street that heads most directly away, as long as it doesn't lead past them.
  return links[links.length - 1].pano === them.pano ? null : links[links.length - 1];
}

export function resolveDuelTurn(state, actions, nodes, rules = RULES) {
  const next = structuredClone(state);
  const events = { runner: [], chaser: [] };
  const D = rules.duel;

  if (state.phase === 'standoff' && state.weapon === 'knife') {
    resolveKnifeStandoff(state, next, actions, nodes, events, rules);
  } else if (state.phase === 'standoff') {
    const pickOf = (role) => (isValidAction(state, role, actions[role]) ? actions[role].kind : 'dodge');
    const picks = { runner: pickOf('runner'), chaser: pickOf('chaser') };
    const R0 = state.players.runner;
    const C0 = state.players.chaser;
    const d = distance(R0, C0);
    const close = adjacent(R0, C0, rules);
    const chance = hitChance(d, rules);
    const surprise = state.standoff?.surprise || null; // role that caught the other from behind
    const rolls = {};
    const roll = (role) => (rolls[role] ??= rng(state.seed * 104729 + state.turn * 31 + (role === 'runner' ? 1 : 2))() < chance);
    const dealt = { runner: 0, chaser: 0 }; // damage each role deals
    const missed = { runner: false, chaser: false }; // fired but missed (range)
    for (const att of ROLES) {
      const a = picks[att];
      const b = picks[other(att)];
      let hit = false;
      if (a === 'shoot' && b !== 'dodge') hit = roll(att) || !(missed[att] = true);
      else if (a === 'dodge' && b === 'shoot') hit = roll(att) || !(missed[att] = true); // fire back from cover
      else if (a === 'charge' && close && b !== 'shoot') hit = true; // tackle (a shooter stops you)
      if (hit) dealt[att] = surprise === att ? 2 : 1;
    }
    const hurt = { runner: dealt.chaser, chaser: dealt.runner };
    next.hp = { runner: Math.max(0, state.hp.runner - hurt.runner), chaser: Math.max(0, state.hp.chaser - hurt.chaser) };

    // Movement: an unhurt Flee steps away; a Charge from range steps closer.
    const fled = {};
    const closedIn = {};
    for (const role of ROLES) {
      const me = state.players[role];
      const them = state.players[other(role)];
      const kind = picks[role];
      const wantsStep = (kind === 'flee' && !hurt[role]) || (kind === 'charge' && !close);
      if (!wantsStep) continue;
      const to = actions[role]?.to && me.links.some((l) => l.pano === actions[role].to) ? actions[role].to : stepFor(me, them, kind)?.pano;
      if (!to || !nodes[to]) continue;
      const link = me.links.find((l) => l.pano === to);
      next.players[role] = { ...nodeOf(nodes[to]), facing: link.heading };
      if (kind === 'flee') fled[role] = true;
      else closedIn[role] = true;
    }
    // Everyone who stayed in the fight turns to face the other.
    for (const role of ROLES) {
      if (fled[role]) continue;
      next.players[role] = { ...next.players[role], facing: bearing(next.players[role], next.players[other(role)]) };
    }

    for (const role of ROLES) {
      const them = other(role);
      events[role].push({
        type: 'exchange',
        mine: picks[role],
        theirs: picks[them],
        hurtMe: hurt[role],
        hurtThem: hurt[them],
        hpMe: next.hp[role],
        hpThem: next.hp[them],
        missedMine: missed[role],
        missedTheirs: missed[them],
        fledMe: !!fled[role],
        fledThem: !!fled[them],
        closedMe: !!closedIn[role],
        closedThem: !!closedIn[them],
        distance: Math.round(d),
        chance: Math.round(chance * 100),
        surprise: surprise ? (surprise === role ? 'mine' : 'theirs') : null,
      });
    }
    next.standoff = null;
    if (next.hp.runner === 0 && next.hp.chaser === 0) finish(next, 'draw', 'bothDown');
    else if (next.hp.runner === 0) finish(next, 'chaser', 'shotDown');
    else if (next.hp.chaser === 0) finish(next, 'runner', 'shotDown');
    else if (fled.runner || fled.chaser) {
      next.phase = 'hunt';
      next.grace = state.turn + 1; // one free turn to get out of sight
      for (const role of ROLES) events[role].push({ type: 'fled', who: fled[role] && fled[other(role)] ? 'both' : fled[role] ? 'me' : 'them' });
    } else if (picks.runner === 'dodge' && picks.chaser === 'dodge') {
      next.phase = 'hunt';
      next.grace = state.turn + 1;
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
    // Just broke away? You get one turn's grace to slip out of sight (unless you bump into them).
    const grace = state.grace && state.turn <= state.grace;
    const inSight = canSee(R, C, rules) || canSee(C, R, rules);
    const meet = R.pano === C.pano || swapped || (inSight && !grace);
    for (const role of ROLES) {
      const me = next.players[role];
      const them = next.players[other(role)];
      const intel = (next.intel[role] = { ...state.intel[role] });
      const d = distance(me, them);
      intel.sees = meet || inSight;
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

function resolveKnifeStandoff(state, next, actions, nodes, events, rules) {
  const moves = knifeMoves(state, rules);
  const close = moves === BLADE_MOVES;
  const fallback = close ? 'parry' : 'hold';
  const pickOf = (role) => (isValidAction(state, role, actions[role]) ? actions[role].kind : fallback);
  const picks = { runner: pickOf('runner'), chaser: pickOf('chaser') };
  const surprise = state.standoff?.surprise || null;
  const edge = state.standoff?.edge || null;

  if (close) {
    // Break away: you deal nothing; a Slash or Lunge still catches you as you go.
    const breaks = { runner: picks.runner === 'break', chaser: picks.chaser === 'break' };
    let dealt;
    if (breaks.runner || breaks.chaser) {
      const cuts = (att) => !breaks[att] && breaks[other(att)] && (picks[att] === 'slash' || picks[att] === 'lunge');
      dealt = { runner: cuts('runner') ? 1 : 0, chaser: cuts('chaser') ? 1 : 0 };
    } else {
      const [toR, toC] = BLADES[picks.runner][picks.chaser];
      dealt = { runner: toC, chaser: toR }; // damage each role deals
    }
    // Held your ground as they walked in: if you'd both draw blood, only yours lands.
    if (edge && dealt.runner && dealt.chaser) dealt = { ...dealt, [other(edge)]: 0 };
    for (const role of ROLES) if (dealt[role] && surprise === role) dealt[role] = 2;
    const hurt = { runner: dealt.chaser, chaser: dealt.runner };
    next.hp = { runner: Math.max(0, state.hp.runner - hurt.runner), chaser: Math.max(0, state.hp.chaser - hurt.chaser) };
    // Whoever breaks away steps one spot back, cut or not.
    const brokeOff = {};
    for (const role of ROLES) {
      if (!breaks[role]) continue;
      const me = state.players[role];
      const to = actions[role]?.to && me.links.some((l) => l.pano === actions[role].to) ? actions[role].to : stepFor(me, state.players[other(role)], 'flee')?.pano;
      if (!to || !nodes[to]) continue;
      const link = me.links.find((l) => l.pano === to);
      next.players[role] = { ...nodeOf(nodes[to]), facing: link.heading };
      brokeOff[role] = true;
    }
    // Clean getaway: you broke off unhurt (they parried, or you both ran).
    const clean = { runner: brokeOff.runner && !hurt.runner, chaser: brokeOff.chaser && !hurt.chaser };
    for (const role of ROLES) {
      if (!clean[role]) next.players[role] = { ...next.players[role], facing: bearing(next.players[role], next.players[other(role)]) };
    }
    for (const role of ROLES) {
      const them = other(role);
      events[role].push({
        type: 'exchange', weapon: 'knife',
        fledMe: !!clean[role], fledThem: !!clean[them],
        mine: picks[role], theirs: picks[them],
        hurtMe: hurt[role], hurtThem: hurt[them],
        hpMe: next.hp[role], hpThem: next.hp[them],
        edge: edge ? (edge === role ? 'mine' : 'theirs') : null,
        surprise: surprise ? (surprise === role ? 'mine' : 'theirs') : null,
        distance: Math.round(distance(state.players.runner, state.players.chaser)),
      });
    }
    next.standoff = null;
    if (next.hp.runner === 0 && next.hp.chaser === 0) finish(next, 'draw', 'bothDown');
    else if (next.hp.runner === 0) finish(next, 'chaser', 'shotDown');
    else if (next.hp.chaser === 0) finish(next, 'runner', 'shotDown');
    else if (clean.runner || clean.chaser) {
      next.phase = 'hunt';
      next.grace = state.turn + 1;
      for (const role of ROLES) events[role].push({ type: 'fled', who: clean[role] && clean[other(role)] ? 'both' : clean[role] ? 'me' : 'them' });
    } else {
      next.standoff = { surprise: null, edge: null, round: (state.standoff?.round || 1) + 1 };
      for (const role of ROLES) events[role].push({ type: 'stillStandoff', round: next.standoff.round, knife: true });
    }
    return;
  }

  // Stalking: nobody can reach anybody yet. Creep steps closer, Slip steps away, Hold stands.
  const moved = {};
  for (const role of ROLES) {
    const kind = picks[role];
    if (kind === 'hold') continue;
    const me = state.players[role];
    const them = state.players[other(role)];
    const stepKind = kind === 'creep' ? 'charge' : 'flee';
    const to = actions[role]?.to && me.links.some((l) => l.pano === actions[role].to) ? actions[role].to : stepFor(me, them, stepKind)?.pano;
    if (!to || !nodes[to]) continue;
    const link = me.links.find((l) => l.pano === to);
    next.players[role] = { ...nodeOf(nodes[to]), facing: link.heading };
    moved[role] = kind;
  }
  // Slipped off and they didn't come after you: gone.
  const escaped = {};
  for (const role of ROLES) escaped[role] = moved[role] === 'slip' && picks[other(role)] !== 'creep';
  for (const role of ROLES) {
    if (!escaped[role]) next.players[role] = { ...next.players[role], facing: bearing(next.players[role], next.players[other(role)]) };
  }
  const nowClose = adjacent(next.players.runner, next.players.chaser, rules);
  // Held still while they walked into reach: you get the edge.
  let newEdge = null;
  if (nowClose) {
    const holder = ROLES.find((r) => picks[r] === 'hold' && picks[other(r)] === 'creep');
    newEdge = holder || null;
  }
  for (const role of ROLES) {
    const them = other(role);
    events[role].push({
      type: 'stalk',
      mine: picks[role], theirs: picks[them],
      escapedMe: escaped[role], escapedThem: escaped[them],
      close: nowClose,
      edge: newEdge ? (newEdge === role ? 'mine' : 'theirs') : null,
      distance: Math.round(distance(next.players[role], next.players[them])),
    });
  }
  if (escaped.runner || escaped.chaser) {
    next.phase = 'hunt';
    next.standoff = null;
    next.grace = state.turn + 1;
    for (const role of ROLES) events[role].push({ type: 'fled', who: escaped[role] && escaped[other(role)] ? 'both' : escaped[role] ? 'me' : 'them' });
    return;
  }
  next.standoff = { surprise: state.standoff?.surprise || null, edge: newEdge, round: (state.standoff?.round || 1) + 1 };
}
