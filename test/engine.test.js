import { describe, it, expect } from 'vitest';
import { createGame, resolveTurn, canSee, inLine, viewFor, normalizeState, nodesNeeded } from '../src/engine/engine.js';
import { createGridWorld } from '../src/maps/gridWorld.js';
import { distance, bearing, angleDiff, offset } from '../src/engine/geo.js';
import { RULES } from '../src/engine/rules.js';

const centre = { lat: 51.5134, lng: -0.134 };
const W = createGridWorld(centre);
const N = (i, j) => W.node(W.id(i, j));

function game(runner, chaser, escape = N(36, 36)) {
  return createGame({ runner: N(...runner), chaser: N(...chaser), escape, seed: 42 });
}
const nodesFor = (actions) => Object.fromEntries(nodesNeeded(actions).map((p) => [p, W.node(p)]));
const step = (s, runner, chaser) => resolveTurn(s, { runner, chaser }, nodesFor({ runner, chaser }));
const move = (s, role, di, dj) => {
  const [, i, j] = s.players[role].pano.split(':').map(Number);
  return { kind: 'move', to: W.id(i + di, j + dj) };
};

describe('geo', () => {
  it('distance and bearing agree with offset', () => {
    const p = offset(centre, 100, 90);
    expect(distance(centre, p)).toBeCloseTo(100, 3);
    expect(bearing(centre, p)).toBeCloseTo(90, 1);
    expect(angleDiff(350, 10)).toBe(20);
    expect(angleDiff(10, 350)).toBe(-20);
  });
});

describe('sight', () => {
  it('sees down a straight street inside the view cone', () => {
    const a = { ...N(0, 0), facing: 0 };
    const b = { ...N(0, 4), facing: 180 };
    expect(canSee(a, b)).toBe(true);
  });
  it('sees behind you by default (you can turn the camera)', () => {
    const a = { ...N(0, 0), facing: 180 };
    const b = { ...N(0, 4), facing: 180 };
    expect(canSee(a, b)).toBe(true);
  });
  it('can limit sight to a view cone', () => {
    const a = { ...N(0, 0), facing: 180 };
    const b = { ...N(0, 4), facing: 180 };
    expect(canSee(a, b, { ...RULES, viewCone: 60 })).toBe(false);
  });
  it('does not see around a corner', () => {
    const a = { ...N(0, 3), facing: 0 };
    const b = { ...N(3, 6), facing: 0 }; // around the corner of the block
    expect(inLine(a, b)).toBe(false);
    expect(canSee(a, b)).toBe(false);
  });
  it('does not see past sight range', () => {
    const a = { ...N(0, 0), facing: 0 };
    const b = { ...N(0, 6), facing: 0 }; // 60 m
    expect(canSee(a, b)).toBe(false);
  });
});

describe('turns', () => {
  it('moves both players simultaneously and advances the turn', () => {
    let s = game([0, -12], [0, 12]);
    s = step(s, move(s, 'runner', 0, -1), move(s, 'chaser', 0, -1));
    expect(s.turn).toBe(2);
    expect(s.players.runner.pano).toBe('g:0:-13');
    expect(s.players.chaser.pano).toBe('g:0:11');
    expect(s.players.runner.facing).toBe(180);
    expect(s.history).toHaveLength(2);
  });

  it('ignores an illegal move and treats it as a wait', () => {
    let s = game([0, -12], [0, 12]);
    s = step(s, { kind: 'move', to: 'g:5:5' }, { kind: 'wait', facing: 0 });
    expect(s.players.runner.pano).toBe('g:0:-12');
  });

  it('tag lands when the Runner waits in range and in line', () => {
    let s = game([0, 1], [0, 0]); // 10 m apart on one street
    s = step(s, { kind: 'wait', facing: 0 }, { kind: 'tag', facing: 0 });
    expect(s.status).toBe('over');
    expect(s.winner).toBe('chaser');
    expect(s.reason).toBe('tag');
  });

  it('tag misses when the Runner steps away out of range', () => {
    let s = game([0, 1], [0, 0]);
    s = step(s, move(s, 'runner', 0, 1), { kind: 'tag', facing: 0 });
    expect(s.status).toBe('playing');
    expect(s.events.chaser.map((e) => e.type)).toContain('tagMissed');
    expect(s.events.runner.map((e) => e.type)).toContain('tagDodged');
  });

  it('tag lands when the Runner steps towards the Chaser', () => {
    let s = game([0, 2], [0, 0]);
    s = step(s, move(s, 'runner', 0, -1), { kind: 'tag', facing: 0 });
    expect(s.winner).toBe('chaser');
  });

  it('running through each other is a catch', () => {
    let s = game([0, 1], [0, 0]);
    s = step(s, move(s, 'runner', 0, -1), move(s, 'chaser', 0, 1));
    expect(s.winner).toBe('chaser');
    expect(s.reason).toBe('collision');
  });

  it('Runner wins by reaching the escape point', () => {
    let s = game([0, 4], [0, -30], N(0, 7));
    s = step(s, move(s, 'runner', 0, 1), { kind: 'wait', facing: 0 });
    expect(s.status).toBe('playing');
    s = step(s, move(s, 'runner', 0, 1), { kind: 'wait', facing: 0 });
    expect(s.winner).toBe('runner');
    expect(s.reason).toBe('escaped');
  });

  it('Chaser wins when the turn limit runs out', () => {
    let s = game([0, -30], [30, 30]);
    for (let t = 0; t < s.turnLimit; t++) s = step(s, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    expect(s.winner).toBe('chaser');
    expect(s.reason).toBe('timeout');
  });

  it('reports spotting, footsteps and last known position', () => {
    let s = game([0, 4], [0, 0]); // 40 m apart, same street
    s = step(s, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    expect(s.intel.chaser.sees).toBe(true);
    expect(s.events.chaser[0].type).toBe('spotted');
    expect(s.intel.chaser.lastSeen.turn).toBe(1);
    // Sight goes all round, so the Runner (facing away) sees the Chaser too.
    expect(s.intel.runner.sees).toBe(true);
    // Runner ducks around the corner with the Chaser following: sight is lost, last known spot kept.
    const fwd = (st) => move(st, 'chaser', 0, 1);
    s = step(s, move(s, 'runner', 0, 1), fwd(s)); // turn 2
    s = step(s, move(s, 'runner', 0, 1), fwd(s)); // turn 3, Runner at the corner
    expect(s.intel.chaser.sees).toBe(true);
    s = step(s, move(s, 'runner', 1, 0), fwd(s)); // turn 4, one step round the corner (still glimpsed)
    s = step(s, move(s, 'runner', 1, 0), fwd(s)); // turn 5, gone
    expect(s.intel.chaser.sees).toBe(false);
    expect(s.events.chaser.map((e) => e.type)).toContain('lost');
    expect(s.intel.chaser.lastSeen.turn).toBe(4);
  });

  it('hears footsteps round a corner', () => {
    let s = game([3, 6], [0, 3]); // 30 m apart, different streets
    s = step(s, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    expect(s.intel.chaser.sees).toBe(false);
    expect(s.events.chaser.map((e) => e.type)).toContain('footsteps');
  });

  it('pings the Chaser every few turns with a fuzzy position', () => {
    let s = game([0, -30], [30, 30]);
    for (let t = 0; t < 5; t++) s = step(s, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    expect(s.intel.chaser.ping.turn).toBe(5);
    expect(distance(s.intel.chaser.ping, s.players.runner)).toBeLessThanOrEqual(40.5);
  });

  it('can ping more often, and footsteps carry distance and compass', () => {
    let s = createGame({ runner: N(0, -30), chaser: N(30, 30), escape: N(36, 36), seed: 3, pingEvery: 3 });
    for (let t = 0; t < 3; t++) s = step(s, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    expect(s.intel.chaser.ping.turn).toBe(3);
    let f = game([3, 6], [0, 3]);
    f = step(f, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    const e = f.events.chaser.find((x) => x.type === 'footsteps');
    expect(e.distance).toBeGreaterThan(20);
    expect(e.compass).toBe('north-east');
  });

  it('hides what a player should not know', () => {
    const s = game([0, -30], [30, 30]);
    const v = viewFor(s, 'chaser');
    expect(v.opponent).toBeNull();
    expect(v.escape).toBeNull();
    expect(viewFor(s, 'runner').escape).not.toBeNull();
  });

  it('survives a Firebase round trip (nulls and empty arrays dropped)', () => {
    const s = game([0, -30], [30, 30]);
    const lossy = JSON.parse(JSON.stringify(s, (k, v) => (v === null || (Array.isArray(v) && !v.length) ? undefined : v)));
    const back = normalizeState(lossy);
    expect(back.winner).toBeNull();
    expect(Array.isArray(back.events.runner)).toBe(true);
    const next = step(back, { kind: 'wait', facing: 0 }, { kind: 'wait', facing: 0 });
    expect(next.turn).toBe(2);
  });
});
