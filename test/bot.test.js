import { describe, it, expect } from 'vitest';
import { createGame, resolveTurn, nodesNeeded, isValidAction } from '../src/engine/engine.js';
import { chooseAction } from '../src/engine/bot.js';
import { createGridWorld } from '../src/maps/gridWorld.js';
import { offset } from '../src/engine/geo.js';
import { RULES } from '../src/engine/rules.js';

const centre = { lat: 51.5134, lng: -0.134 };
const W = createGridWorld(centre);

function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function playBotGame(seed, hard = false) {
  const rand = seeded(seed);
  const b = rand() * 360;
  const { setup } = RULES;
  let s = createGame({
    escape: W.snap(offset(centre, setup.escapeFromCentre, b), 60),
    runner: W.snap(offset(centre, setup.runnerFromCentre, b + 180), 60),
    chaser: W.snap(offset(centre, setup.chaserFromCentre, b + 90), 60),
    seed,
  });
  const mem = { runner: {}, chaser: { centre } };
  if (hard) mem.chaser.escapeHunch = s.escape;
  while (s.status === 'playing') {
    const actions = { runner: chooseAction(s, 'runner', mem.runner, rand), chaser: chooseAction(s, 'chaser', mem.chaser, rand) };
    for (const r of ['runner', 'chaser']) expect(isValidAction(s, r, actions[r])).toBe(true);
    const nodes = Object.fromEntries(nodesNeeded(actions).map((p) => [p, W.node(p)]));
    s = resolveTurn(s, actions, nodes);
  }
  return s;
}

describe('bot', () => {
  it('plays legal moves to the end of a game', () => {
    const s = playBotGame(7);
    expect(s.status).toBe('over');
  });

  it('gives both sides a real chance', () => {
    const wins = { runner: 0, chaser: 0 };
    for (let seed = 1; seed <= 60; seed++) wins[playBotGame(seed).winner]++;
    // Neither side should be hopeless against the other.
    expect(wins.runner).toBeGreaterThan(5);
    expect(wins.chaser).toBeGreaterThan(5);
    console.log('bot vs bot over 60 games:', wins);
  });

  it('hard Chaser wins more often', () => {
    const wins = { runner: 0, chaser: 0 };
    for (let seed = 1; seed <= 60; seed++) wins[playBotGame(seed, true).winner]++;
    console.log('hard bot vs bot over 60 games:', wins);
    expect(wins.chaser).toBeGreaterThan(15);
  });
});
