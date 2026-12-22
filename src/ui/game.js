// The in-game screen: your Street View, the opponent sprite, the mini-map,
// the action bar, the reveal after each turn, and the end-of-game replay.

import { viewFor, other } from '../engine/engine.js';
import { angleDiff, bearing, compassName, distance, offset, relativeDirection } from '../engine/geo.js';
import { submitAction, maybeResolve, rematch } from '../net/room.js';
import { renderSprite, project } from './sprite.js';
import { storyLine } from './narration.js';
import { figure, artUrl, artScale } from './sprite.js';
import { $, esc, html, toast } from './dom.js';
import { RULES } from '../engine/rules.js';
import { hitChance, adjacent, combatAction, COMBAT_MOVES as COMBAT, KNIFE_MOVES, knifeMoves } from '../engine/duel.js';

const ALL_PICKS = [...COMBAT, ...KNIFE_MOVES];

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
      <div class="glow hidden" id="glow"></div>
      <div class="hints" id="hints"></div>
      <header class="hud">
        <div class="badge ${this.role}" id="badge">${this.role === 'runner' ? '🏃' : '🕵️'} ${ROLE_NAME[this.role]}</div>
        <div class="turn" id="turn"></div>
        <div class="clock hidden" id="clock"><div class="clock-bar" id="clockBar"></div><span id="clockNum"></span></div>
        <div class="status" id="status"></div>
        <button class="xray ${xrayOn() ? 'on' : ''}" id="xray" title="Playtest aid: show your opponent at all times, even out of sight">👁 Always show opponent</button>
      </header>
      <div class="senses" id="senses"></div>
      <div class="minimap" id="minimap"></div>
      <div class="exit-compass hidden" id="exitCompass"><div class="needle" id="needle"><i></i></div><small id="exitDist"></small></div>
      <footer class="actions" id="actions"></footer>
      <div class="reveal hidden" id="reveal"></div>
      <div class="cutscene hidden" id="cutscene"></div>
      <div class="end hidden" id="end"></div>
      <div class="finale hidden" id="finale"></div>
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
    clearInterval(this.clockTimer);
  }

  get options() {
    return this.room?.options || {};
  }

  get duel() {
    return this.room?.state?.mode === 'duel';
  }

  // What to call a player: their name in a duel, their role in a chase.
  label(role) {
    if (this.duel) return this.room.seats?.[role]?.name || (role === this.role ? 'You' : 'Opponent');
    return ROLE_NAME[role];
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
      this.stopClock();
      if (state.status === 'over') {
        this.endShown = true;
        this.showReveal(v.events, () => this.showEnd(state));
      } else if (!first || state.turn === 1) {
        this.showReveal(v.events, () => this.startClock());
      } else {
        this.startClock();
      }
    }

    if (room.status === 'lobby') return;
    // Street View's arrows only make sense while you can walk.
    this.view.setArrows?.(state.status === 'playing' && !(this.duel && state.phase === 'standoff'));
    this.renderHud();
    this.renderActions();
    this.renderMiniMap();
    this.paintSprite();
    this.paintClues();
    this.paintCompass();
    if (this.myAction() || state.status !== 'playing') this.stopClock();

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
    if (this.duel) $('#badge', this.root).innerHTML = `⚔️ ${esc(this.label(this.role))}`;
    let status;
    if (state.status === 'over') status = 'Game over';
    else if (this.myAction() && this.theirAction()) status = 'Revealing…';
    else if (this.myAction()) status = `Locked in. Waiting for ${esc(them)}…`;
    else if (this.theirAction()) status = `${esc(them)} has locked in. Your move.`;
    else status = 'Pick your move';
    $('#status', this.root).innerHTML = status;

    const senses = [];
    if (this.duel) {
      const hearts = (n) => '❤️'.repeat(n) + '🖤'.repeat(Math.max(0, RULES.duel.hits - n));
      senses.push(`<div class="sense hearts">You ${hearts(v.hp.me)}</div><div class="sense hearts">${esc(this.label(other(this.role)))} ${hearts(v.hp.them)}</div>`);
      if (v.phase === 'standoff') senses.push(`<div class="sense hot">${v.weapon === 'knife' ? (v.knifeClose ? '🔪 WITHIN REACH' : '🔪 STALKING') : '⚔️ STANDOFF'} · round ${v.standoffRound || 1} · ${Math.round(v.opponent.distance)} m</div>`);
    }
    if (this.duel && v.phase === 'standoff') {
      // shown above
    } else if (v.sees) senses.push(`<div class="sense hot">👁 ${esc(this.label(other(this.role)))} in sight · ${Math.round(v.opponent.distance)} m</div>`);
    else if (v.heard) {
      const extra = this.options.clues && v.heard.distance ? ` · ~${roundTo(v.heard.distance, 10)} m ${v.heard.compass}` : '';
      senses.push(`<div class="sense warm">👂 Footsteps ${DIR_PHRASE[v.heard.dir]}${extra}</div>`);
    }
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
    if (this.duel && v.phase === 'standoff' && v.weapon === 'knife') return this.renderKnifeActions(el, v, locked);
    if (this.duel && v.phase === 'standoff') {
      // The four picks stay on screen. Your pick stays lit: tapping it again keeps it,
      // tapping another switches to that one.
      const noShot = v.canShoot === false;
      const d = Math.round(v.opponent?.distance ?? 0);
      const chance = Math.round(hitChance(d) * 100);
      const close = v.opponent ? adjacent(v.me, v.opponent) : true;
      // Like the hunt: tap a move to pick it (tap another to switch), then Lock in.
      // Once you've locked in you can still Change, until both of you are locked in.
      const sel = locked || (this.selected && ALL_PICKS.includes(this.selected.kind) ? this.selected : null);
      const mine = sel?.kind;
      const hint = locked
        ? `✓ Locked in: ${describe(locked, v.me)} Waiting for ${esc(this.label(other(this.role)))}...`
        : noShot
          ? "They're behind you, so you can't shoot this round. Dodge, Charge or Flee!"
          : v.standoffRound > 1
            ? `Still face to face: round ${v.standoffRound}. It goes on until someone is out of hearts, someone gets away with Flee, or you both Dodge.`
            : 'Face to face! Pick your move, then Lock in. Shoot beats Charge · Charge beats Dodge · Dodge beats Shoot · Flee to get away';
      const btn = (kind, label, sub, disabled = false) =>
        `<button class="act combat-btn ${mine === kind ? 'on' : ''}" data-combat="${kind}" ${disabled || locked ? 'disabled' : ''}>${label}<small>${sub}</small></button>`;
      el.innerHTML = html`<div class="hint">${hint}</div>
        <div class="act-row combat ${locked ? 'locked-in' : ''}">
          ${btn('shoot', '🔫 Shoot', noShot ? 'facing away' : `${chance}% to hit at ${d} m`, noShot)}
          ${btn('dodge', '🤸 Dodge', 'beats Shoot')}
          ${btn('charge', '💥 Charge', close ? 'tackle! beats Dodge' : 'too far: close in')}
          ${btn('flee', '🏃 Flee', 'get away if not hit')}
        </div>
        <div class="act-row">${locked ? '<button class="ghost" id="change">Change</button>' : `<button class="primary lock" id="lock" ${sel ? '' : 'disabled'}>Lock in</button>`}</div>`;
      el.querySelectorAll('[data-combat]').forEach((b) => {
        b.onclick = () => {
          this.selected = combatAction(v.me, v.opponent, b.dataset.combat);
          this.renderActions();
        };
      });
      const lock = $('#lock', el);
      if (lock) lock.onclick = () => this.selected && submitAction(this.transport, this.code, this.room.state.turn, this.role, { ...this.selected });
      const change = $('#change', el);
      if (change) {
        change.onclick = () => {
          this.selected = locked;
          submitAction(this.transport, this.code, this.room.state.turn, this.role, null);
        };
      }
      return;
    }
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
              <span class="arrow" style="transform:rotate(${l.rel}deg)">↑</span><small>${compassName(l.heading)}</small>${this.hintFor(l) ? `<em class="hint-${this.hintFor(l).good ? 'good' : 'bad'}">${this.hintFor(l).text}</em>` : ''}</button>`,
          )
          .join('') || '<span class="muted">Dead end: no streets lead on from here.</span>'}
      </div>`;
    el.innerHTML = html`
      ${moveRow}
      <div class="act-row">
        <button class="act ${sel?.kind === 'wait' ? 'on' : ''}" id="wait">⏸ Wait<small>facing ${compassName(pov.heading)}</small></button>
        ${this.role === 'chaser' && !this.duel ? `<button class="act tag ${sel?.kind === 'tag' ? 'on' : ''}" id="tag">✋ Tag<small>grab within ${RULES.tagRange} m</small></button>` : ''}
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

  // Knife duel standoff: stalking moves at range, blades within reach. Same pick, Lock in, Change flow.
  renderKnifeActions(el, v, locked) {
    const close = v.knifeClose;
    const d = Math.round(v.opponent?.distance ?? 0);
    const moves = close ? ['slash', 'parry', 'lunge', 'break'] : ['creep', 'hold', 'slip'];
    const sel = locked || (this.selected && moves.includes(this.selected.kind) ? this.selected : null);
    const mine = sel?.kind;
    const them = esc(this.label(other(this.role)));
    const hint = locked
      ? `✓ Locked in: ${describe(locked, v.me)} Waiting for ${them}...`
      : close
        ? `Within reach! ${v.edge ? '<b>You held your ground: if you both draw blood, only yours lands.</b> ' : ''}Slash beats Lunge · Lunge beats Parry · Parry beats Slash · Break away to run (a Slash or Lunge still cuts you)`
        : `${d} m apart, blades out. Creep in to close the gap, Hold to make them come to you, or Slip off while they're not following.`;
    const sub = {
      creep: 'one step closer',
      hold: 'edge if they walk in',
      slip: "gone if they don't follow",
      slash: 'beats Lunge',
      parry: 'beats Slash',
      lunge: 'beats Parry',
      break: 'free if they Parry',
    };
    const btn = (kind) => `<button class="act combat-btn ${mine === kind ? 'on' : ''}" data-combat="${kind}" ${locked ? 'disabled' : ''}>${KNIFE_LABEL[kind]}<small>${sub[kind]}</small></button>`;
    el.innerHTML = html`<div class="hint">${hint}</div>
      <div class="act-row combat ${locked ? 'locked-in' : ''}">${moves.map(btn).join('')}</div>
      <div class="act-row">${locked ? '<button class="ghost" id="change">Change</button>' : `<button class="primary lock" id="lock" ${sel ? '' : 'disabled'}>Lock in</button>`}</div>`;
    el.querySelectorAll('[data-combat]').forEach((b) => {
      b.onclick = () => {
        this.selected = combatAction(v.me, v.opponent, b.dataset.combat);
        this.renderActions();
      };
    });
    const lock = $('#lock', el);
    if (lock) lock.onclick = () => this.selected && submitAction(this.transport, this.code, this.room.state.turn, this.role, { ...this.selected });
    const change = $('#change', el);
    if (change) {
      change.onclick = () => {
        this.selected = locked;
        submitAction(this.transport, this.code, this.room.state.turn, this.role, null);
      };
    }
  }

  onPov() {
    this.paintSprite();
    this.paintClues();
    this.paintCompass();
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
    const named = this.duel ? { ...v, opponentName: esc(this.label(other(this.role))) } : v;
    renderSprite($('#sprites', this.root), previewing ? { ...named, opponent: null } : named, this.view.getPov());
  }

  onArrow(pano) {
    const state = this.room?.state;
    if (!state || state.status !== 'playing') return false;
    if (this.duel && state.phase === 'standoff') {
      toast('You\'re face to face. Shoot, Dodge or Charge!');
      return false;
    }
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

  // ---------- Experiment: directional clues ----------

  // Is the opponent close enough to sense (seen or heard)? Returns their position.
  sensedOpponent() {
    const v = this.v;
    if (!this.options.clues || !v || (!v.sees && !v.heard) || this.room.state.status !== 'playing') return null;
    return this.room.state.players[other(this.role)];
  }

  // Would this step take you closer to or further from them? Green = good for your role.
  hintFor(link) {
    const them = this.sensedOpponent();
    if (!them) return null;
    const me = this.v.me;
    const delta = distance(offset(me, 10, link.heading), them) - distance(me, them);
    if (Math.abs(delta) < 3) return null;
    const closer = delta < 0;
    return { text: closer ? 'closer' : 'further', good: closer === (this.role === 'chaser') };
  }

  paintClues() {
    const glow = $('#glow', this.root);
    const hints = $('#hints', this.root);
    const them = this.sensedOpponent();
    const pov = this.view.getPov();
    // Edge glow towards footsteps you can't see.
    if (them && !this.v.sees) {
      const d = (angleDiff(pov.heading, bearing(this.v.me, them)) * Math.PI) / 180;
      const x = 50 + Math.sin(d) * 50;
      const y = 50 - Math.cos(d) * 50;
      const strength = Math.max(0.25, 1 - distance(this.v.me, them) / RULES.hearRange);
      glow.style.background = `radial-gradient(circle at ${x}% ${y}%, rgba(255,193,69,${0.8 * strength}) 0, rgba(255,193,69,0) 55%)`;
      glow.classList.remove('hidden');
    } else {
      glow.classList.add('hidden');
    }
    // Closer/further chips under Street View's own arrows.
    if (!them || !this.view.arrows || this.myAction()) {
      hints.innerHTML = '';
      return;
    }
    const w = hints.clientWidth;
    const h = hints.clientHeight;
    hints.innerHTML = this.v.me.links
      .map((l) => {
        const hint = this.hintFor(l);
        const p = hint && project(pov, w, h, l.heading, 7);
        return p ? `<div class="hint-chip ${hint.good ? 'good' : 'bad'}" style="left:${p.x}px;top:${p.feet - 70}px">${hint.text === 'closer' ? '▲' : '▼'} ${hint.text}</div>` : '';
      })
      .join('');
  }

  // ---------- Experiment: turn timer ----------

  startClock() {
    this.stopClock();
    if (!this.options.timer || this.room?.state?.status !== 'playing' || this.myAction()) return;
    const turn = this.room.state.turn;
    const total = 5000;
    const ends = Date.now() + total;
    const el = $('#clock', this.root);
    el.classList.remove('hidden');
    const tick = () => {
      const left = ends - Date.now();
      $('#clockBar', this.root).style.width = `${Math.max(0, (left / total) * 100)}%`;
      $('#clockNum', this.root).textContent = Math.max(0, Math.ceil(left / 1000));
      el.classList.toggle('urgent', left < 2000);
      if (left > 0) return;
      this.stopClock();
      if (this.room.state.turn !== turn || this.room.state.status !== 'playing' || this.myAction()) return;
      // Out of time: lock in whatever you'd picked, otherwise wait facing where you look.
      if (this.duel && this.room.state.phase === 'standoff') {
        const knife = this.room.state.weapon === 'knife';
        const allowed = knife ? knifeMoves(this.room.state) : COMBAT;
        const picked = this.selected && allowed.includes(this.selected.kind) ? this.selected : null;
        const fallback = knife ? allowed[0] === 'slash' ? 'parry' : 'hold' : 'dodge';
        toast(picked ? 'Time! Locked in your pick.' : knife ? 'Time! You froze, blade up.' : 'Time! You froze and ducked.');
        submitAction(this.transport, this.code, turn, this.role, picked ? { ...picked } : { kind: fallback });
        return;
      }
      const a = this.selected ? { ...this.selected } : { kind: 'wait' };
      if (a.kind !== 'move') a.facing = Math.round(this.view.getPov().heading);
      toast(this.selected ? 'Time! Locked in your pick.' : 'Time! You stayed where you were.');
      submitAction(this.transport, this.code, turn, this.role, a);
    };
    tick();
    this.clockTimer = setInterval(tick, 100);
  }

  stopClock() {
    clearInterval(this.clockTimer);
    this.clockTimer = null;
    $('#clock', this.root)?.classList.add('hidden');
  }

  // ---------- Experiment: exit compass ----------

  paintCompass() {
    const el = $('#exitCompass', this.root);
    const v = this.v;
    if (!this.options.compass || this.role !== 'runner' || !v?.escape || this.room.state.status !== 'playing') {
      el.classList.add('hidden');
      return;
    }
    el.classList.remove('hidden');
    const rel = angleDiff(this.view.getPov().heading, bearing(v.me, v.escape));
    $('#needle', this.root).style.transform = `rotate(${rel}deg)`;
    $('#exitDist', this.root).textContent = `exit ${v.escapeDistance} m`;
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
    const ex = events.find((e) => e.type === 'exchange');
    const finalBlow = this.duel && events.some((e) => e.type === 'gameOver');
    if (ex && !finalBlow && !this.cutsceneShown?.has(this.room.state.turn)) {
      (this.cutsceneShown ??= new Set()).add(this.room.state.turn);
      return this.showCutscene(ex, () => this.showReveal(events, then));
    }
    const cards = events.map((e) => eventCard(e, this.role, this.options, this.duel ? this.label(other(this.role)) : null)).filter(Boolean);
    const state = this.room.state;
    const story = this.options.story
      ? storyLine({ role: this.duel ? 'chaser' : this.role, events, turn: state.turn, turnLimit: state.turnLimit, escapeDistance: this.v?.escapeDistance ?? null, seed: state.seed })
      : null;
    if (!cards.length && events.some((e) => e.type === 'gameOver')) return then?.();
    if (!cards.length) {
      // Nothing happened: a light toast instead of a card in your face.
      toast(story || 'All quiet. No sign of anyone.', story ? 2200 : 1600);
      return then?.();
    }
    const el = $('#reveal', this.root);
    const [head, ...rest] = cards;
    el.innerHTML = html`<div class="reveal-card ${head.cls}">
      <div class="reveal-title">${head.title}</div>
      <div class="reveal-text">${head.text}</div>
      ${rest.map((c) => `<div class="reveal-sub ${c.cls}"><b>${c.title}</b> ${c.text}</div>`).join('')}
      ${story ? `<div class="story">${esc(story)}</div>` : ''}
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

  // ---------- Duel cutscene ----------

  showCutscene(ex, then) {
    const el = $('#cutscene', this.root);
    const meRole = this.role;
    const themRole = other(this.role);
    const label = { shoot: '🔫 SHOOT', dodge: '🤸 DODGE', charge: '💥 CHARGE', flee: '🏃 FLEE', slash: '🔪 SLASH', parry: '🛡️ PARRY', lunge: '🗡️ LUNGE', break: '🏃 BREAK AWAY' };
    const outcome = cutsceneCaption(ex);
    const headline =
      ex.hurtMe && ex.hurtThem ? (ex.weapon === 'knife' ? 'BOTH CUT!' : 'BOTH HIT!') : ex.hurtThem ? (ex.weapon === 'knife' ? 'CUT!' : 'HIT!') : ex.hurtMe ? 'OUCH!' : ex.fledMe ? 'ESCAPED!' : ex.fledThem ? 'THEY RAN!' : ex.weapon === 'knife' ? 'CLASH!' : ex.closedMe || ex.closedThem ? 'CLOSING IN!' : 'MISS!';
    const hearts = (n) => '❤️'.repeat(n) + '🖤'.repeat(Math.max(0, RULES.duel.hits - n));
    el.innerHTML = html`<div class="cs-bars"></div>
      <div class="cs-stage">
        <div class="cs-fig me ${ex.mine} ${ex.hurtMe ? 'hurt' : ''} ${ex.fledMe ? 'away' : ''} ${artUrl(meRole, ex.mine) ? 'cs-art' : ''}">
          <div class="cs-pick">${label[ex.mine]}</div>
          ${csBody(meRole, ex.mine, ex.hurtMe, false, ex.weapon)}
          ${ex.mine === 'shoot' ? '<div class="cs-flash"></div><div class="cs-bullet"></div>' : ''}
          ${ex.hurtMe ? `<div class="cs-dmg">-${ex.hurtMe} ❤️</div>` : ''}
          <div class="cs-name">${esc(this.label(meRole))}<br>${hearts(ex.hpMe)}</div>
        </div>
        <div class="cs-vs">VS</div>
        <div class="cs-fig them ${ex.theirs} ${ex.hurtThem ? 'hurt' : ''} ${ex.fledThem ? 'away' : ''} ${artUrl(themRole, ex.theirs) ? 'cs-art' : ''}">
          <div class="cs-pick">${label[ex.theirs]}</div>
          ${csBody(themRole, ex.theirs, ex.hurtThem, true, ex.weapon)}
          ${ex.theirs === 'shoot' ? '<div class="cs-flash"></div><div class="cs-bullet"></div>' : ''}
          ${ex.hurtThem ? `<div class="cs-dmg">-${ex.hurtThem} ❤️</div>` : ''}
          <div class="cs-name">${esc(this.label(themRole))}<br>${hearts(ex.hpThem)}</div>
        </div>
      </div>
      <div class="cs-headline ${ex.hurtThem && !ex.hurtMe ? 'good' : ex.hurtMe && !ex.hurtThem ? 'bad' : ''}">${headline}</div>
      <div class="cs-caption">${outcome}${ex.edge ? `<br><b>${ex.edge === 'mine' ? 'You held your ground: your blade struck first.' : 'They held their ground: their blade struck first.'}</b>` : ''}${ex.surprise ? `<br><b>${ex.surprise === 'mine' ? 'From behind: double damage!' : 'Caught from behind: double damage!'}</b>` : ''}</div>
      <div class="cs-hint">tap to continue</div>`;
    el.classList.remove('hidden', 'play');
    void el.offsetWidth;
    el.classList.add('play');
    const close = () => {
      clearTimeout(timer);
      el.classList.add('hidden');
      el.onclick = null;
      then?.();
    };
    const timer = setTimeout(close, 4200);
    el.onclick = close;
  }

  // ---------- Duel finale ----------

  // The last blow, played out as its own noir scene before the results card.
  showFinale(state, then) {
    const el = $('#finale', this.root);
    const ev = state.events?.[this.role] || [];
    const ex = ev.find((e) => e.type === 'exchange') || null;
    const meRole = this.role;
    const themRole = other(this.role);
    const me = esc(this.label(meRole));
    const them = esc(this.label(themRole));
    const won = state.winner === meRole;
    const lost = state.winner === themRole;
    const both = state.reason === 'bothDown';
    const timeout = state.reason === 'timeout';
    // Who falls, and what each is doing in the final frame.
    const meFalls = both || (lost && !timeout);
    const themFalls = both || (won && !timeout);
    // Standing poses only: the winner fires (or lands the tackle), everyone else squares up.
    const stance = (pick) => (['slash', 'lunge', 'charge'].includes(pick) ? pick : pick === 'parry' ? 'slash' : pick === 'shoot' || pick === 'dodge' ? 'shoot' : 'side');
    const mePose = stance(ex?.mine);
    const themPose = stance(ex?.theirs);
    const winnerMove = won ? ex?.mine : ex?.theirs;
    const title = both ? 'NOBODY WALKS AWAY' : timeout ? (state.winner === 'draw' ? 'DAWN. STALEMATE.' : won ? 'YOU OUTLASTED THEM' : 'THEY OUTLASTED YOU') : won ? 'YOU WALK AWAY' : 'THE STREET GOES QUIET';
    const line = finaleLine({ both, timeout, won, winnerMove, me, them, draw: state.winner === 'draw' });
    const flash = !timeout && ex?.weapon !== 'knife' && (ex?.mine === 'shoot' || ex?.theirs === 'shoot' || ex?.mine === 'dodge' || ex?.theirs === 'dodge');
    const sized = (role, pose, cls) => {
      const h = figure(role, pose, cls);
      return artUrl(role, pose) ? h.replace('<img ', `<img style="--s:${artScale(role, pose).h.toFixed(3)}" `) : h;
    };
    const knife = state.weapon === 'knife';
    const hitPose = knife ? 'knife-hit' : 'hit';
    const fig = (role, pose, falls, flip) => {
      // With knife art there's a drawn body on the cobbles; otherwise the hit pose topples over.
      const down = falls && knife && artUrl(role, 'knife-down');
      const body = falls
        ? `${sized(role, pose, 'pose-main')}${artUrl(role, hitPose) ? sized(role, hitPose, 'pose-hit') : ''}${down ? sized(role, 'knife-down', 'pose-down') : ''}`
        : sized(role, pose, 'pose-main');
      return `<div class="fn-fig ${flip ? 'right' : 'left'} ${falls ? 'falls' : 'stands'} ${down ? 'has-down' : ''}"><div class="fn-body ${flip ? 'cs-flip' : ''}">${body}</div></div>`;
    };
    el.innerHTML = html`<div class="fn-sky"></div><div class="fn-lamp"></div><div class="fn-rain"></div><div class="fn-rain far"></div>
      <div class="fn-stage">
        ${fig(meRole, mePose, meFalls, false)}
        ${fig(themRole, themPose, themFalls, true)}
      </div>
      <div class="fn-ground"></div>
      ${flash ? '<div class="fn-flash"></div>' : ''}
      <div class="fn-grain"></div><div class="fn-bars"></div>
      <div class="fn-text">
        <div class="fn-title ${won ? 'won' : lost ? 'lost' : ''}">${title}</div>
        <div class="fn-line">${line}</div>
        <div class="fn-stats">${me} ${'♥'.repeat(state.hp?.[meRole] ?? 0) || '✝'} &nbsp;·&nbsp; ${them} ${'♥'.repeat(state.hp?.[themRole] ?? 0) || '✝'} &nbsp;·&nbsp; turn ${state.turn}</div>
        <div class="fn-hint">tap to continue</div>
      </div>`;
    el.classList.remove('hidden', 'play');
    void el.offsetWidth;
    el.classList.add('play');
    el.onclick = () => {
      el.onclick = null;
      el.classList.add('hidden');
      then?.();
    };
  }

  showEnd(state) {
    if (this.duel && !this.finaleShown) {
      this.finaleShown = true;
      return this.showFinale(state, () => this.showEnd(state));
    }
    const youWon = state.winner === this.role;
    const titles = {
      escaped: youWon ? 'You escaped!' : 'They got away!',
      tag: youWon ? 'Tagged!' : 'Caught!',
      contact: youWon ? 'Got them!' : 'Caught!',
      collision: youWon ? 'Ran right into them!' : 'Ran straight into them!',
      timeout: youWon ? 'Time\'s up, you win!' : 'Out of time!',
      shotDown: youWon ? 'Victory!' : 'Taken down!',
      bothDown: 'Both down!',
    };
    if (this.duel && state.reason === 'timeout') titles.timeout = state.winner === 'draw' ? 'A draw!' : youWon ? 'Win on points!' : 'Lost on points!';
    const why = {
      escaped: 'The Runner reached the escape point.',
      tag: 'The Chaser timed the tag perfectly.',
      contact: 'They ended up on the same spot.',
      collision: 'They tried to pass each other on the same street.',
      timeout: this.duel ? `Time ran out after ${state.turnLimit} turns. Health left decides it.` : `The Runner didn't escape within ${state.turnLimit} turns.`,
      shotDown: `${esc(this.label(state.winner))} landed the final blow.`,
      bothDown: 'You took each other out in the same moment.',
    };
    const el = $('#end', this.root);
    el.innerHTML = html`<div class="end-card ${youWon ? 'win' : state.winner === 'draw' ? '' : 'lose'}">
      <div class="end-title">${titles[state.reason] || (youWon ? 'You win!' : 'You lose')}</div>
      <p>${why[state.reason] || ''}</p>
      <div class="replay" id="replay"></div>
      <div class="replay-legend">${this.duel
        ? `<span class="runner">● ${esc(this.label('runner'))}</span><span class="chaser">● ${esc(this.label('chaser'))}</span>`
        : '<span class="runner">● Runner</span><span class="chaser">● Chaser</span><span class="escape">● Escape</span>'}</div>
      <input type="range" id="scrub" min="0" max="${state.history.length - 1}" value="0" />
      <div class="end-buttons">
        <button id="again" class="primary">${this.duel ? 'Rematch' : 'Rematch (swap roles)'}</button>
        <button id="new" class="ghost">New game</button>
      </div>
    </div>`;
    el.classList.remove('hidden');
    const replay = this.world.createReplayMap($('#replay', el), state.history, this.duel ? null : state.escape);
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

// One noir line for the end of a duel, from your side.
function finaleLine({ both, timeout, won, winnerMove, me, them, draw }) {
  if (both) return 'Two shots in the dark, a heartbeat apart. The rain washes the street clean.';
  if (timeout) {
    if (draw) return 'The sun comes up on two tired gunmen. Neither of them blinked.';
    return won ? `${them} slips away into the morning crowd, bleeding. You'll find them again.` : `You slip away into the morning crowd, bleeding. ${them} won't forget you.`;
  }
  const how = {
    shoot: won ? 'One shot. It was all you needed.' : `One shot from ${them}. It was all they needed.`,
    dodge: won ? 'You hit the cobbles, rolled, and fired once from the shadows.' : `${them} hit the cobbles, rolled, and fired once from the shadows.`,
    charge: won ? 'You closed the gap before they could draw.' : `${them} was on you before you could draw.`,
    slash: won ? 'One clean cut in the lamplight.' : `${them}'s blade flashed once in the lamplight.`,
    lunge: won ? 'You stepped inside their guard. Quick. Quiet.' : `${them} stepped inside your guard. Quick. Quiet.`,
    parry: won ? 'You turned their blade and answered it.' : `${them} turned your blade and answered it.`,
  };
  const tail = won ? ` ${them} doesn't get up. You turn your collar to the rain and walk.` : ' The lamp flickers. Somewhere, a dog stops barking.';
  return (how[winnerMove] || (won ? "It's over." : "It's over for you.")) + tail;
}

// A duellist in the close-up: their move's pose, swapping to the hit pose on impact if they're hurt.
function csBody(role, pick, hurt, flip, weapon) {
  const hitPose = weapon === 'knife' ? 'knife-hit' : 'hit';
  const sized = (pose, cls) => {
    const html = figure(role, pose, cls);
    return artUrl(role, pose) ? html.replace('<img ', `<img style="--s:${artScale(role, pose).h.toFixed(3)}" `) : html;
  };
  const hit = hurt && artUrl(role, hitPose);
  return `<div class="cs-body ${flip ? 'cs-flip' : ''} ${hit ? 'has-hit' : ''}">${sized(pick, 'pose-main')}${hit ? sized(hitPose, 'pose-hit') : ''}</div>`;
}

// What happened in a standoff exchange, from your side: your move, then theirs.
export function cutsceneCaption(ex) {
  const mine = sideLine(ex.mine, ex.theirs, { hurtOther: ex.hurtThem, hurtSelf: ex.hurtMe, missed: ex.missedMine, fled: ex.fledMe, closed: ex.closedMe, d: ex.distance }, true);
  const theirs = sideLine(ex.theirs, ex.mine, { hurtOther: ex.hurtMe, hurtSelf: ex.hurtThem, missed: ex.missedTheirs, fled: ex.fledThem, closed: ex.closedThem, d: ex.distance }, false);
  return [mine, theirs].filter(Boolean).join(' ');
}

function sideLine(pick, otherPick, o, you) {
  const [I, them] = you ? ['You', 'them'] : ['They', 'you'];
  switch (pick) {
    case 'shoot':
      if (otherPick === 'dodge') return `${I} fired, but ${them === 'you' ? 'you' : 'they'} dived clear.`;
      if (o.hurtOther) return `${I} fired and hit.`;
      return `${I} fired from ${o.d} m and missed.`;
    case 'dodge':
      if (otherPick === 'shoot') return o.hurtOther ? `${I} dived and fired back from cover. Hit!` : `${I} dived and fired back, but missed.`;
      return `${I} dived for cover.`;
    case 'charge':
      if (o.closed) return `${I} charged in to close the gap.`;
      if (o.hurtOther) return `${I} charged and tackled ${them}.`;
      if (otherPick === 'shoot') return `${I} charged straight into the shot.`;
      return `${I} charged.`;
    case 'flee':
      return o.fled ? `${I} ran for it and got away.` : `${I} tried to run, but got hit.`;
    case 'break':
      return o.fled ? `${I} broke away and vanished down the street.` : `${I} broke away, but took a cut going.`;
    case 'slash':
      if (otherPick === 'break') return o.hurtOther ? `${I} slashed at the retreating back.` : `${I} slashed.`;
      if (otherPick === 'parry') return `${I} slashed, but the blade was turned aside.`;
      return o.hurtOther ? `${I} slashed and drew blood.` : `${I} slashed.`;
    case 'parry':
      if (otherPick === 'break') return `${I} braced to parry, and watched ${them} go.`;
      if (otherPick === 'slash') return `${I} parried and cut back.`;
      if (otherPick === 'lunge') return `${I} braced to parry, but the thrust came under the guard.`;
      return `${I} held the blade up, waiting.`;
    case 'lunge':
      if (otherPick === 'break') return o.hurtOther ? `${I} lunged after them and caught them.` : `${I} lunged.`;
      if (otherPick === 'parry') return `${I} lunged past the guard.`;
      if (otherPick === 'slash') return `${I} lunged straight into the slash.`;
      return o.hurtOther ? `${I} lunged and struck.` : `${I} lunged.`;
    default:
      return '';
  }
}

function describe(a, me) {
  if (a.kind === 'move') {
    const l = me.links.find((x) => x.pano === a.to);
    return `Walking ${l ? compassName(l.heading) : 'on'}`;
  }
  if (a.kind === 'tag') return 'Going for the tag';
  if (a.kind === 'shoot') return 'Shoot!';
  if (a.kind === 'dodge') return 'Dodge!';
  if (a.kind === 'charge') return 'Charge!';
  if (a.kind === 'flee') return 'Flee!';
  if (KNIFE_LABEL[a.kind]) return `${KNIFE_LABEL[a.kind].replace(/^\S+ /, '')}!`;
  return `Waiting, facing ${compassName(a.facing ?? 0)}`;
}

const KNIFE_LABEL = { creep: '👣 Creep in', hold: '✋ Hold', slip: '🌫️ Slip off', slash: '🔪 Slash', parry: '🛡️ Parry', lunge: '🗡️ Lunge', break: '🏃 Break away' };

// The quick card after a stalking round, from your side.
function stalkCard(e, them) {
  const line = {
    creep: { creep: 'You both crept in. The gap closes.', hold: `You crept in. ${them} held their ground, waiting.`, slip: `You crept after ${them} as they slipped off.` },
    hold: { creep: `${them} crept closer. You held still.`, hold: 'Neither of you moved. Rain drips from the gutters.', slip: `${them} slipped off while you held still.` },
    slip: { creep: `You slipped off, but ${them} followed.`, hold: 'You slipped off.', slip: 'You both melted into the side streets.' },
  }[e.mine]?.[e.theirs] || '';
  const extra = e.close ? (e.edge === 'mine' ? ' <b>They walked into your reach. You have the edge.</b>' : e.edge === 'theirs' ? ' <b>You walked into their reach. They have the edge.</b>' : ' <b>Within reach: blades out.</b>') : ` ${e.distance} m between you.`;
  return { cls: e.close ? 'hot' : 'warm', title: e.close ? 'Within reach' : 'Stalking', text: line + extra };
}

function roundTo(n, step) {
  return Math.max(step, Math.round(n / step) * step);
}

function eventCard(e, role, options = {}, duelName = null) {
  const them = duelName || ROLE_NAME[other(role)];
  if (duelName) {
    switch (e.type) {
      case 'stalk':
        return e.escapedMe || e.escapedThem ? null : stalkCard(e, esc(them));
      case 'start':
        if (e.weapon === 'knife') return { cls: 'intro', long: true, title: 'Knife duel!', text: `Hunt ${esc(them)} through the streets. When you spot each other, stalk: <b>Creep in</b>, <b>Hold</b> or <b>Slip off</b>. Within reach it's blades: <b>Slash</b> beats Lunge, <b>Lunge</b> beats Parry, <b>Parry</b> beats Slash. Get behind them for a double-damage first strike.` };
        return { cls: 'intro', long: true, title: 'Duel!', text: `Hunt ${esc(them)} through the streets. When you meet, pick <b>Shoot</b> (likelier to miss from far away), <b>Dodge</b>, <b>Charge</b> (tackles only up close) or <b>Flee</b>. You can only shoot what you're facing, so get behind them for a double-damage first strike.` };
      case 'standoff':
        return {
          cls: 'hot',
          title: 'STANDOFF!',
          text: `Face to face with ${esc(them)}, ${e.distance} m ${DIR_PHRASE[e.dir]}.${e.surprise === 'mine' ? ' <b>You caught them from behind: your first strike hits twice as hard!</b>' : e.surprise === 'theirs' ? ' <b>They got the drop on you. Their first strike hits twice as hard!</b>' : ''}${e.facingAway ? " You're facing away: no shooting until you turn." : ''}`,
        };
      case 'stillStandoff':
        if (e.knife) return { cls: 'hot', title: `Blades, round ${e.round}`, text: "Still within reach. It's not over until someone is out of hearts." };
        return { cls: 'hot', title: `Standoff, round ${e.round}`, text: `Neither of you backs down. It goes on until someone is out of hearts, or you both <b>Dodge</b> to break away.` };
      case 'fled':
        if (e.who === 'me') return { cls: 'cool', title: 'You got away', text: `You're out of the standoff, with one turn to get out of sight. Keep moving.` };
        if (e.who === 'them') return { cls: 'warm', title: `${esc(them)} ran for it`, text: 'They slipped out of the standoff. You have a turn before you can catch them in sight again.' };
        return { cls: 'cool', title: 'You both ran', text: 'Both of you bolted. Back to the hunt.' };
      case 'breakaway':
        return { cls: 'cool', title: 'Both dive for cover', text: 'Back to the hunt. Slip away, or come back fighting.' };
      case 'ping':
        return { cls: 'warm', title: 'Radar sweep', text: `${esc(them)} is somewhere around ${e.distance} m ${e.heading} of you. Check the red circle.` };
      case 'exchange':
      case 'gameOver':
        return null;
    }
  }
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
      return options.clues && e.distance
        ? { cls: 'warm', title: 'Footsteps…', text: `Someone ${DIR_PHRASE[e.dir]} (${e.compass}), about ${roundTo(e.distance, 10)} m away, out of sight round a corner.` }
        : { cls: 'warm', title: 'Footsteps…', text: `You hear someone ${DIR_PHRASE[e.dir]}, out of sight round a corner.` };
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
