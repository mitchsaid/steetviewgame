// A simple AI opponent for solo play. It plays fair: it only uses what viewFor()
// tells its role (no peeking at hidden positions), plus a little memory of its own.
//
// chooseAction(state, role, memory, rand) -> action
//   memory: a plain object the caller keeps between turns for this bot.
//           Set memory.centre to the arena centre so the Chaser knows where to patrol.
//           Set memory.escapeHunch to the escape point for a harder Chaser that
//           (unfairly) knows roughly where the Runner is heading.
//   rand:   () => number in [0, 1)

import { viewFor, inLine } from './engine.js';
import { RULES } from './rules.js';
import { adjacent, combatAction } from './duel.js';
import { angleDiff, bearing, distance, normalizeHeading } from './geo.js';

const REL = { ahead: 0, right: 90, behind: 180, left: -90 };

export function chooseAction(state, role, memory = {}, rand = Math.random) {
  const v = viewFor(state, role);
  const me = v.me;
  memory.visits ??= {};
  memory.visits[me.pano] = (memory.visits[me.pano] || 0) + 1;
  const links = me.links || [];
  let act;
  if (v.mode === 'duel') {
    act = v.phase === 'standoff' ? duelPick(v, memory, rand) : chaserPlan(v, memory, rand);
    if (act.kind === 'tag') act = { kind: 'wait', facing: act.facing };
  } else {
    act = role === 'chaser' ? chaserPlan(v, memory, rand) : runnerPlan(v, memory, rand);
  }
  memory.prev = me.pano;
  if (v.mode === 'duel' && v.phase === 'standoff') return act;
  if (act.kind === 'move' && !links.some((l) => l.pano === act.to)) return { kind: 'wait', facing: me.facing };
  return act;
}

// ---------- Chaser ----------

function chaserPlan(v, memory, rand) {
  const me = v.me;
  if (v.opponent) {
    memory.target = { lat: v.opponent.lat, lng: v.opponent.lng, turn: v.turn };
    const d = v.opponent.distance;
    // In reach: usually grab, sometimes step in to cover a Runner who steps towards us.
    if (d <= RULES.tagRange && inLine(me, v.opponent) && rand() < 0.75) {
      return { kind: 'tag', facing: Math.round(bearing(me, v.opponent)) };
    }
    // Close but not in reach: sometimes wait and ambush, otherwise close in.
    if (d <= RULES.tagRange * 1.8 && rand() < 0.25) return { kind: 'wait', facing: Math.round(bearing(me, v.opponent)) };
    return stepToward(me, bearing(me, v.opponent), memory, rand, 0.1);
  }
  if (v.heard) {
    const h = normalizeHeading(me.facing + REL[v.heard.dir]);
    // Footsteps close by: stand still facing them about a third of the time (ambush).
    if (rand() < 0.3) return { kind: 'wait', facing: Math.round(h) };
    return stepToward(me, h, memory, rand, 0.15);
  }
  // Hard bot: it has a hunch where the exit is, and waits near it in ambush.
  if (memory.escapeHunch) {
    const d = distance(me, memory.escapeHunch);
    if (d > 10) return stepToward(me, bearing(me, memory.escapeHunch), memory, rand, 0.15);
    return rand() < 0.6 ? { kind: 'wait', facing: Math.round(normalizeHeading(me.facing + (rand() < 0.5 ? 90 : -90) * Math.floor(rand() * 3))) } : wander(me, memory, rand);
  }
  // Best clue: a fresh sighting, then the latest tip-off.
  const clue = freshest(
    v.lastSeen && { ...v.lastSeen, turn: v.lastSeen.turn },
    v.ping && { ...v.ping, turn: v.ping.turn },
    memory.target,
  );
  if (clue && distance(me, clue) > 12 && v.turn - clue.turn < 8) {
    return stepToward(me, bearing(me, clue), memory, rand, 0.2);
  }
  // No clues yet: patrol the middle of the arena, where routes tend to cross.
  if (memory.centre && distance(me, memory.centre) > 40) return stepToward(me, bearing(me, memory.centre), memory, rand, 0.3);
  return wander(me, memory, rand);
}

// ---------- Runner ----------

function runnerPlan(v, memory, rand) {
  const me = v.me;
  const toEscape = bearing(me, v.escape);
  // Threat: where the Chaser is (or seems to be).
  let threat = null;
  if (v.opponent) threat = bearing(me, v.opponent);
  else if (v.heard) threat = normalizeHeading(me.facing + REL[v.heard.dir]);

  if (threat !== null && v.opponent && v.opponent.distance <= RULES.tagRange * 1.5 && !(me.links || []).length) {
    return { kind: 'wait', facing: Math.round(threat) };
  }
  const links = me.links || [];
  if (!links.length) return { kind: 'wait', facing: Math.round(toEscape) };
  const scored = links.map((l) => {
    let s = -Math.abs(angleDiff(l.heading, toEscape)) / 180; // head for the exit
    if (threat !== null) {
      const towardThreat = 1 - Math.abs(angleDiff(l.heading, threat)) / 180; // 1 = straight at them
      s -= towardThreat * (v.opponent ? 1.6 : 0.8);
    }
    s -= (memory.visits[l.pano] || 0) * 0.35; // don't pace up and down
    if (l.pano === memory.prev) s -= 0.3;
    s += rand() * 0.25; // a little unpredictability
    return { l, s };
  });
  scored.sort((a, b) => b.s - a.s);
  return { kind: 'move', to: scored[0].l.pano };
}

// ---------- Duel standoff ----------

const COUNTER = { charge: 'shoot', dodge: 'charge', shoot: 'dodge', flee: 'shoot' }; // what beats the key

function duelPick(v, memory, rand) {
  if (v.weapon === 'knife') return combatAction(v.me, v.opponent, knifeChoice(v, memory, rand));
  let kind = duelChoice(v, memory, rand);
  // Facing away: can't shoot, so pick between the others (dodge is safest against a shot).
  if (kind === 'shoot' && v.canShoot === false) kind = rand() < 0.6 ? 'dodge' : 'charge';
  return combatAction(v.me, v.opponent, kind);
}

const BLADE_COUNTER = { slash: 'parry', parry: 'lunge', lunge: 'slash', break: 'slash' };

function knifeChoice(v, memory, rand) {
  const r = rand();
  const low = v.hp?.me === 1 && v.hp?.them > 1;
  if (!v.knifeClose) {
    if (low) return r < 0.5 ? 'slip' : r < 0.8 ? 'hold' : 'creep';
    return r < 0.45 ? 'creep' : r < 0.8 ? 'hold' : 'slip';
  }
  // Losing the knife fight: sometimes try to break away (risky if they swing).
  if ((v.hp?.me < v.hp?.them && rand() < 0.3) || rand() < 0.07) return 'break';
  memory.blades ??= { slash: 0, parry: 0, lunge: 0 };
  for (const e of v.events) if (e.type === 'exchange' && e.weapon === 'knife' && memory.lastBlade !== `${v.turn}`) memory.blades[e.theirs] = (memory.blades[e.theirs] || 0) + 1;
  memory.lastBlade = `${v.turn}`;
  const total = memory.blades.slash + memory.blades.parry + memory.blades.lunge;
  if (total >= 2 && rand() < 0.5) {
    const favourite = Object.keys(memory.blades).sort((a, b) => memory.blades[b] - memory.blades[a])[0];
    return BLADE_COUNTER[favourite];
  }
  return r < 0.36 ? 'slash' : r < 0.68 ? 'lunge' : 'parry';
}

// Reads your habits: counters your most common pick some of the time, otherwise
// plays the odds for the distance and its health.
function duelChoice(v, memory, rand) {
  memory.seen ??= { shoot: 0, dodge: 0, charge: 0, flee: 0 };
  for (const e of v.events) if (e.type === 'exchange' && memory.lastCounted !== `${v.turn}`) memory.seen[e.theirs] = (memory.seen[e.theirs] || 0) + 1;
  memory.lastCounted = `${v.turn}`;
  const close = v.opponent ? adjacent(v.me, v.opponent) : true;
  const total = Object.values(memory.seen).reduce((x, y) => x + y, 0);
  if (total >= 2 && rand() < 0.5) {
    const favourite = Object.keys(memory.seen).sort((a, b) => memory.seen[b] - memory.seen[a])[0];
    const counter = COUNTER[favourite];
    if (counter !== 'charge' || close) return counter;
  }
  const r = rand();
  const low = v.hp?.me === 1 && v.hp?.them > 1;
  if (close) {
    if (low) return r < 0.35 ? 'dodge' : r < 0.6 ? 'flee' : r < 0.85 ? 'shoot' : 'charge';
    return r < 0.4 ? 'shoot' : r < 0.7 ? 'charge' : r < 0.92 ? 'dodge' : 'flee';
  }
  // At range shots often miss: shoot, rush in, or slip away.
  if (low) return r < 0.45 ? 'flee' : r < 0.7 ? 'dodge' : 'shoot';
  return r < 0.45 ? 'shoot' : r < 0.75 ? 'charge' : r < 0.9 ? 'dodge' : 'flee';
}

// ---------- helpers ----------

function stepToward(me, heading, memory, rand, noise) {
  const links = me.links || [];
  if (!links.length) return { kind: 'wait', facing: Math.round(heading) };
  const scored = links.map((l) => ({
    l,
    s: -Math.abs(angleDiff(l.heading, heading)) / 180 - (memory.visits[l.pano] || 0) * 0.1 + rand() * noise,
  }));
  scored.sort((a, b) => b.s - a.s);
  return { kind: 'move', to: scored[0].l.pano };
}

function wander(me, memory, rand) {
  const links = me.links || [];
  if (!links.length) return { kind: 'wait', facing: Math.round(normalizeHeading(me.facing + 180)) };
  // Keep going roughly straight, prefer places not yet visited.
  const scored = links.map((l) => ({
    l,
    s: -Math.abs(angleDiff(l.heading, me.facing)) / 180 - (memory.visits[l.pano] || 0) * 0.5 + rand() * 0.6,
  }));
  scored.sort((a, b) => b.s - a.s);
  return { kind: 'move', to: scored[0].l.pano };
}

function freshest(...clues) {
  return clues.filter(Boolean).sort((a, b) => b.turn - a.turn)[0] || null;
}
