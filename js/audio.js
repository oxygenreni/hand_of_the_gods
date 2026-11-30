// =============================================================
// audio.js â€” every sound is synthesized live with the Web Audio
// API. There are no audio files.
//
// Browsers only allow sound after a click, so `start()` is called
// from the start-screen button. If audio is unavailable, every
// function quietly does nothing.
//
// Where a sound happens matters. Many functions take a `place`:
//   { pan, near }  pan:  -1 (left of the screen) â€¦ 1 (right)
//                  near: 1 = at your own city, 0 = far away
// Far sounds (a strike on the rival city) are quieter and muffled;
// near ones (a strike on YOUR city) are loud and sharp.
// effects.js works out the place from world positions.
// =============================================================

import { CONFIG } from '../shared/config.js';

// A sound right in front of you (your own hand, the UI).
const HERE = { pan: 0, near: 1 };

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.charges = new Map(); // playerId â†’ running charge rumble (one per god)
    this.shield = null;       // running shield hum (yours)
    this.choir = null;        // running nurture choir (yours)
    this.warning = null;      // running "a strike is aimed at you" throb

    // Some browsers pause sound in background tabs; any click or key wakes it.
    const wake = () => {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    };
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
  }

  // Must be called from a click.
  start() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      const a = CONFIG.audio;

      // Signal path:
      //   every sound â†’ bus â”€â”¬â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â†’ master â†’ duck â†’ limiter â†’ speakers
      //                      â””â†’ reverb send â†’ reverb â”€â”˜
      // The limiter stops loud moments (impacts) from distorting.
      // The duck lets the whole world fall silent after an impact.
      this.limiter = this.ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -14;
      this.limiter.knee.value = 12;
      this.limiter.ratio.value = 6;
      this.limiter.attack.value = 0.003;
      this.limiter.release.value = 0.25;
      this.limiter.connect(this.ctx.destination);

      this.duck = this._gain(1);
      this.duck.connect(this.limiter);
      this.master = this._gain(a.masterVolume);
      this.master.connect(this.duck);
      this.bus = this._gain(1);
      this.bus.connect(this.master);

      // Echo of a vast space: a "convolution reverb" built from decaying noise.
      this.reverb = this.ctx.createConvolver();
      this.reverb.buffer = this._makeImpulse(a.reverbSeconds);
      const send = this._gain(a.reverbAmount);
      this.bus.connect(send).connect(this.reverb).connect(this.master);

      this.brownNoise = this._makeNoise('brown');
      this.whiteNoise = this._makeNoise('white');
      this._startAmbience();
    } catch (error) {
      console.warn('Audio unavailable:', error);
      this.ctx = null;
    }
  }

  get ready() {
    return !!this.ctx;
  }

  // ---------- Building blocks ----------

  // Two seconds of noise. "brown" is deep and rumbly, "white" is bright hiss.
  _makeNoise(kind) {
    const length = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      if (kind === 'white') {
        data[i] = white * 0.5;
      } else {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      }
    }
    return buffer;
  }

  // The "shape" of the reverb: stereo noise that fades out over `seconds`.
  _makeImpulse(seconds) {
    const rate = this.ctx.sampleRate;
    const length = Math.floor(rate * seconds);
    const buffer = this.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 2.8);
      }
    }
    return buffer;
  }

  _noise(kind = 'brown', loop = true) {
    const src = this.ctx.createBufferSource();
    src.buffer = kind === 'white' ? this.whiteNoise : this.brownNoise;
    src.loop = loop;
    return src;
  }

  _gain(value = 0) {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
  }

  _filter(type, frequency, Q = 1) {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = frequency;
    f.Q.value = Q;
    return f;
  }

  // An output for one sound, set up for where it happens (see the top of
  // this file). Connect the sound to the returned node.
  _placed(place = HERE, volume = 1) {
    const a = CONFIG.audio;
    const near = Math.max(0, Math.min(1, place.near));
    const out = this._gain(volume * (a.farVolume + (1 - a.farVolume) * near));
    const muffle = this._filter('lowpass', a.farMuffle + (16000 - a.farMuffle) * near * near, 0.7);
    let last = out.connect(muffle);
    if (this.ctx.createStereoPanner) {
      const pan = this.ctx.createStereoPanner();
      pan.pan.value = Math.max(-1, Math.min(1, place.pan));
      last = last.connect(pan);
    }
    last.connect(this.bus);
    return out;
  }

  // Smoothly fades a running sound out, then stops it.
  _fadeOut(voice, seconds = 0.4) {
    if (!voice) return;
    const t = this.ctx.currentTime;
    voice.out.gain.cancelScheduledValues(t);
    voice.out.gain.setValueAtTime(voice.out.gain.value, t);
    voice.out.gain.linearRampToValueAtTime(0, t + seconds);
    voice.sources.forEach((s) => { try { s.stop(t + seconds + 0.05); } catch { /* already stopped */ } });
  }

  // A one-shot burst of noise through a filter, with a quick attack and a decay.
  _noiseBurst(dest, t, { kind = 'brown', type = 'lowpass', from, to, Q = 1, volume, attack = 0.005, decay }) {
    const src = this._noise(kind, false);
    const f = this._filter(type, from, Q);
    f.frequency.setValueAtTime(from, t);
    if (to) f.frequency.exponentialRampToValueAtTime(to, t + attack + decay);
    const g = this._gain(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(volume, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    src.connect(f).connect(g).connect(dest);
    src.start(t);
    src.stop(t + attack + decay + 0.05);
  }

  // The world's background: wind, and a deep drone rising from the abyss.
  _startAmbience() {
    const a = CONFIG.audio;
    // Wind with slow gusts.
    const wind = this._noise();
    const windFilter = this._filter('lowpass', 320);
    wind.connect(windFilter).connect(this._gain(a.ambienceVolume)).connect(this.bus);
    wind.start();
    const gust = this.ctx.createOscillator();
    gust.frequency.value = 0.07;
    gust.connect(this._gain(120)).connect(windFilter.frequency);
    gust.start();

    // Drone: low tones slightly out of tune, so they slowly "beat" against each other.
    const droneFilter = this._filter('lowpass', 180);
    const droneGain = this._gain(a.droneVolume);
    droneFilter.connect(droneGain).connect(this.bus);
    [55, 55.35, 82.4].forEach((freq) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      osc.connect(droneFilter);
      osc.start();
    });
    // The drone swells and fades very slowly.
    const swell = this.ctx.createOscillator();
    swell.frequency.value = 0.045;
    swell.connect(this._gain(a.droneVolume * 0.5)).connect(droneGain.gain);
    swell.start();
  }

  // ---------- Strike ----------

  // A god starts charging. Each god has its own rumble, so two charges
  // at once don't cut each other off.
  startCharge(playerId, seconds, place = HERE) {
    if (!this.ready || this.charges.has(playerId)) return;
    const t = this.ctx.currentTime;
    const env = this._gain(0);
    env.connect(this._placed(place));
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(0.55, t + seconds);

    // Rising rumble.
    const noise = this._noise();
    const filter = this._filter('lowpass', 90);
    filter.frequency.setValueAtTime(90, t);
    filter.frequency.exponentialRampToValueAtTime(700, t + seconds);
    noise.connect(filter).connect(env);
    // A low tone that climbs.
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(38, t);
    osc.frequency.exponentialRampToValueAtTime(85, t + seconds);
    osc.connect(this._filter('lowpass', 240)).connect(this._gain(0.35)).connect(env);
    // Wind being sucked inward: a hiss that rises in pitch.
    const hiss = this._noise('white');
    const hissFilter = this._filter('bandpass', 300, 2.5);
    hissFilter.frequency.setValueAtTime(300, t);
    hissFilter.frequency.exponentialRampToValueAtTime(2400, t + seconds);
    hiss.connect(hissFilter).connect(this._gain(0.22)).connect(env);

    noise.start();
    osc.start();
    hiss.start();
    this.charges.set(playerId, { out: env, sources: [noise, osc, hiss] });
  }

  stopCharge(playerId) {
    if (!this.ready) return;
    this._fadeOut(this.charges.get(playerId), 0.08);
    this.charges.delete(playerId);
  }

  // The moment a strike is released: a thunder-crack and a falling whoosh
  // (placed at the striking hand).
  release(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);
    this._noiseBurst(out, t, { kind: 'white', type: 'highpass', from: 900, volume: 0.7, decay: 0.35 });
    this._noiseBurst(out, t, { kind: 'white', type: 'bandpass', from: 2500, to: 200, Q: 1.5, volume: 0.4, attack: 0.02, decay: 0.45 });
  }

  // The column lands: a crack, a deep boom, falling rubble. If the strike
  // was blocked, a shield rings like a struck bell; if the shield gave out,
  // it shatters.
  impact(place = HERE, { blocked = false, shieldBroken = false, ruined = 0 } = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);

    // Crack of noise.
    this._noiseBurst(out, t, { from: blocked ? 4000 : 2500, to: 80, volume: 1.1, attack: 0.003, decay: 2.4 });

    // Deep boom.
    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(90, t);
    boom.frequency.exponentialRampToValueAtTime(28, t + 1.4);
    const bg = this._gain(0);
    bg.gain.setValueAtTime(1.2, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
    boom.connect(bg).connect(out);
    boom.start(t);
    boom.stop(t + 1.9);

    if (blocked) this._bell(out, t, 0.5);
    if (shieldBroken) this._shatter(out, t);
    // Buildings grinding down into rubble (louder the more fell).
    if (ruined > 0) {
      const volume = Math.min(0.6, 0.15 + ruined * 0.03);
      this._noiseBurst(out, t + 0.25, { type: 'bandpass', from: 380, to: 140, Q: 0.8, volume, attack: 0.3, decay: 2.8 });
    }
  }

  // ---------- Rocks ----------

  // Stone grinding loose from the ground as a hand closes on it.
  rockGrab(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place, 0.8);
    this._noiseBurst(out, t, { type: 'bandpass', from: 260, to: 120, Q: 1.2, volume: 0.5, attack: 0.04, decay: 0.6 });
  }

  // A rock leaving the hand: a whoosh that is louder for a harder throw.
  rockThrow(place = HERE, speed = 40) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);
    const strength = Math.min(1, speed / 80);
    this._noiseBurst(out, t, { kind: 'white', type: 'bandpass', from: 500, to: 1600, Q: 1.4, volume: 0.15 + 0.3 * strength, attack: 0.05, decay: 0.5 });
  }

  // A rock crashing down: a short boom and rubble (smaller than a strike).
  // Blocked by a shield it rings; on your own city it just crumbles.
  rockImpact(place = HERE, { blocked = false, ruined = 0, harmless = false } = {}) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);
    this._noiseBurst(out, t, { from: blocked ? 3000 : 1600, to: 70, volume: harmless ? 0.35 : 0.7, attack: 0.003, decay: 1.1 });
    if (!harmless) {
      const boom = this.ctx.createOscillator();
      boom.type = 'sine';
      boom.frequency.setValueAtTime(70, t);
      boom.frequency.exponentialRampToValueAtTime(30, t + 0.7);
      const g = this._gain(0);
      g.gain.setValueAtTime(0.8, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.9);
      boom.connect(g).connect(out);
      boom.start(t);
      boom.stop(t + 1);
    }
    if (blocked) this._bell(out, t, 0.3);
    if (ruined > 0) {
      this._noiseBurst(out, t + 0.15, { type: 'bandpass', from: 420, to: 160, Q: 0.8, volume: Math.min(0.45, 0.12 + ruined * 0.05), attack: 0.2, decay: 1.6 });
    }
  }

  // A rock landing in the fields: a dull thud.
  rockLand(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noiseBurst(this._placed(place), t, { from: 500, to: 60, volume: 0.45, attack: 0.002, decay: 0.5 });
  }

  // ---------- Fire ----------

  // A rock bursting into flame in the hand: a roaring whoomph.
  ignite(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);
    this._noiseBurst(out, t, { type: 'bandpass', from: 300, to: 1200, Q: 0.9, volume: 0.45, attack: 0.08, decay: 0.7 });
  }

  // Fire catching on a building: a short crackle.
  crackle(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place, 0.7);
    for (let i = 0; i < 4; i++) {
      this._noiseBurst(out, t + i * 0.06 + Math.random() * 0.05, { kind: 'white', type: 'highpass', from: 2500, volume: 0.12, attack: 0.002, decay: 0.05 });
    }
  }

  // A fire put out by a nurturing palm: a hiss of steam.
  hiss(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    this._noiseBurst(this._placed(place, 0.7), t, { kind: 'white', type: 'highpass', from: 3500, to: 6000, volume: 0.25, attack: 0.03, decay: 0.8 });
  }

  // ---------- Comet Storm ----------

  // The storm is unleashed: rolling thunder.
  stormUnleash(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);
    this._noiseBurst(out, t, { from: 900, to: 60, volume: 0.9, attack: 0.05, decay: 3.2 });
    this._noiseBurst(out, t + 0.4, { from: 500, to: 50, volume: 0.6, attack: 0.2, decay: 2.5 });
  }

  // A comet falling: a whistle sliding down.
  cometFall(place = HERE, seconds = 0.8) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place, 0.35);
    this._noiseBurst(out, t, { kind: 'white', type: 'bandpass', from: 3000, to: 500, Q: 6, volume: 0.25, attack: seconds * 0.7, decay: seconds * 0.4 });
  }

  // ---------- The last rites ----------

  // A deep bell tolls once as the final seconds of a round begin.
  toll() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(HERE, 0.9);
    this._bell(out, t, 0.7);
    this._noiseBurst(out, t, { from: 200, to: 40, volume: 0.5, attack: 0.01, decay: 3 });
  }

  // A metallic ring (shield taking a hit).
  _bell(dest, t, volume) {
    [1, 2.76, 5.4, 8.93].forEach((ratio, i) => {
      const osc = this.ctx.createOscillator();
      osc.frequency.value = 220 * ratio;
      const g = this._gain(0);
      g.gain.setValueAtTime(volume / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5 / (i * 0.6 + 1));
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + 2.6);
    });
  }

  // Glass-like shards: many short high pings plus a bright crash.
  _shatter(dest, t) {
    this._noiseBurst(dest, t, { kind: 'white', type: 'highpass', from: 2500, volume: 0.45, decay: 0.9 });
    for (let i = 0; i < 9; i++) {
      const start = t + Math.random() * 0.35;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = 1800 + Math.random() * 3200;
      const g = this._gain(0);
      g.gain.setValueAtTime(0.12, start);
      g.gain.exponentialRampToValueAtTime(0.0001, start + 0.5 + Math.random() * 0.8);
      osc.connect(g).connect(dest);
      osc.start(start);
      osc.stop(start + 1.4);
    }
  }

  // After an impact: everything drops to near-quiet for a beat.
  silence(seconds) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const g = this.duck.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(1, t);
    g.setValueAtTime(1, t + 0.5);                 // let the boom land
    g.linearRampToValueAtTime(0.12, t + 0.9);     // the hush
    g.setValueAtTime(0.12, t + 0.9 + seconds);
    g.linearRampToValueAtTime(1, t + 2.4 + seconds);
  }

  // The charge collapses into nothing.
  fizzle(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.7);
    const g = this._gain(0);
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    osc.connect(this._filter('lowpass', 900)).connect(g).connect(this._placed(place));
    osc.start(t);
    osc.stop(t + 0.85);
  }

  // Not enough belief: a dull, hollow "dun-dun".
  fail() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    [0, 0.16].forEach((offset, i) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = i === 0 ? 110 : 82;
      const g = this._gain(0);
      g.gain.setValueAtTime(0.0001, t + offset);
      g.gain.linearRampToValueAtTime(0.18, t + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.25);
      osc.connect(this._filter('lowpass', 400)).connect(g).connect(this.bus);
      osc.start(t + offset);
      osc.stop(t + offset + 0.3);
    });
  }

  // A low, throbbing horn while a rival's strike is aimed at YOUR city.
  // Call every frame with the charge progress (0 = no threat). It grows
  // louder, brighter and faster as the strike gets closer.
  setWarning(level) {
    if (!this.ready) return;
    if (level > 0 && !this.warning) {
      const out = this._gain(0);
      out.connect(this.bus);
      const filter = this._filter('lowpass', 200, 2);
      // The throb: a slow wobble of the volume.
      const throb = this._gain(0.5);
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 2;
      lfo.connect(this._gain(0.5)).connect(throb.gain);
      filter.connect(throb).connect(out);
      // Two notes a tritone apart: the most unsettling interval.
      const sources = [55, 77.8].map((freq) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.connect(filter);
        osc.start();
        return osc;
      });
      lfo.start();
      sources.push(lfo);
      this.warning = { out, sources, filter, lfo };
    }
    if (!this.warning) return;
    if (level <= 0) {
      this._fadeOut(this.warning, 0.5);
      this.warning = null;
      return;
    }
    const t = this.ctx.currentTime;
    this.warning.out.gain.setTargetAtTime(level * CONFIG.audio.warningVolume, t, 0.1);
    this.warning.filter.frequency.setTargetAtTime(200 + level * 900, t, 0.1);
    this.warning.lfo.frequency.setTargetAtTime(2 + level * 5, t, 0.1);
  }

  // ---------- Shield ----------

  // The dome rises: a deep "whoomp" and a soft shimmer.
  shieldUp(place = HERE) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const out = this._placed(place);
    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(60, t);
    osc.frequency.exponentialRampToValueAtTime(160, t + 0.45);
    const g = this._gain(0);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.4, t + 0.08);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    osc.connect(g).connect(out);
    osc.start(t);
    osc.stop(t + 0.75);
    [660, 990].forEach((freq, i) => {
      const s = this.ctx.createOscillator();
      s.type = 'triangle';
      s.frequency.value = freq;
      const sg = this._gain(0);
      sg.gain.setValueAtTime(0.0001, t + 0.1 + i * 0.05);
      sg.gain.linearRampToValueAtTime(0.06, t + 0.2 + i * 0.05);
      sg.gain.exponentialRampToValueAtTime(0.0001, t + 1.4);
      s.connect(sg).connect(out);
      s.start(t);
      s.stop(t + 1.5);
    });
  }

  // The hum while YOUR shield is up.
  setShield(active) {
    if (!this.ready) return;
    if (active && !this.shield) {
      const t = this.ctx.currentTime;
      const out = this._gain(0);
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(0.12, t + 0.4);
      out.connect(this.bus);
      const sources = [110, 110.8, 165.2].map((f) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.value = f;
        osc.connect(out);
        osc.start();
        return osc;
      });
      this.shield = { out, sources };
    } else if (!active && this.shield) {
      this._fadeOut(this.shield, 0.4);
      this.shield = null;
    }
  }

  // ---------- Nurture: a soft synthesized choir ----------

  setNurture(active) {
    if (!this.ready) return;
    if (active && !this.choir) {
      const t = this.ctx.currentTime;
      const out = this._gain(0);
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(0.16, t + 1.2);
      // "Ah" vowel: two resonant filters shape buzzing tones into voices.
      const mix = this._gain(1);
      mix.connect(this._filter('bandpass', 750, 6)).connect(out);
      mix.connect(this._filter('bandpass', 1150, 8)).connect(out);
      out.connect(this.bus);
      // A warm open chord, each voice slightly detuned with its own vibrato.
      const sources = [];
      [196, 246.9, 293.7, 392, 196.6].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        const vib = this.ctx.createOscillator();
        vib.frequency.value = 4.5 + i * 0.4;
        vib.connect(this._gain(freq * 0.006)).connect(osc.frequency);
        osc.connect(this._gain(0.25)).connect(mix);
        osc.start();
        vib.start();
        sources.push(osc, vib);
      });
      this.choir = { out, sources };
    } else if (!active && this.choir) {
      this._fadeOut(this.choir, 0.9);
      this.choir = null;
    }
  }

  // A soft chime when a building finishes rebuilding.
  chime() {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.frequency.value = 784 + Math.random() * 200;
    const g = this._gain(0);
    g.gain.setValueAtTime(0.06, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    osc.connect(g).connect(this.bus);
    osc.start(t);
    osc.stop(t + 1.3);
  }

  // ---------- Rounds ----------

  // A slow, ceremonial swell: triumphant (major) or mournful (minor).
  victory(triumphant) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const chord = triumphant ? [130.8, 196, 261.6, 329.6, 392] : [130.8, 196, 233.1, 311.1, 392];
    const filter = this._filter('lowpass', 300);
    filter.frequency.setValueAtTime(300, t);
    filter.frequency.linearRampToValueAtTime(1800, t + 2.5);
    filter.connect(this.bus);
    chord.forEach((freq, i) => {
      [-3, 3].forEach((cents) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        osc.detune.value = cents;
        const g = this._gain(0);
        g.gain.setValueAtTime(0, t + i * 0.18);
        g.gain.linearRampToValueAtTime(0.045, t + i * 0.18 + 1.2);
        g.gain.setValueAtTime(0.045, t + 3.5);
        g.gain.linearRampToValueAtTime(0, t + 5.5);
        osc.connect(g).connect(filter);
        osc.start(t + i * 0.18);
        osc.stop(t + 5.6);
      });
    });
  }

  // The whole world crumbling: a long, deep, grinding rumble.
  crumble(seconds) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const noise = this._noise();
    const filter = this._filter('lowpass', 140);
    filter.frequency.setValueAtTime(140, t);
    filter.frequency.linearRampToValueAtTime(500, t + seconds * 0.6);
    filter.frequency.linearRampToValueAtTime(90, t + seconds + 1.5);
    const g = this._gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.8, t + 0.8);
    g.gain.setValueAtTime(0.8, t + seconds);
    g.gain.linearRampToValueAtTime(0, t + seconds + 2);
    noise.connect(filter).connect(g).connect(this.bus);
    noise.start(t);
    noise.stop(t + seconds + 2.1);
  }

  // Stops every looping sound (used when a round ends).
  stopAll() {
    for (const id of [...this.charges.keys()]) this.stopCharge(id);
    this.setShield(false);
    this.setNurture(false);
    this.setWarning(0);
  }
}
