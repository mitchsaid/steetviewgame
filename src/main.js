import { config, usePractice, useLocalRooms } from './config.js';
import { ARENAS, arenaById } from './arenas.js';
import { firebaseTransport, localTransport } from './net/transport.js';
import { createRoom, joinRoom, seatOf, normalizeRoom, startGame, clientId, createSoloRoom, submitAction, DEFAULT_OPTIONS } from './net/room.js';
import { chooseAction } from './engine/bot.js';
import { googleWorld } from './maps/google.js';
import { practiceWorld } from './maps/practice.js';
import { GameScreen } from './ui/game.js';
import { $, esc, html, mount, toast } from './ui/dom.js';
import { RULES } from './engine/rules.js';

const app = $('#app');
let onlineTransport; // Firebase, or localStorage when Firebase isn't set up
let soloTransport; // solo games never need a server
let transport; // whichever one the current room uses
let googleWorldPromise = null;
const practiceWorlds = new Map();

function worldFor(arena) {
  if (usePractice) {
    const key = `${arena.lat},${arena.lng}`;
    if (!practiceWorlds.has(key)) practiceWorlds.set(key, practiceWorld({ lat: arena.lat, lng: arena.lng }));
    return Promise.resolve(practiceWorlds.get(key));
  }
  googleWorldPromise ??= googleWorld(config.mapsKey);
  return googleWorldPromise;
}

document.addEventListener('maps-auth-failure', () => {
  showError('Google rejected the Maps API key. Check that the key is right, the Maps JavaScript API is enabled, and this site is allowed under the key\'s website restrictions.');
});

function modeBanner() {
  const notes = [];
  if (usePractice) notes.push('<b>Practice streets:</b> no Maps key set, so you\'re playing on a made-up grid.');
  if (useLocalRooms) notes.push('<b>Local rooms:</b> no Firebase set up, so both players must be tabs in this same browser.');
  return notes.length ? `<div class="mode-banner">${notes.join('<br>')} See the README to go online.</div>` : '';
}

const OPTION_INFO = {
  clues: ['🧭 Directional clues', 'Footsteps say how far and which way, the screen edge glows towards the sound, and the arrows say closer or further.'],
  timer: ['⏱ 5-second turns', 'Lock in within 5 seconds of the turn starting, or you wait where you are.'],
  story: ['📖 Story lines', 'A line of gamebook-style commentary after every turn: "Safe for now...", "A dog starts barking behind you."'],
  compass: ['🚪 Exit compass + more tip-offs', `The Runner gets a compass needle to the exit. The Chaser gets a tip-off every ${RULES.pingEveryFrequent} turns instead of ${RULES.pingEvery}.`],
};

function savedOptions() {
  try {
    return { ...DEFAULT_OPTIONS, ...JSON.parse(localStorage.getItem('sc:options') || '{}') };
  } catch {
    return { ...DEFAULT_OPTIONS };
  }
}

function optionsLine(options) {
  const on = Object.keys(OPTION_INFO).filter((k) => options?.[k]);
  return on.length ? on.map((k) => OPTION_INFO[k][0]).join(' · ') : 'No experiments on';
}

// The home screen's three choices map to a room mode plus, for duels, a weapon.
function gameMode(choice) {
  if (choice === 'knife') return { mode: 'duel', weapon: 'knife' };
  if (choice === 'duel') return { mode: 'duel', weapon: 'gun' };
  return { mode: 'chase' };
}

function savedName() {
  return localStorage.getItem('sc:name') || '';
}

// ---------- Home ----------

function renderHome() {
  let arenaId = ARENAS[0].id;
  let role = 'random';
  let mode = localStorage.getItem('sc:mode') || 'chase';
  let custom = null;

  mount(
    app,
    html`<main class="home">
      <header class="hero">
        <div class="logo">STREET<span>CHASE</span></div>
        <p class="tagline">One of you runs. One of you hunts. Real streets, secret moves, no second chances.</p>
      </header>
      ${modeBanner()}
      <section class="card">
        <label class="field">Your name
          <input id="name" maxlength="16" placeholder="e.g. Sam" value="${esc(savedName())}" />
        </label>

        <h3>Game</h3>
        <div class="roles modes">
          <button class="mode ${mode === 'chase' ? 'on' : ''}" data-mode="chase"><b>🏃 Chase</b><span>One runs for the exit, one hunts them down.</span></button>
          <button class="mode ${mode === 'duel' ? 'on' : ''}" data-mode="duel"><b>🔫 Gun duel</b><span>Both hunt. When you meet: Shoot, Dodge, Charge or Flee. Three hits and you're out.</span></button>
          <button class="mode ${mode === 'knife' ? 'on' : ''}" data-mode="knife"><b>🔪 Knife duel</b><span>Stalk each other: creep in, hold, or slip away. Within reach: Slash, Parry or Lunge.</span></button>
        </div>

        <h3>Pick an arena</h3>
        <div class="arenas">
          ${ARENAS.map(
            (a, i) => html`<button class="arena ${i === 0 ? 'on' : ''}" data-id="${a.id}">
              <b>${esc(a.name)}</b><small>${esc(a.place)}</small><span>${esc(a.blurb)}</span>
            </button>`,
          ).join('')}
          <button class="arena" data-id="custom"><b>Your neighbourhood</b><small>Drop a pin anywhere</small><span>Click a blue Street View line on the map.</span></button>
        </div>
        <div id="picker" class="picker hidden"></div>

        <div id="roleSection" class="${mode !== 'chase' ? 'hidden' : ''}">
        <h3>Your role</h3>
        <div class="roles">
          <button class="role" data-role="runner"><b>🏃 Runner</b><span>Reach the hidden escape point.</span></button>
          <button class="role" data-role="chaser"><b>🕵️ Chaser</b><span>Find and tag the Runner.</span></button>
          <button class="role on" data-role="random"><b>🎲 Random</b><span>Let fate decide.</span></button>
        </div>
        </div>

        <h3>Experiments</h3>
        <div class="options">
          ${Object.entries(OPTION_INFO)
            .map(([k, [title, text]]) => `<label class="opt"><input type="checkbox" data-opt="${k}" ${savedOptions()[k] ? 'checked' : ''}/><span><b>${title}</b><small>${text}</small></span></label>`)
            .join('')}
        </div>

        <button id="create" class="primary big">Create game</button>
        <div class="solo">
          <p>No one to play with? Try it against the computer, using the arena and role above.</p>
          <div class="solo-buttons">
            <button class="ghost" data-solo="normal">🤖 Solo vs AI</button>
            <button class="ghost" data-solo="hard">😈 Solo vs sneaky AI</button>
          </div>
          <small class="muted">The sneaky AI Chaser has a hunch where the exit is.</small>
        </div>
      </section>
      <section class="rules card">
        <h3>How it works</h3>
        <ol>
          <li>Each turn you both secretly pick: <b>walk</b> down one of the streets, <b>wait</b> facing where you look, or (Chaser only) <b>tag</b>.</li>
          <li>Moves are revealed together. You only see each other within ${RULES.sightRange} m on a straight street (turn the camera to find them).</li>
          <li>Out of sight you might still <b>hear footsteps</b>. The Chaser gets a rough tip-off every ${RULES.pingEvery} turns.</li>
          <li>A tag lands only if the Runner ends the turn within ${RULES.tagRange} m. Step away and it misses. Step closer and you're caught.</li>
          <li>The Runner wins by reaching the escape point. The Chaser wins with a tag, or if ${RULES.turnLimit} turns pass.</li>
        </ol>
      </section>
    </main>`,
  );

  app.querySelectorAll('.arena').forEach((b) =>
    b.addEventListener('click', async () => {
      app.querySelectorAll('.arena').forEach((x) => x.classList.toggle('on', x === b));
      arenaId = b.dataset.id;
      const picker = $('#picker');
      picker.classList.toggle('hidden', arenaId !== 'custom');
      if (arenaId === 'custom' && !picker.dataset.ready) {
        picker.dataset.ready = '1';
        picker.textContent = 'Loading map…';
        const start = await guessHome();
        const world = await worldFor(start).catch((e) => showError(e.message));
        if (!world) return;
        world.createPicker(picker, start, (p) => (custom = p));
      }
    }),
  );
  app.querySelectorAll('[data-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      mode = b.dataset.mode;
      localStorage.setItem('sc:mode', mode);
      app.querySelectorAll('[data-mode]').forEach((x) => x.classList.toggle('on', x === b));
      $('#roleSection').classList.toggle('hidden', mode !== 'chase');
    }),
  );
  app.querySelectorAll('[data-opt]').forEach((c) =>
    c.addEventListener('change', () => {
      localStorage.setItem('sc:options', JSON.stringify({ ...savedOptions(), [c.dataset.opt]: c.checked }));
    }),
  );
  app.querySelectorAll('.role').forEach((b) =>
    b.addEventListener('click', () => {
      app.querySelectorAll('.role').forEach((x) => x.classList.toggle('on', x === b));
      role = b.dataset.role;
    }),
  );
  function chosenArena() {
    if (arenaId === 'custom') {
      if (!custom && !usePractice) return toast('Click the map to drop a pin first.');
      const c = custom || ARENAS[2];
      return { id: 'custom', name: 'Your neighbourhood', place: 'Custom pin', lat: c.lat, lng: c.lng };
    }
    const a = arenaById(arenaId);
    return { id: a.id, name: a.name, place: a.place, lat: a.lat, lng: a.lng };
  }
  function playerName(fallback) {
    const name = $('#name').value.trim() || fallback;
    localStorage.setItem('sc:name', name);
    return name;
  }
  $('#create').addEventListener('click', async (e) => {
    const arena = chosenArena();
    if (!arena) return;
    const name = playerName('Player 1');
    e.target.disabled = true;
    try {
      const code = await createRoom(onlineTransport, { arena, role: mode !== 'chase' ? 'random' : role, name, options: savedOptions(), ...gameMode(mode) });
      history.pushState({}, '', `?room=${code}${keepFlags()}`);
      enterRoom(code);
    } catch (err) {
      e.target.disabled = false;
      showError(`Couldn't create the room: ${err.message}`);
    }
  });
  app.querySelectorAll('[data-solo]').forEach((b) =>
    b.addEventListener('click', async () => {
      const arena = chosenArena();
      if (!arena) return;
      const name = playerName('You');
      const code = await createSoloRoom(soloTransport, { arena, role: mode !== 'chase' ? 'random' : role, name, difficulty: b.dataset.solo, options: savedOptions(), ...gameMode(mode) });
      history.pushState({}, '', `?room=${code}&solo${keepFlags()}`);
      enterRoom(code, { solo: true });
    }),
  );
}

function keepFlags() {
  const p = new URLSearchParams(location.search);
  return ['practice', 'local'].filter((f) => p.has(f)).map((f) => `&${f}`).join('');
}

async function guessHome() {
  const fallback = { lat: ARENAS[2].lat, lng: ARENAS[2].lng };
  if (!navigator.geolocation) return fallback;
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude }),
      () => resolve(fallback),
      { timeout: 4000 },
    ),
  );
}

// ---------- Room (lobby + game) ----------

let unwatch = null;
let game = null;

function enterRoom(code, { solo = false } = {}) {
  transport = solo ? soloTransport : onlineTransport;
  unwatch?.();
  game?.destroy();
  game = null;
  let joining = false;
  mount(app, '<div class="center-msg">Connecting…</div>');
  unwatch = transport.watch(code, async (raw) => {
    const room = normalizeRoom(raw);
    if (!room) return renderMissing();
    const seat = seatOf(room);
    if (!seat) {
      const free = ['runner', 'chaser'].some((r) => !room.seats[r]);
      if (!free) return renderFull();
      if (!joining) renderJoin(code, room, () => (joining = true));
      return;
    }
    if (room.status === 'lobby') {
      game?.destroy();
      game = null;
      if (room.solo) return startSolo(code, room);
      return renderLobby(code, room, seat);
    }
    if (!game) {
      const world = await worldFor(room.arena).catch((e) => showError(e.message));
      if (!world) return;
      if (!game) game = new GameScreen(app, { transport, code, role: seat, world, onNewGame: goHome });
    }
    game.update(room);
    if (room.solo) driveBot(code, room);
  });
}

function renderJoin(code, room, onJoining) {
  const host = room.seats.runner || room.seats.chaser;
  const freeRole = room.seats.runner ? 'Chaser' : 'Runner';
  mount(
    app,
    html`<main class="home">
      <header class="hero"><div class="logo">STREET<span>CHASE</span></div></header>
      ${modeBanner()}
      <section class="card">
        <p class="big-line"><b>${esc(host?.name || 'A friend')}</b> challenged you in <b>${esc(room.arena.name)}</b>.</p>
        <p>You'll play the <b>${freeRole}</b>.</p>
        <label class="field">Your name <input id="name" maxlength="16" value="${esc(savedName())}" placeholder="e.g. Alex" /></label>
        <button id="join" class="primary big">Join the chase</button>
      </section>
    </main>`,
  );
  $('#join').addEventListener('click', async (e) => {
    const name = $('#name').value.trim() || 'Player 2';
    localStorage.setItem('sc:name', name);
    e.target.disabled = true;
    onJoining();
    const seat = await joinRoom(transport, code, name);
    if (!seat) renderFull();
  });
}

function renderLobby(code, room, seat) {
  const link = `${location.origin}${location.pathname}?room=${code}${keepFlags()}`;
  const isHost = room.hostId === clientId();
  const ready = room.seats.runner && room.seats.chaser;
  const seatLine = (r, label) =>
    room.seats[r]
      ? `<li class="${r}"><b>${label}</b> ${esc(room.seats[r].name)}${r === seat ? ' (you)' : ''}</li>`
      : `<li class="${r} empty"><b>${label}</b> waiting for a friend…</li>`;
  mount(
    app,
    html`<main class="home">
      <header class="hero"><div class="logo">STREET<span>CHASE</span></div></header>
      ${modeBanner()}
      <section class="card lobby">
        <p class="arena-line">${esc(room.arena.name)} <small>${esc(room.arena.place)}</small></p>
        <p class="muted options-line">${esc(optionsLine(room.options))}</p>
        <ul class="seats">${room.mode === 'duel' ? seatLine('runner', '🟠 Duellist') + seatLine('chaser', '🟣 Duellist') : seatLine('runner', '🏃 Runner') + seatLine('chaser', '🕵️ Chaser')}</ul>
        ${ready ? '' : html`<p>Send this link to your opponent:</p>
          <div class="share"><input readonly value="${esc(link)}" id="link" /><button id="copy">Copy</button></div>
          <p class="muted">Room code <b>${code}</b></p>`}
        ${isHost
          ? `<button id="start" class="primary big" ${ready ? '' : 'disabled'}>${ready ? (room.mode === 'duel' ? (room.weapon === 'knife' ? 'Start the knife duel' : 'Start the duel') : 'Start the chase') : 'Waiting for opponent…'}</button>`
          : `<p class="muted">${ready ? 'Waiting for the host to start…' : ''}</p>`}
        <p class="error hidden" id="err"></p>
      </section>
      <section class="card rules">
        ${room.mode === 'duel'
          ? room.weapon === 'knife'
            ? `<h3>Knife duel</h3><p>Hunt each other through the streets. When you spot each other, you stalk: each round you secretly <b>Creep in</b>, <b>Hold</b> or <b>Slip off</b>. Slip off while they don't follow and you're gone. Hold while they walk into reach and you get the edge. Within reach it's blades: <b>Slash</b> beats Lunge, <b>Lunge</b> beats Parry, <b>Parry</b> beats Slash. Three cuts and you're out.</p>`
            : `<h3>Gun duel</h3><p>Hunt each other through the streets. When you come face to face, you both secretly pick <b>Shoot</b>, <b>Dodge</b>, <b>Charge</b> or <b>Flee</b>. Shoot beats Charge, Charge beats Dodge, Dodge beats Shoot. Catch them from behind and your first strike hits twice as hard. Three hits and you're out.</p>`
          : `<h3>${seat === 'runner' ? 'You are the Runner' : 'You are the Chaser'}</h3>`}
        <p class="${room.mode === 'duel' ? 'hidden' : ''}">${seat === 'runner'
          ? 'Only you know where the escape point is. Get there before turn ' + RULES.turnLimit + ' without being tagged. Use corners to break line of sight.'
          : 'You don\'t know where the Runner is heading. Listen for footsteps, watch for tip-offs, and tag them before turn ' + RULES.turnLimit + '.'}</p>
      </section>
    </main>`,
  );
  $('#copy')?.addEventListener('click', async () => {
    try {
      if (navigator.share && matchMedia('(pointer: coarse)').matches) await navigator.share({ title: 'Street Chase', url: link });
      else await navigator.clipboard.writeText(link);
      toast('Link copied');
    } catch {
      $('#link').select();
    }
  });
  $('#start')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    e.target.textContent = 'Finding start points…';
    try {
      const world = await worldFor(room.arena);
      await startGame(transport, code, room, world);
    } catch (err) {
      e.target.disabled = false;
      e.target.textContent = 'Try again';
      const el = $('#err');
      el.textContent = err.message;
      el.classList.remove('hidden');
    }
  });
}

// ---------- Solo play ----------

let soloStarting = false;
async function startSolo(code, room) {
  if (soloStarting) return;
  soloStarting = true;
  mount(app, `<div class="center-msg">Finding start points in ${esc(room.arena.name)}…</div>`);
  try {
    await startGame(transport, code, room, await worldFor(room.arena));
  } catch (err) {
    mount(app, `<main class="home"><section class="card"><p class="big-line">${esc(err.message)}</p><button class="primary" id="home">Back</button></section></main>`);
    $('#home').addEventListener('click', goHome);
  } finally {
    soloStarting = false;
  }
}

// The AI keeps a little memory per game (keyed by the game's seed).
const botMemory = new Map();
const botThinking = new Set();
function driveBot(code, room) {
  const state = room.state;
  const botRole = room.solo.botRole;
  if (room.status !== 'playing' || !state || state.status !== 'playing') return;
  const key = `${code}:${state.seed}:${botRole}`;
  const turnKey = `${key}:${state.turn}`;
  if (room.actions?.[`t${state.turn}`]?.[botRole] || botThinking.has(turnKey)) return;
  if (!botMemory.has(key)) {
    const memory = { centre: { lat: room.arena.lat, lng: room.arena.lng } };
    if (room.solo.difficulty === 'hard' && botRole === 'chaser' && state.mode !== 'duel') memory.escapeHunch = state.escape;
    botMemory.set(key, memory);
  }
  botThinking.add(turnKey);
  const action = chooseAction(state, botRole, botMemory.get(key));
  // Take a moment, like a person would: longer when it's a standoff decision.
  const think = state.mode === 'duel' && state.phase === 'standoff' ? 2000 + Math.random() * 2500 : 900 + Math.random() * 1600;
  setTimeout(() => {
    submitAction(transport, code, state.turn, botRole, action).finally(() => botThinking.delete(turnKey));
  }, think);
}

function renderMissing() {
  mount(app, `<main class="home"><section class="card"><p class="big-line">That game doesn't exist (or it expired).</p><button class="primary" id="home">Start a new game</button></section></main>`);
  $('#home').addEventListener('click', goHome);
}

function renderFull() {
  mount(app, `<main class="home"><section class="card"><p class="big-line">This chase already has two players.</p><button class="primary" id="home">Start your own</button></section></main>`);
  $('#home').addEventListener('click', goHome);
}

function goHome() {
  unwatch?.();
  unwatch = null;
  game?.destroy();
  game = null;
  history.pushState({}, '', location.pathname + (keepFlags() ? '?' + keepFlags().slice(1) : ''));
  renderHome();
}

function showError(msg) {
  const el = document.createElement('div');
  el.className = 'fatal';
  el.innerHTML = `<div><p>${esc(msg)}</p><button>OK</button></div>`;
  el.querySelector('button').onclick = () => el.remove();
  document.body.appendChild(el);
}

function route() {
  const code = new URLSearchParams(location.search).get('room');
  if (code) enterRoom(code.toUpperCase(), { solo: new URLSearchParams(location.search).has('solo') });
  else renderHome();
}

async function boot() {
  try {
    soloTransport = localTransport();
    onlineTransport = useLocalRooms ? soloTransport : await firebaseTransport(config.firebase);
  } catch (e) {
    return showError(`Couldn't connect to Firebase: ${e.message}`);
  }
  window.addEventListener('popstate', route);
  route();
}

boot();
