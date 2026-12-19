// The in-game screen: your Street View, the opponent sprite, the mini-map,
// the action bar, the reveal after each turn, and the end-of-game replay.

import { viewFor, other } from '../engine/engine.js';
import { angleDiff, bearing, compassName, distance, relativeDirection } from '../engine/geo.js';
import { submitAction, maybeResolve, rematch } from '../net/room.js';
import { renderSprite } from './sprite.js';
import { $, esc, html, toast } from './dom.js';
import { RULES } from '../engine/rules.js';

const ROLE_NAME = { runner: 'Runner', chaser: 'Chaser' };
const DIR_PHRASE = { ahead: 'ahead of you', behind: 'behind you', left: 'to your left', right: 'to your right' };

export class GameScreen {
  constructor(root, { transport, code, role, world, onNewGame }) {
    Object.assign(this, { root, transport, code, role, world, onNewGame });
    this.room = null;
    this.shownTurn = null;
    this.selected = null;
    this.resolving = false;
    this.replayTimer = null;
    this.build();
  }

  build() {
    this.root.innerHTML = html`<div class="game ${this.role}">
      <div class="pano" id="pano"></div>
      <div class="sprite-layer" id="sprites"></div>
      <div class="vignette"></div>
      <header class="hud">
        <div class="badge ${this.role}">${this.role === 'runner' ? '🏃' : '🕵️'} ${ROLE_NAME[this.role]}</div>
        <div class="turn" id="turn"></div>
        <div class="status" id="status"></div>
        <button class="xray ${xrayOn() ? 'on' : ''}" id="xray" title="Playtest aid: show your opponent at all times, even out of sight">👁 Always show opponent</button>
      </header>
      <div class="senses" id="senses"></div>
      <div class="minimap" id="minimap"></div>
      <footer class="actions" id="actions"></footer>
      <div class="reveal hidden" id="reveal"></div>
      <div class="end hidden" id="end"></div>
    </div>`;
    this.view = this.world.createView($('#pano', this.root));
    this.mini = this.world.createMiniMap($('#minimap', this.root));
    this.view.onPov(() => this.onPov());
    $('#xray', this.root).onclick = (e) => {
      localStorage.setItem('sc:xray', xrayOn() ? '0' : '1');
      e.currentTarget.classList.toggle('on', xrayOn());
      this.paintSprite();
      this.renderMiniMap();
    };
    // Street View's own arrows: clicking one locks in that step.
    this.view.onNavigate?.((pano) => this.onArrow(pano));
    this.onResize = () => this.paintSprite();
    window.addEventListener('resize', this.onResize);
  }

  destroy() {
    window.removeEventListener('resize', this.onResize);
    clearInterval(this.replayTimer);
  }

  update(room) {
    this.room = room;
    const state = room.state;
    if (!state) return;
    const v = (this.v = viewFor(state, this.role));
    const newTurn = this.shownTurn !== state.turn || (state.status === 'over' && !this.endShown);

    if (newTurn) {
      const first = this.shownTurn === null;
      this.shownTurn = state.turn;
      this.selected = null;
      // If you can see them, turn to face them so you actually spot them on screen.
      this.view.show(v.me, v.opponent ? v.opponent.bearing : v.me.facing);
      if (state.status === 'over') {
        this.endShown = true;
        this.showReveal(v.events, () => this.showEnd(state));
      } else if (!first || state.turn === 1) {
        this.showReveal(v.events);
      }
    }

    if (room.status === 'lobby') return;
    this.renderHud();
    this.renderActions();
    this.renderMiniMap();
    this.paintSprite();

    // Both moves in? Resolve (either client may do it; the transaction makes it happen once).
    const acts = room.actions?.[`t${state.turn}`];
    if (state.status === 'playing' && acts?.runner && acts?.chaser && !this.resolving) {
      this.resolving = true;
      maybeResolve(this.transport, this.code, room, this.world).finally(() => (this.resolving = false));
    }
  }

  // ---------- HUD ----------

  myAction() {
    return this.room.actions?.[`t${this.room.state.turn}`]?.[this.role] || null;
  }

  theirAction() {
    return this.room.actions?.[`t${this.room.state.turn}`]?.[other(this.role)] || null;
  }

  renderHud() {
    const { state, seats } = this.room;
    const v = this.v;
    $('#turn', this.root).innerHTML = `Turn <b>${Math.min(state.turn, state.turnLimit)}</b> / ${state.turnLimit}`;
    const them = seats[other(this.role)]?.name || ROLE_NAME[other(this.role)];
    let status;
    if (state.status === 'over') status = 'Game over';
    else if (this.myAction() && this.theirAction()) status = 'Revealing…';
    else if (this.myAction()) status = `Locked in. Waiting for ${esc(them)}…`;
    else if (this.theirAction()) status = `${esc(them)} has locked in. Your move.`;
    else status = 'Pick your move';
    $('#status', this.root).innerHTML = status;

    const senses = [];
    if (v.sees) senses.push(`<div class="sense hot">👁 ${ROLE_NAME[other(this.role)]} in sight · ${Math.round(v.opponent.distance)} m</div>`);
    else if (v.heard) senses.push(`<div class="sense warm">👂 Footsteps ${DIR_PHRASE[v.heard.dir]}</div>`);
    if (this.role === 'runner' && v.escape) {
      senses.push(`<div class="sense escape">🚪 Escape ${v.escapeDistance} m ${compassName(bearing(v.me, v.escape))}</div>`);
    }
    if (v.lastSeen && !v.sees) senses.push(`<div class="sense">Last seen on turn ${v.lastSeen.turn}</div>`);
    $('#senses', this.root).innerHTML = senses.join('');
  }

  renderActions() {
    const el = $('#actions', this.root);
    const v = this.v;
    if (this.room.state.status !== 'playing') {
      el.innerHTML = '';
      return;
    }
    const locked = this.myAction();
    if (locked) {
      el.innerHTML = `<div class="locked">✓ ${describe(locked, v.me)} <button class="ghost" id="change">Change</button></div>`;
      $('#change', el).onclick = () => {
        this.selected = this.view.arrows && locked.kind === 'move' ? null : locked;
        if (this.view.arrows && locked.kind === 'move') this.view.show(v.me, this.view.getPov().heading); // step back
        submitAction(this.transport, this.code, this.room.state.turn, this.role, null);
      };
      return;
    }
    const pov = this.view.getPov();
    const moves = [...v.me.links]
      .map((l) => ({ ...l, rel: angleDiff(pov.heading, l.heading) }))
      .sort((a, b) => a.rel - b.rel);
    const sel = this.selected;
    const moveRow = this.view.arrows
      ? `<div class="hint">${v.me.links.length ? 'Tap an arrow on the street to walk that way, or:' : 'Dead end: no streets lead on from here.'}</div>`
      : `<div class="move-row">
        ${moves
          .map(
            (l) => `<button class="move ${sel?.kind === 'move' && sel.to === l.pano ? 'on' : ''}" data-pano="${esc(l.pano)}" title="Walk ${compassName(l.heading)}">
              <span class="arrow" style="transform:rotate(${l.rel}deg)">↑</span><small>${compassName(l.heading)}</small></button>`,
          )
          .join('') || '<span class="muted">Dead end: no streets lead on from here.</span>'}
      </div>`;
    el.innerHTML = html`
      ${moveRow}
      <div class="act-row">
        <button class="act ${sel?.kind === 'wait' ? 'on' : ''}" id="wait">⏸ Wait<small>facing ${compassName(pov.heading)}</small></button>
        ${this.role === 'chaser' ? `<button class="act tag ${sel?.kind === 'tag' ? 'on' : ''}" id="tag">✋ Tag<small>grab within ${RULES.tagRange} m</small></button>` : ''}
        <button class="primary lock" id="lock" ${sel ? '' : 'disabled'}>Lock in</button>
      </div>`;
    el.querySelectorAll('.move').forEach((b) => {
      b.onclick = () => {
        const link = v.me.links.find((l) => l.pano === b.dataset.pano);
        this.selected = { kind: 'move', to: link.pano };
        this.view.show(v.me, link.heading); // look where you're about to go
        this.renderActions();
      };
    });
    $('#wait', el).onclick = () => {
      this.selected = { kind: 'wait' };
      this.renderActions();
    };
    $('#tag', el)?.addEventListener('click', () => {
      this.selected = { kind: 'tag' };
      this.renderActions();
    });
    $('#lock', el).onclick = () => {
      const a = { ...this.selected };
      if (a.kind !== 'move') a.facing = Math.round(this.view.getPov().heading);
      submitAction(this.transport, this.code, this.room.state.turn, this.role, a);
    };
  }

  onPov() {
    this.paintSprite();
    // Keep the arrows pointing the right way as you look around.
    if (this.room?.state?.status === 'playing' && !this.myAction()) {
      clearTimeout(this.povTimer);
      this.povTimer = setTimeout(() => this.renderActions(), 60);
    }
  }

  paintSprite() {
    if (!this.v) return;
    // While you're previewing your next step, you're not standing where the sprite math assumes.
    const previewing = this.view.arrows && this.myAction()?.kind === 'move';
    const v = this.withXray(this.v);
    renderSprite($('#sprites', this.root), previewing ? { ...v, opponent: null } : v, this.view.getPov());
  }

  onArrow(pano) {
    const state = this.room?.state;
    if (!state || state.status !== 'playing') return false;
    if (this.myAction()) {
      toast('You\'ve locked in. Tap Change to pick again.');
      return false;
    }
    const link = this.v.me.links.find((l) => l.pano === pano);
    if (!link) {
      toast('You can\'t go that way.');
      return false;
    }
    this.selected = null;
    submitAction(this.transport, this.code, state.turn, this.role, { kind: 'move', to: link.pano });
    return true;
  }

  // Playtest aid: reveal the opponent even when the rules say you can't see them.
  withXray(v) {
    if (v.opponent || !xrayOn() || !this.room?.state) return v;
    const them = this.room.state.players[other(this.role)];
    return { ...v, opponent: { ...them, distance: distance(v.me, them), bearing: bearing(v.me, them), ghost: true } };
  }

  renderMiniMap() {
    const v = this.withXray(this.v);
    const items = [];
    if (v.escape) items.push({ ...v.escape, kind: 'escape' });
    if (v.ping && !v.sees) items.push({ ...v.ping, kind: 'ping' });
    if (v.lastSeen && !v.sees && !v.opponent) items.push({ ...v.lastSeen, kind: 'ghost' });
    if (v.opponent) items.push({ lat: v.opponent.lat, lng: v.opponent.lng, kind: v.opponent.ghost ? 'ghost' : other(this.role) });
    this.mini.render({ centre: { lat: v.me.lat, lng: v.me.lng }, heading: this.view.getPov().heading, items });
  }

  // ---------- Reveal ----------

  showReveal(events, then) {
    const cards = events.map((e) => eventCard(e, this.role)).filter(Boolean);
    if (!cards.length) {
      // Nothing happened: a light toast instead of a card in your face.
      toast('All quiet. No sign of anyone.', 1600);
      return then?.();
    }
    const el = $('#reveal', this.root);
    const [head, ...rest] = cards;
    el.innerHTML = html`<div class="reveal-card ${head.cls}">
      <div class="reveal-title">${head.title}</div>
      <div class="reveal-text">${head.text}</div>
      ${rest.map((c) => `<div class="reveal-sub ${c.cls}"><b>${c.title}</b> ${c.text}</div>`).join('')}
      <div class="reveal-hint">tap to continue</div>
    </div>`;
    el.classList.remove('hidden');
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    const close = () => {
      clearTimeout(timer);
      el.classList.add('hidden');
      el.onclick = null;
      then?.();
    };
    const timer = setTimeout(close, head.long ? 6000 : 3200);
    el.onclick = close;
  }

  // ---------- End + replay ----------

  showEnd(state) {
    const youWon = state.winner === this.role;
    const titles = {
      escaped: youWon ? 'You escaped!' : 'They got away!',
      tag: youWon ? 'Tagged!' : 'Caught!',
      contact: youWon ? 'Got them!' : 'Caught!',
      collision: youWon ? 'Ran right into them!' : 'Ran straight into them!',
      timeout: youWon ? 'Time\'s up, you win!' : 'Out of time!',
    };
    const why = {
      escaped: 'The Runner reached the escape point.',
      tag: 'The Chaser timed the tag perfectly.',
      contact: 'They ended up on the same spot.',
      collision: 'They tried to pass each other on the same street.',
      timeout: `The Runner didn't escape within ${state.turnLimit} turns.`,
    };
    const el = $('#end', this.root);
    el.innerHTML = html`<div class="end-card ${youWon ? 'win' : 'lose'}">
      <div class="end-title">${titles[state.reason] || (youWon ? 'You win!' : 'You lose')}</div>
      <p>${why[state.reason] || ''}</p>
      <div class="replay" id="replay"></div>
      <div class="replay-legend"><span class="runner">● Runner</span><span class="chaser">● Chaser</span><span class="escape">● Escape</span></div>
      <input type="range" id="scrub" min="0" max="${state.history.length - 1}" value="0" />
      <div class="end-buttons">
        <button id="again" class="primary">Rematch (swap roles)</button>
        <button id="new" class="ghost">New game</button>
      </div>
    </div>`;
    el.classList.remove('hidden');
    const replay = this.world.createReplayMap($('#replay', el), state.history, state.escape);
    const scrub = $('#scrub', el);
    let i = 0;
    replay.draw(0);
    this.replayTimer = setInterval(() => {
      i = Math.min(i + 1, state.history.length - 1);
      scrub.value = i;
      replay.draw(i);
      if (i >= state.history.length - 1) clearInterval(this.replayTimer);
    }, 350);
    scrub.oninput = () => {
      clearInterval(this.replayTimer);
      replay.draw(Number(scrub.value));
    };
    $('#again', el).onclick = () => rematch(this.transport, this.code);
    $('#new', el).onclick = () => this.onNewGame();
  }
}

function xrayOn() {
  return localStorage.getItem('sc:xray') === '1';
}

function describe(a, me) {
  if (a.kind === 'move') {
    const l = me.links.find((x) => x.pano === a.to);
    return `Walking ${l ? compassName(l.heading) : 'on'}`;
  }
  if (a.kind === 'tag') return 'Going for the tag';
  return `Waiting, facing ${compassName(a.facing ?? 0)}`;
}

function eventCard(e, role) {
  const them = ROLE_NAME[other(role)];
  switch (e.type) {
    case 'start':
      return role === 'runner'
        ? { cls: 'intro', long: true, title: 'You are the Runner', text: 'Reach the escape point (green <b>E</b> on your map). The Chaser doesn\'t know where it is. Stay out of sight.' }
        : { cls: 'intro', long: true, title: 'You are the Chaser', text: 'Find the Runner and tag them. Listen for footsteps. You\'ll get a tip-off every few turns.' };
    case 'spotted':
      return { cls: 'hot', title: 'SPOTTED!', text: `${them} ${e.distance} m ${DIR_PHRASE[e.dir]}.` };
    case 'lost':
      return { cls: 'cool', title: 'Lost them', text: `The ${them} slipped out of sight.` };
    case 'footsteps':
      return { cls: 'warm', title: 'Footsteps…', text: `You hear someone ${DIR_PHRASE[e.dir]}, out of sight round a corner.` };
    case 'watched':
      return { cls: 'warm', title: 'Uneasy…', text: 'You feel like you\'re being watched.' };
    case 'tagMissed':
      return { cls: 'cool', title: 'Tag missed!', text: 'You grabbed at thin air.' };
    case 'tagDodged':
      return { cls: 'hot', title: 'Close call!', text: 'The Chaser lunged and missed you.' };
    case 'ping':
      return { cls: 'warm', title: 'Tip-off', text: `A witness saw the Runner about ${e.distance} m ${e.heading} of you. Check the red circle.` };
    case 'pinged':
      return { cls: 'hot', title: 'You\'ve been seen', text: 'A witness tipped off the Chaser about your rough location.' };
    default:
      return null;
  }
}
