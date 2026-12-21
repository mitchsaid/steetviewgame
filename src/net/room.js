// Room lifecycle on top of a transport. A room looks like:
// {
//   code, arena: {id, name, lat, lng}, status: 'lobby' | 'playing' | 'over',
//   hostId, seats: { runner: {id, name}, chaser: {id, name} },
//   state: <engine state>, actions: { t3: { runner: <action>, chaser: <action> } }
// }
//
// There is no game server. Whichever client first sees both actions for a turn
// resolves it inside a transaction guarded on the turn number, so a turn is only
// ever applied once and either player's tab can do it.

import { createGame, resolveTurn, normalizeState, nodesNeeded, ROLES } from '../engine/engine.js';
import { RULES } from '../engine/rules.js';
import { offset } from '../engine/geo.js';
import { useLocalRooms } from '../config.js';

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

// Who you are. Online, this survives reloads. With local rooms each tab is its own
// player, so it's kept per tab.
export function clientId() {
  const store = useLocalRooms ? sessionStorage : localStorage;
  let id = store.getItem('sc:clientId');
  if (!id) {
    id = crypto.randomUUID();
    store.setItem('sc:clientId', id);
  }
  return id;
}

export function newCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function seatOf(room, id = clientId()) {
  return ROLES.find((r) => room?.seats?.[r]?.id === id) || null;
}

export function normalizeRoom(room) {
  if (!room) return room;
  return { ...room, seats: room.seats || {}, actions: room.actions || {}, state: room.state ? normalizeState(room.state) : null };
}

export const DEFAULT_OPTIONS = { clues: true, timer: true, compass: true, story: true };

export async function createRoom(t, { arena, role, name, options = DEFAULT_OPTIONS, mode = 'chase', weapon = 'gun' }) {
  const code = newCode();
  const seat = role === 'random' ? (Math.random() < 0.5 ? 'runner' : 'chaser') : role;
  await t.create(code, {
    code,
    arena,
    status: 'lobby',
    hostId: clientId(),
    options,
    mode,
    weapon,
    seats: { [seat]: { id: clientId(), name } },
  });
  return code;
}

/** A one-player room: you take `role`, the AI takes the other seat. */
export async function createSoloRoom(t, { arena, role, name, difficulty = 'normal', options = DEFAULT_OPTIONS, mode = 'chase', weapon = 'gun' }) {
  const code = newCode();
  const seat = role === 'random' ? (Math.random() < 0.5 ? 'runner' : 'chaser') : role;
  const botRole = seat === 'runner' ? 'chaser' : 'runner';
  await t.create(code, {
    code,
    arena,
    status: 'lobby',
    hostId: clientId(),
    solo: { botRole, difficulty },
    options,
    mode,
    weapon,
    seats: { [seat]: { id: clientId(), name }, [botRole]: { id: 'bot', name: difficulty === 'hard' ? 'Sneaky AI' : 'AI' } },
  });
  return code;
}

/** Take the free seat. Returns the seat you hold, or null if the room is full. */
export async function joinRoom(t, code, name) {
  const me = clientId();
  let seat = null;
  await t.transact(code, (room) => {
    room.seats = room.seats || {};
    seat = seatOf(room, me);
    if (seat) return room; // already seated (e.g. page reload)
    seat = ROLES.find((r) => !room.seats[r]) || null;
    if (!seat) return undefined;
    room.seats[seat] = { id: me, name };
    return room;
  });
  return seat;
}

/**
 * Host only: pick start points around the arena centre, snap them to real panoramas,
 * and write the opening state. `world.snap(latLng, radius)` returns a node or null.
 */
export async function startGame(t, code, room, world) {
  const { setup } = RULES;
  const centre = { lat: room.arena.lat, lng: room.arena.lng };
  let nodes = null;
  const duel = room.mode === 'duel';
  for (let attempt = 0; attempt < 6 && !nodes; attempt++) {
    const b = Math.random() * 360;
    const [escape, runner, chaser] = await Promise.all([
      world.snap(offset(centre, setup.escapeFromCentre, b), setup.snapRadius),
      world.snap(offset(centre, duel ? setup.duelFromCentre : setup.runnerFromCentre, b + 180), setup.snapRadius),
      duel
        ? world.snap(offset(centre, setup.duelFromCentre, b), setup.snapRadius)
        : world.snap(offset(centre, setup.chaserFromCentre, b + 90 + (Math.random() < 0.5 ? 0 : 180)), setup.snapRadius),
    ]);
    const distinct = escape && runner && chaser && new Set([escape.pano, runner.pano, chaser.pano]).size === 3;
    if (distinct && runner.links.length && chaser.links.length) nodes = { escape, runner, chaser };
  }
  if (!nodes) throw new Error('Could not find enough Street View coverage here. Try another arena or a busier spot.');
  const pingEvery = room.options?.compass ? RULES.pingEveryFrequent : RULES.pingEvery;
  const state = createGame({ ...nodes, pingEvery, mode: room.mode || 'chase', weapon: room.weapon || 'gun', seed: Math.floor(Math.random() * 1e9) });
  await t.transact(code, (r) => {
    if (r.status === 'playing') return undefined;
    r.state = state;
    r.actions = null;
    r.status = 'playing';
    return r;
  });
}

export async function submitAction(t, code, turn, role, action) {
  await t.setPath(code, `actions/t${turn}/${role}`, action);
}

/** If both actions for the current turn are in, resolve it. Safe to call from both clients. */
export async function maybeResolve(t, code, room, world) {
  room = normalizeRoom(room);
  if (room?.status !== 'playing' || !room.state) return false;
  const turn = room.state.turn;
  const acts = room.actions[`t${turn}`];
  if (!acts?.runner || !acts?.chaser) return false;
  const ids = nodesNeeded(acts);
  const fetched = await Promise.all(ids.map((id) => world.node(id)));
  const nodes = Object.fromEntries(ids.map((id, i) => [id, fetched[i]]));
  return t.transact(code, (r) => {
    r = normalizeRoom(r);
    if (r.status !== 'playing' || r.state.turn !== turn) return undefined;
    const a = r.actions[`t${turn}`];
    if (!a?.runner || !a?.chaser) return undefined;
    r.state = resolveTurn(r.state, a, nodes);
    if (r.state.status === 'over') r.status = 'over';
    return r;
  });
}

/** Back to the lobby with roles swapped. */
export async function rematch(t, code) {
  await t.transact(code, (r) => {
    if (r.status !== 'over') return undefined;
    r.seats = { runner: r.seats?.chaser || null, chaser: r.seats?.runner || null };
    if (r.solo) r.solo = { ...r.solo, botRole: r.solo.botRole === 'runner' ? 'chaser' : 'runner' };
    r.status = 'lobby';
    r.state = null;
    r.actions = null;
    return r;
  });
}
