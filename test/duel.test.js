import { describe, it, expect } from 'vitest';
import { createGame, resolveTurn, nodesNeeded, isValidAction, viewFor } from '../src/engine/engine.js';
import { exchange, hitChance, combatAction } from '../src/engine/duel.js';
import { chooseAction } from '../src/engine/bot.js';
import { createGridWorld } from '../src/maps/gridWorld.js';
import { offset } from '../src/engine/geo.js';

const centre = { lat: 51.5134, lng: -0.134 };
const W = createGridWorld(centre);
const N = (i, j) => W.node(W.id(i, j));
const duel = (a, b) => createGame({ runner: N(...a), chaser: N(...b), escape: N(36, 36), seed: 5, mode: 'duel' });
const step = (s, runner, chaser) => resolveTurn(s, { runner, chaser }, Object.fromEntries(nodesNeeded({ runner, chaser }).map((p) => [p, W.node(p)])));
const wait = { kind: 'wait', facing: 0 };

describe('duel', () => {
  it('is rock-paper-scissors', () => {
    expect(exchange('shoot', 'charge')).toEqual([0, 1]);
    expect(exchange('charge', 'dodge')).toEqual([0, 1]);
    expect(exchange('dodge', 'shoot')).toEqual([0, 1]);
    expect(exchange('shoot', 'shoot')).toEqual([1, 1]);
    expect(exchange('dodge', 'dodge')).toEqual([0, 0]);
  });

  it('hunts until you see each other, then holds a standoff', () => {
    let s = duel([0, -20], [0, 20]);
    expect(s.phase).toBe('hunt');
    expect(isValidAction(s, 'runner', { kind: 'shoot' })).toBe(false);
    s = step(s, wait, wait);
    expect(s.phase).toBe('hunt');
    let t = duel([0, 0], [0, 4]); // 40 m on one street
    t = step(t, wait, wait);
    expect(t.phase).toBe('standoff');
    expect(t.events.runner.map((e) => e.type)).toContain('standoff');
    expect(viewFor(t, 'runner').opponent).not.toBeNull();
    expect(isValidAction(t, 'runner', { kind: 'move', to: 'g:0:1' })).toBe(false);
  });

  it('deals damage, breaks away on double dodge, and ends at zero health', () => {
    const faceSouth = { kind: 'wait', facing: 180 };
    let s = step(duel([0, 0], [0, 1]), wait, faceSouth); // 10 m, face to face: no surprise
    expect(s.standoff.surprise).toBeNull();
    expect(s.standoff.round).toBe(1);
    expect(viewFor(s, 'runner').standoffRound).toBe(1);
    s = step(s, { kind: 'shoot' }, { kind: 'charge' });
    expect(s.hp).toEqual({ runner: 3, chaser: 2 });
    expect(s.phase).toBe('standoff');
    expect(s.standoff.round).toBe(2);
    expect(s.events.runner.map((e) => e.type)).toContain('stillStandoff');
    s = step(s, { kind: 'charge' }, { kind: 'dodge' }); // close enough to tackle
    expect(s.hp).toEqual({ runner: 3, chaser: 1 });
    s = step(s, { kind: 'dodge' }, { kind: 'dodge' });
    expect(s.phase).toBe('hunt');
    expect(s.events.runner.map((e) => e.type)).toContain('breakaway');
    s = step(s, wait, faceSouth); // a turn's grace after breaking away
    expect(s.phase).toBe('hunt');
    s = step(s, wait, faceSouth); // still in sight: back to a standoff
    expect(s.phase).toBe('standoff');
    s = step(s, { kind: 'shoot' }, { kind: 'charge' });
    expect(s.status).toBe('over');
    expect(s.winner).toBe('runner');
    expect(s.reason).toBe('shotDown');
  });

  it('misses more often at range', () => {
    expect(hitChance(10)).toBe(1);
    expect(hitChance(40)).toBeGreaterThan(hitChance(55));
    expect(hitChance(80)).toBeCloseTo(0.35);
    // Over many duels at 40 m, some shots miss and some hit.
    let hits = 0;
    let misses = 0;
    for (let seed = 1; seed <= 60; seed++) {
      let s = createGame({ runner: N(0, 0), chaser: N(0, 4), escape: N(36, 36), seed, mode: 'duel' });
      s = step(s, wait, { kind: 'wait', facing: 180 });
      s = step(s, { kind: 'shoot' }, { kind: 'shoot' });
      const ex = s.events.runner.find((e) => e.type === 'exchange');
      if (ex.missedMine) misses++;
      else hits++;
    }
    expect(hits).toBeGreaterThan(20);
    expect(misses).toBeGreaterThan(5);
  });

  it('charging from range closes the distance instead of tackling', () => {
    let s = step(duel([0, 0], [0, 4]), wait, { kind: 'wait', facing: 180 }); // 40 m
    const v = viewFor(s, 'runner');
    s = step(s, combatAction(v.me, v.opponent, 'charge'), { kind: 'dodge' });
    expect(s.hp).toEqual({ runner: 3, chaser: 3 });
    expect(s.players.runner.pano).toBe(W.id(0, 1));
    expect(s.events.runner.find((e) => e.type === 'exchange').closedMe).toBe(true);
    expect(s.phase).toBe('standoff');
  });

  it('fleeing gets you out if they miss, but not if they hit', () => {
    let s = step(duel([0, 0], [0, 4]), wait, { kind: 'wait', facing: 180 });
    let v = viewFor(s, 'runner');
    const escaped = step(s, combatAction(v.me, v.opponent, 'flee'), { kind: 'dodge' });
    expect(escaped.phase).toBe('hunt');
    expect(escaped.players.runner.pano).not.toBe(W.id(0, 0));
    expect(escaped.events.runner.find((e) => e.type === 'fled').who).toBe('me');
    // Up close, a shot always hits, so the flee fails.
    s = step(duel([0, 0], [0, 1]), wait, { kind: 'wait', facing: 180 });
    v = viewFor(s, 'runner');
    s = step(s, combatAction(v.me, v.opponent, 'flee'), { kind: 'shoot' });
    expect(s.hp.runner).toBe(2);
    expect(s.players.runner.pano).toBe(W.id(0, 0));
    expect(s.phase).toBe('standoff');
  });

  it('hits twice as hard when you catch them from behind', () => {
    // Runner faces north, away from the Chaser coming up from the south.
    let s = duel([0, 1], [0, 0]);
    s.players.runner.facing = 0;
    s = step(s, wait, { kind: 'wait', facing: 0 });
    expect(s.standoff.surprise).toBe('chaser');
    s = step(s, { kind: 'charge' }, { kind: 'shoot' });
    expect(s.hp.runner).toBe(1);
  });

  it("won't let you shoot while facing away, until you've turned", () => {
    let s = duel([0, 4], [0, 0]);
    s.players.runner.facing = 0;
    s = step(s, wait, { kind: 'wait', facing: 0 });
    expect(s.standoff.cantShoot).toEqual({ runner: true, chaser: false });
    expect(isValidAction(s, 'runner', { kind: 'shoot' })).toBe(false);
    expect(isValidAction(s, 'runner', { kind: 'dodge' })).toBe(true);
    expect(isValidAction(s, 'chaser', { kind: 'shoot' })).toBe(true);
    expect(viewFor(s, 'runner').canShoot).toBe(false);
    expect(s.events.runner.find((e) => e.type === 'standoff').facingAway).toBe(true);
    // A forced shot counts as a dodge: the chaser's shot misses and the runner fires back.
    s = step(s, { kind: 'shoot' }, { kind: 'charge' });
    expect(s.events.runner.find((e) => e.type === 'exchange').mine).toBe('dodge');
    // Now both face each other, so both can shoot.
    expect(s.standoff.cantShoot).toEqual({ runner: false, chaser: false });
    expect(viewFor(s, 'runner').canShoot).toBe(true);
  });

  it('the bot never shoots while facing away', () => {
    let s = duel([0, 4], [0, 0]);
    s.players.runner.facing = 0;
    s = step(s, wait, { kind: 'wait', facing: 0 });
    let r = 0.123;
    const rand = () => (r = (r * 9301 + 0.49297) % 1);
    for (let i = 0; i < 200; i++) expect(chooseAction(s, 'runner', {}, rand).kind).not.toBe('shoot');
  });

  it('bots can play a duel to the end', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const b = seed * 53;
      let s = createGame({ runner: W.snap(offset(centre, 50, b), 60), chaser: W.snap(offset(centre, 50, b + 180), 60), escape: N(36, 36), seed, mode: 'duel' });
      const mem = { runner: { centre }, chaser: { centre } };
      while (s.status === 'playing') {
        const a = { runner: chooseAction(s, 'runner', mem.runner), chaser: chooseAction(s, 'chaser', mem.chaser) };
        for (const r of ['runner', 'chaser']) expect(isValidAction(s, r, a[r])).toBe(true);
        s = resolveTurn(s, a, Object.fromEntries(nodesNeeded(a).map((p) => [p, W.node(p)])));
      }
      expect(['runner', 'chaser', 'draw']).toContain(s.winner);
    }
  });

  describe('knife variation', () => {
    const knife = (a, b) => createGame({ runner: N(...a), chaser: N(...b), escape: N(36, 36), seed: 5, mode: 'duel', weapon: 'knife' });
    const faceSouth = { kind: 'wait', facing: 180 };
    const act = (s, role, kind) => {
      const v = viewFor(s, role);
      return combatAction(v.me, v.opponent, kind);
    };

    it('stalks at range, then switches to blades within reach', () => {
      let s = step(knife([0, 0], [0, 4]), wait, faceSouth); // 40 m
      expect(s.phase).toBe('standoff');
      expect(viewFor(s, 'runner').knifeClose).toBe(false);
      expect(isValidAction(s, 'runner', { kind: 'slash' })).toBe(false);
      expect(isValidAction(s, 'runner', { kind: 'shoot' })).toBe(false);
      s = step(s, act(s, 'runner', 'creep'), act(s, 'chaser', 'creep'));
      expect(s.hp).toEqual({ runner: 3, chaser: 3 });
      expect(s.players.runner.pano).toBe(W.id(0, 1));
      expect(s.players.chaser.pano).toBe(W.id(0, 3));
      s = step(s, act(s, 'runner', 'creep'), { kind: 'hold' }); // walks into reach of a waiting blade
      expect(viewFor(s, 'runner').knifeClose).toBe(true);
      expect(s.standoff.edge).toBe('chaser');
      expect(isValidAction(s, 'runner', { kind: 'creep' })).toBe(false);
      // Both slash: only the one who held their ground draws blood.
      s = step(s, { kind: 'slash' }, { kind: 'slash' });
      expect(s.hp).toEqual({ runner: 2, chaser: 3 });
      // Slash beats Lunge, Lunge beats Parry, Parry beats Slash.
      s = step(s, { kind: 'lunge' }, { kind: 'slash' });
      expect(s.hp).toEqual({ runner: 1, chaser: 3 });
      s = step(s, { kind: 'lunge' }, { kind: 'parry' });
      expect(s.hp).toEqual({ runner: 1, chaser: 2 });
      s = step(s, { kind: 'slash' }, { kind: 'parry' });
      expect(s.status).toBe('over');
      expect(s.winner).toBe('chaser');
    });

    it('breaking away is free against a parry, costs a cut against a swing', () => {
      let s = step(knife([0, 0], [0, 1]), wait, faceSouth); // 10 m: within reach
      expect(viewFor(s, 'runner').knifeClose).toBe(true);
      expect(isValidAction(s, 'runner', { kind: 'break' })).toBe(true);
      const clean = step(s, act(s, 'runner', 'break'), { kind: 'parry' });
      expect(clean.hp).toEqual({ runner: 3, chaser: 3 });
      expect(clean.phase).toBe('hunt');
      expect(clean.events.runner.find((e) => e.type === 'fled').who).toBe('me');
      const cut = step(s, act(s, 'runner', 'break'), { kind: 'lunge' });
      expect(cut.hp).toEqual({ runner: 2, chaser: 3 });
      expect(cut.players.runner.pano).not.toBe(W.id(0, 0)); // still got a step away
      expect(cut.phase).toBe('standoff');
      expect(viewFor(cut, 'runner').knifeClose).toBe(false); // back to stalking
      const both = step(s, act(s, 'runner', 'break'), act(s, 'chaser', 'break'));
      expect(both.phase).toBe('hunt');
      expect(both.events.runner.find((e) => e.type === 'fled').who).toBe('both');
    });

    it('slipping off escapes unless they follow', () => {
      const s = step(knife([0, 0], [0, 4]), wait, faceSouth);
      const away = step(s, act(s, 'runner', 'slip'), { kind: 'hold' });
      expect(away.phase).toBe('hunt');
      expect(away.events.runner.find((e) => e.type === 'fled').who).toBe('me');
      const followed = step(s, act(s, 'runner', 'slip'), act(s, 'chaser', 'creep'));
      expect(followed.phase).toBe('standoff');
    });

    it('bots can play a knife duel to the end', () => {
      for (let seed = 1; seed <= 15; seed++) {
        const b = seed * 53;
        let s = createGame({ runner: W.snap(offset(centre, 50, b), 60), chaser: W.snap(offset(centre, 50, b + 180), 60), escape: N(36, 36), seed, mode: 'duel', weapon: 'knife' });
        const mem = { runner: { centre }, chaser: { centre } };
        while (s.status === 'playing') {
          const a = { runner: chooseAction(s, 'runner', mem.runner), chaser: chooseAction(s, 'chaser', mem.chaser) };
          for (const r of ['runner', 'chaser']) expect(isValidAction(s, r, a[r])).toBe(true);
          s = resolveTurn(s, a, Object.fromEntries(nodesNeeded(a).map((p) => [p, W.node(p)])));
        }
        expect(['runner', 'chaser', 'draw']).toContain(s.winner);
      }
    });
  });
});
