// =============================================================
// ui.js — everything drawn in HTML on top of the 3D world:
// the start screen, the input-mode label, messages, and the help
// overlay, belief bars (with worshipper counts), the miracle chips,
// round timer and victory message.
// =============================================================

import { CONFIG } from './config.js';

const HELP = {
  mouse: [
    ['Move mouse', 'Move your hand across the battlefield'],
    ['Hold left click', 'Charge a strike over a rival city · release when full'],
    ['Left click on a rock', 'Pick it up · flick the mouse and let go to throw it'],
    ['Right click / SPACE', 'Raise a shield for a moment (time it just before a hit!)'],
    ['Rest over damage', 'Your hand rebuilds your own city by itself'],
    ['Hold E / release E', 'Charge / strike (keyboard)'],
    ['M', 'Switch to webcam / mouse'],
    ['H', 'Show / hide this help'],
  ],
  webcam: [
    ['Move your hand', 'Move the titan hand'],
    ['Point (index finger out)', 'Charge a strike over a rival city'],
    ['Open your hand', 'Release the strike (once the orb is full)'],
    ['Fist over a rock', 'Pick it up · swing your hand and open it to throw'],
    ['Open palm, still, over your shrine', 'Raise a shield for a moment'],
    ['Rest over damage', 'Your hand rebuilds your own city by itself'],
    ['C', 'Show / hide the webcam preview'],
    ['M', 'Switch to webcam / mouse'],
    ['H', 'Show / hide this help'],
  ],
};

// Short rules shown above the controls in the help overlay.
const HELP_RULES = [
  'Most worshippers when time runs out wins.',
  'Belief is your power: miracles spend it, your city earns it.',
  'A shield raised just before a strike lands is a PERFECT block: free, and the strike is hurled back.',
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
        el.querySelector('.belief-name').textContent = player.id === localId ? `${player.name} (you)` : player.name;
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
      setText(bar.people, `${people.toLocaleString()} worshippers`);
    }
  }

  // ---------- Miracle chips (what YOU can do right now) ----------
  // Greyed out when you can't afford it; the shield shows its cooldown.
  updateMiracles(state, localId, shieldCooldownLeft) {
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
      this.chips = { strike: make('Strike'), shield: make('Shield') };
    }
    const p = CONFIG.powers;
    const me = state.players.find((pl) => pl.id === localId);
    const powers = state.powers[localId];
    if (!me || !powers) return;

    const strike = this.chips.strike;
    strike.el.classList.toggle('off', me.belief < p.strikeCost && !powers.charge);
    strike.el.classList.toggle('active', !!powers.charge);
    setText(strike.cost, String(p.strikeCost));

    const shield = this.chips.shield;
    const wait = shieldCooldownLeft;
    shield.el.classList.toggle('off', !powers.shield && (wait > 0 || me.belief < p.shieldCost));
    shield.el.classList.toggle('active', !!powers.shield);
    setText(shield.cost, powers.shield ? 'up' : wait > 0 ? `${Math.ceil(wait)}s` : String(p.shieldCost));
  }

  // The bar shakes red when a power fails.
  flashBar(playerId) {
    const bar = this.bars?.get(playerId);
    if (!bar) return;
    bar.el.classList.remove('failed');
    void bar.el.offsetWidth; // restart the CSS animation
    bar.el.classList.add('failed');
  }

  // ---------- Round timer ----------

  updateTimer(round, phase) {
    const el = document.getElementById('round-timer');
    if (!round) return;
    const secs = Math.ceil(round.timeLeft);
    const text = `Round ${round.number} · ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle('urgent', phase === 'playing' && secs <= 10);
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
