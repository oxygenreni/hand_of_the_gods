// =============================================================
// ui.js — everything drawn in HTML on top of the 3D world:
// the start screen, the input-mode label, messages, and the help
// overlay, belief bars (with worshipper counts), the miracle chips,
// round timer and victory message.
// =============================================================

import { CONFIG } from '../shared/config.js';

const HELP = {
  mouse: [
    ['Move mouse', 'Move your hand across the battlefield'],
    ['Hold left click', 'Charge a strike over a rival city · release when full'],
    ['Left click on a rock', 'Pick it up · flick the mouse and let go to throw it'],
    ['…keep holding the rock', 'It catches fire: a FIREBALL (fire spreads between buildings)'],
    ['Hold T / middle button', 'Summon a COMET STORM over a rival city · release when ready'],
    ['Right click / SPACE', 'Raise a shield for a moment (time it just before a hit!)'],
    ['Rest over damage', 'Your hand rebuilds your own city by itself'],
    ['Hold E / release E', 'Charge / strike (keyboard)'],
    ['M', 'Switch to webcam / mouse'],
    ['Esc', 'Open the lobby (rooms of up to 4 gods)'],
    ['H / P', 'Show / hide this help · the frame rate'],
    ['L', 'Low / high quality (low = for slower computers)'],
  ],
  webcam: [
    ['Move your hand', 'Move the titan hand'],
    ['Point (index finger out)', 'Charge a strike over a rival city'],
    ['Open your hand', 'Release the strike (once the orb is full)'],
    ['Fist over a rock', 'Pick it up · swing your hand and open it to throw'],
    ['…keep holding the rock', 'It catches fire: a FIREBALL (fire spreads between buildings)'],
    ['Two fingers out', 'Summon a COMET STORM over a rival city · open your hand to unleash'],
    ['Open palm, still, over your shrine', 'Raise a shield for a moment'],
    ['Rest over damage', 'Your hand rebuilds your own city by itself'],
    ['C', 'Show / hide the webcam preview'],
    ['G · 1–6', 'Gesture numbers · record a gesture (1 open 2 fist 3 point 4 two 5 relaxed 6 other)'],
    ['M', 'Switch to webcam / mouse'],
    ['Esc', 'Open the lobby (rooms of up to 4 gods)'],
    ['H / P', 'Show / hide this help · the frame rate'],
    ['L', 'Low / high quality (low = for slower computers)'],
  ],
};

// Short rules shown above the controls in the help overlay.
const HELP_RULES = [
  'Most worshippers when time runs out wins.',
  'Belief is your power: miracles spend it, your city earns it.',
  'A shield raised just before a strike lands is a PERFECT block: free, and the strike is hurled back.',
  'Rest your hand over a fire in your own city to put it out.',
  'An unharmed, healthy city slowly grows. In the last 30 seconds every miracle costs half.',
];

export class UI {
  constructor() {
    this.startScreen = document.getElementById('start-screen');
    this.modeLabel = document.getElementById('mode-label');
    this.message = document.getElementById('message');
    this.help = document.getElementById('help-overlay');
    this.helpList = document.getElementById('help-list');
    this.helpTitle = document.getElementById('help-title');
    this.messageTimer = null;
    this.helpMode = 'mouse';
    this._setUpHowTo();
  }

  // ---------- "How to play" panel on the start screen ----------
  // The text lives in index.html (#howto); this only opens / closes it
  // and switches between the "hand" and "mouse" lists.
  _setUpHowTo() {
    const panel = document.getElementById('howto');
    const openButton = document.getElementById('howto-open');
    const closeButton = document.getElementById('howto-close');
    const open = () => { panel.classList.remove('hidden'); closeButton.focus(); };
    const close = () => { panel.classList.add('hidden'); openButton.focus(); };
    openButton.addEventListener('click', open);
    closeButton.addEventListener('click', close);
    // Clicking the dark area around the panel closes it too.
    panel.addEventListener('click', (e) => { if (e.target === panel) close(); });
    window.addEventListener('keydown', (e) => {
      if (e.code === 'Escape' && !panel.classList.contains('hidden')) close();
    });
    // Tabs: show the list that matches the clicked tab.
    const tabs = panel.querySelectorAll('.howto-tab');
    tabs.forEach((tab) => tab.addEventListener('click', () => {
      tabs.forEach((t) => t.classList.toggle('active', t === tab));
      panel.querySelectorAll('.howto-list').forEach((list) => {
        list.classList.toggle('hidden', list.dataset.list !== tab.dataset.tab);
      });
    }));
  }

  // Calls `callback("webcam")` or `callback("mouse")` when a start button is clicked.
  onChooseMode(callback) {
    const buttons = this.startScreen.querySelectorAll('button[data-mode]');
    buttons.forEach((button) => {
      button.addEventListener('click', () => {
        buttons.forEach((b) => (b.disabled = true));
        callback(button.dataset.mode);
      });
    });
  }

  // Progress text while something loads (e.g. the webcam): on the start
  // screen if it's still showing, otherwise as an in-game message.
  showStatus(text) {
    if (!this.startScreen.classList.contains('hidden')) {
      this.startScreen.querySelector('.hint').textContent = text;
    } else {
      this.showMessage(text, 10);
    }
  }

  hideStartScreen() {
    this.startScreen.classList.add('hidden');
    document.getElementById('howto').classList.add('hidden');
    document.getElementById('hud').classList.remove('hidden');
  }

  setModeLabel(mode) {
    this.modeLabel.textContent = mode === 'webcam' ? '✋ webcam' : '🖱 mouse';
    this.helpMode = mode;
    if (!this.help.classList.contains('hidden')) this._fillHelp();
  }

  // A short message in the middle-top of the screen.
  showMessage(text, seconds = 3) {
    this.message.textContent = text;
    // Sit just below the score bars, timer and miracle chips, so it never
    // covers them (their height depends on the screen size).
    const bar = document.getElementById('top-bar');
    const hudShown = !document.getElementById('hud').classList.contains('hidden');
    if (bar && hudShown) this.message.style.top = `${Math.round(bar.getBoundingClientRect().bottom + 18)}px`;
    else this.message.style.top = '';
    this.message.classList.add('visible');
    clearTimeout(this.messageTimer);
    this.messageTimer = setTimeout(() => this.message.classList.remove('visible'), seconds * 1000);
  }

  toggleHelp() {
    const show = this.help.classList.contains('hidden');
    if (show) this._fillHelp();
    this.help.classList.toggle('hidden', !show);
  }

  _fillHelp() {
    this.helpTitle.textContent = this.helpMode === 'webcam' ? 'Controls — Webcam' : 'Controls — Mouse';
    const rules = HELP_RULES.map((text) => {
      const row = document.createElement('div');
      row.className = 'help-rule';
      row.textContent = text;
      return row;
    });
    this.helpList.replaceChildren(
      ...rules,
      ...HELP[this.helpMode].map(([key, action]) => {
        const row = document.createElement('div');
        row.className = 'help-row';
        const k = document.createElement('span');
        k.className = 'help-key';
        k.textContent = key;
        const a = document.createElement('span');
        a.textContent = action;
        row.append(k, a);
        return row;
      })
    );
  }

  // ---------- Belief bars (one per player) ----------

  buildBeliefBars(players, localId) {
    const box = document.getElementById('belief-bars');
    this.bars = new Map();
    // Your own bar first.
    const ordered = [...players].sort((a, b) => (b.id === localId) - (a.id === localId));
    box.replaceChildren(
      ...ordered.map((player) => {
        const el = document.createElement('div');
        el.className = 'belief';
        el.style.setProperty('--player-color', player.color);
        el.innerHTML = `
          <div class="belief-top"><span class="belief-name"></span><span class="belief-people"></span></div>
          <div class="belief-track"><div class="belief-fill"></div></div>
          <div class="belief-bottom"><span>belief</span><span class="belief-value"></span></div>`;
        // Add "(you)" after your own name, unless your name is already "You".
        const mine = player.id === localId && player.name.trim().toLowerCase() !== 'you';
        el.querySelector('.belief-name').textContent = mine ? `${player.name} (you)` : player.name;
        this.bars.set(player.id, {
          el,
          fill: el.querySelector('.belief-fill'),
          value: el.querySelector('.belief-value'),
          people: el.querySelector('.belief-people'),
        });
        return el;
      })
    );
  }

  // Belief (the bar) and worshippers (the score) for every player.
  updateBeliefBars(players, scale, state) {
    if (!this.bars) return;
    for (const player of players) {
      const bar = this.bars.get(player.id);
      if (!bar) continue;
      const pct = Math.max(0, Math.min(100, (player.belief / scale) * 100));
      bar.fill.style.width = `${pct}%`;
      setText(bar.value, String(Math.floor(player.belief)));
      const people = Math.floor(state?.cities[player.id]?.population ?? 0);
      // A god who left the room mid-round: their city lies in ash.
      bar.el.classList.toggle('departed', !!player.gone);
      setText(bar.people, player.gone ? 'departed' : `${people.toLocaleString()} worshippers`);
    }
  }

  // ---------- Miracle chips (what YOU can do right now) ----------
  // Greyed out when you can't afford it; the shield and the storm show
  // their cooldowns. `info` = { shieldWait, stormWait, factor } (from rules.js).
  updateMiracles(state, localId, info) {
    const box = document.getElementById('miracles');
    if (!box || !state) return;
    if (!this.chips) {
      const make = (name) => {
        const chip = document.createElement('div');
        chip.className = 'miracle';
        chip.innerHTML = `<span class="miracle-name">${name}</span><span class="miracle-cost"></span>`;
        box.append(chip);
        return { el: chip, cost: chip.querySelector('.miracle-cost') };
      };
      this.chips = { strike: make('Strike'), shield: make('Shield'), fireball: make('Fireball'), storm: make('Comet Storm') };
    }
    const p = CONFIG.powers;
    const f = info.factor; // the last rites make everything cheaper
    const price = (cost) => Math.round(cost * f);
    const me = state.players.find((pl) => pl.id === localId);
    const powers = state.powers[localId];
    if (!me || !powers) return;

    const strike = this.chips.strike;
    strike.el.classList.toggle('off', me.belief < price(p.strikeCost) && !powers.charge);
    strike.el.classList.toggle('active', !!powers.charge);
    setText(strike.cost, String(price(p.strikeCost)));

    const shield = this.chips.shield;
    const wait = info.shieldWait;
    shield.el.classList.toggle('off', !powers.shield && (wait > 0 || me.belief < price(p.shieldCost)));
    shield.el.classList.toggle('active', !!powers.shield);
    setText(shield.cost, powers.shield ? 'up' : wait > 0 ? `${Math.ceil(wait)}s` : String(price(p.shieldCost)));

    // Fireball: hold a rock until it burns.
    const fireball = this.chips.fireball;
    const burning = state.rocks?.some((r) => r.heldBy === localId && r.fire);
    fireball.el.classList.toggle('off', !burning && me.belief < price(CONFIG.fire.fireballCost));
    fireball.el.classList.toggle('active', !!burning);
    setText(fireball.cost, String(price(CONFIG.fire.fireballCost)));

    const storm = this.chips.storm;
    const stormWait = info.stormWait;
    storm.el.classList.toggle('off', !powers.storm && (stormWait > 0 || me.belief < price(CONFIG.storm.cost)));
    storm.el.classList.toggle('active', !!powers.storm);
    setText(storm.cost, stormWait > 0 ? `${Math.ceil(stormWait)}s` : String(price(CONFIG.storm.cost)));
  }

  // The bar shakes red when a power fails.
  flashBar(playerId) {
    const bar = this.bars?.get(playerId);
    if (!bar) return;
    bar.el.classList.remove('failed');
    void bar.el.offsetWidth; // restart the CSS animation
    bar.el.classList.add('failed');
  }

  // ---------- Online status (bottom center) ----------
  // e.g. "3 gods present" or "no other gods answer…". Empty text hides it.
  setNetStatus(text) {
    setText(document.getElementById('net-status'), text);
  }

  // ---------- Performance readout (P) ----------
  togglePerf() {
    document.getElementById('perf').classList.toggle('hidden');
  }

  updatePerf(fps, pixelRatio, quality = 'high') {
    const el = document.getElementById('perf');
    if (el.classList.contains('hidden')) return;
    setText(el, `${Math.round(fps)} fps · resolution ${pixelRatio.toFixed(2)}× · ${quality} quality`);
  }

  // ---------- Round timer ----------

  updateTimer(round, phase) {
    const el = document.getElementById('round-timer');
    if (!round) return;
    const secs = Math.ceil(round.timeLeft);
    const text = `Round ${round.number} · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('urgent', phase === 'playing' && secs <= CONFIG.round.finalSeconds);
  }

  // ---------- Victory ----------

  showVictory({ winnerId, scores }, localId) {
    const winner = scores.find((s) => s.playerId === winnerId);
    let eyebrow, title;
    if (!winner) {
      eyebrow = 'The heavens are silent';
      title = 'The gods stand equal';
    } else if (winnerId === localId) {
      eyebrow = 'Your name is sung across the abyss';
      title = 'You are exalted';
    } else {
      eyebrow = 'Your worshippers fall silent';
      title = `${winner.name} prevails`;
    }
    document.getElementById('victory-eyebrow').textContent = eyebrow;
    document.getElementById('victory-title').textContent = title;
    document.getElementById('victory-scores').textContent = scores
      .map((s) => `${s.playerId === localId ? 'You' : s.name} — ${s.worshippers.toLocaleString()} worshippers`)
      .join('   ·   ');
    const box = document.getElementById('victory');
    box.classList.remove('hidden', 'leaving');
  }

  hideVictory() {
    const box = document.getElementById('victory');
    if (box.classList.contains('hidden')) return;
    box.classList.add('leaving');
    setTimeout(() => box.classList.add('hidden'), 1200);
  }

  // Shown if the game cannot run at all (e.g. no WebGL).
  showFatal(text) {
    const box = document.getElementById('fatal');
    box.textContent = text;
    box.classList.remove('hidden');
    this.startScreen.classList.add('hidden');
  }
}

// Changes an element's text only when it's different (avoids needless
// page re-layout every frame).
function setText(el, text) {
  if (el.textContent !== text) el.textContent = text;
}
