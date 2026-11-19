// =============================================================
// audio.js — every sound is synthesized live with the Web Audio
// API. There are no audio files.
//
// Browsers only allow sound after a click, so `start()` is called
// from the start-screen button. If audio is unavailable, every
// function quietly does nothing.
// =============================================================

import { CONFIG } from './config.js';

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.charge = null;  // running charge rumble
    this.shield = null;  // running shield hum
    this.choir = null;   // running nurture choir
  }

  // Must be called from a click.
  start() {
    if (this.ctx) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      // master → (duck for silences) → speakers
      this.duck = this.ctx.createGain();
      this.master = this.ctx.createGain();
      this.master.gain.value = CONFIG.audio.masterVolume;
      this.master.connect(this.duck);
      this.duck.connect(this.ctx.destination);
      this.noiseBuffer = this._makeNoise();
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

  // Two seconds of "brown" noise (deep rumbly noise).
  _makeNoise() {
    const length = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.5;
    }
    return buffer;
  }

  _noise(loop = true) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = loop;
    return src;
  }

  _gain(value = 0) {
    const g = this.ctx.createGain();
    g.gain.value = value;
    return g;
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

  // Low wind over the battlefield, always present.
  _startAmbience() {
    const src = this._noise();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    const g = this._gain(0.09);
    src.connect(filter).connect(g).connect(this.master);
    src.start();
    // Slow gusts.
    const lfo = this.ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = this._gain(120);
    lfo.connect(lfoGain).connect(filter.frequency);
    lfo.start();
  }

  // ---------- Strike ----------

  startCharge(seconds) {
    if (!this.ready || this.charge) return;
    const t = this.ctx.currentTime;
    const out = this._gain(0);
    out.connect(this.master);
    out.gain.setValueAtTime(0, t);
    out.gain.linearRampToValueAtTime(0.55, t + seconds);

    // Rising rumble.
    const noise = this._noise();
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(90, t);
    filter.frequency.exponentialRampToValueAtTime(700, t + seconds);
    noise.connect(filter).connect(out);
    // A low tone that climbs.
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(38, t);
    osc.frequency.exponentialRampToValueAtTime(85, t + seconds);
    const oscFilter = this.ctx.createBiquadFilter();
    oscFilter.type = 'lowpass';
    oscFilter.frequency.value = 240;
    const oscGain = this._gain(0.35);
    osc.connect(oscFilter).connect(oscGain).connect(out);

    noise.start();
    osc.start();
    this.charge = { out, sources: [noise, osc] };
  }

  stopCharge() {
    if (!this.ready) return;
    this._fadeOut(this.charge, 0.08);
    this.charge = null;
  }

  // The column slams down: a crack, a deep boom, then near-silence.
  impact(blocked = false) {
    if (!this.ready) return;
    this.stopCharge();
    const t = this.ctx.currentTime;

    // Crack of noise.
    const noise = this._noise(false);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(blocked ? 4000 : 2500, t);
    filter.frequency.exponentialRampToValueAtTime(80, t + 2.2);
    const ng = this._gain(0);
    ng.gain.setValueAtTime(1.1, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 2.4);
    noise.connect(filter).connect(ng).connect(this.master);
    noise.start(t);
    noise.stop(t + 2.5);

    // Deep boom.
    const boom = this.ctx.createOscillator();
    boom.type = 'sine';
    boom.frequency.setValueAtTime(90, t);
    boom.frequency.exponentialRampToValueAtTime(28, t + 1.4);
    const bg = this._gain(0);
    bg.gain.setValueAtTime(1.2, t);
    bg.gain.exponentialRampToValueAtTime(0.001, t + 1.8);
    boom.connect(bg).connect(this.master);
    boom.start(t);
    boom.stop(t + 1.9);

    if (blocked) this._bell(t, 0.5);
  }

  // A metallic ring (shield taking a hit).
  _bell(t, volume) {
    [1, 2.76, 5.4, 8.93].forEach((ratio, i) => {
      const osc = this.ctx.createOscillator();
      osc.frequency.value = 220 * ratio;
      const g = this._gain(0);
      g.gain.setValueAtTime(volume / (i + 1), t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5 / (i * 0.6 + 1));
      osc.connect(g).connect(this.master);
      osc.start(t);
      osc.stop(t + 2.6);
    });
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
  fizzle() {
    if (!this.ready) return;
    this.stopCharge();
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, t);
    osc.frequency.exponentialRampToValueAtTime(45, t + 0.7);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 900;
    const g = this._gain(0);
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.8);
    osc.connect(filter).connect(g).connect(this.master);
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
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 400;
      const g = this._gain(0);
      g.gain.setValueAtTime(0.0001, t + offset);
      g.gain.linearRampToValueAtTime(0.18, t + offset + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + offset + 0.25);
      osc.connect(filter).connect(g).connect(this.master);
      osc.start(t + offset);
      osc.stop(t + offset + 0.3);
    });
  }

  // ---------- Shield ----------

  setShield(active) {
    if (!this.ready) return;
    if (active && !this.shield) {
      const t = this.ctx.currentTime;
      const out = this._gain(0);
      out.gain.setValueAtTime(0, t);
      out.gain.linearRampToValueAtTime(0.12, t + 0.4);
      out.connect(this.master);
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
      const f1 = this.ctx.createBiquadFilter();
      f1.type = 'bandpass'; f1.frequency.value = 750; f1.Q.value = 6;
      const f2 = this.ctx.createBiquadFilter();
      f2.type = 'bandpass'; f2.frequency.value = 1150; f2.Q.value = 8;
      const mix = this._gain(1);
      mix.connect(f1).connect(out);
      mix.connect(f2).connect(out);
      out.connect(this.master);
      // A warm open chord, each voice slightly detuned with its own vibrato.
      const sources = [];
      [196, 246.9, 293.7, 392, 196.6].forEach((freq, i) => {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = freq;
        const vib = this.ctx.createOscillator();
        vib.frequency.value = 4.5 + i * 0.4;
        const vibAmount = this._gain(freq * 0.006);
        vib.connect(vibAmount).connect(osc.frequency);
        const g = this._gain(0.25);
        osc.connect(g).connect(mix);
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

  // ---------- Rounds ----------

  // A slow, ceremonial swell: triumphant (major) or mournful (minor).
  victory(triumphant) {
    if (!this.ready) return;
    const t = this.ctx.currentTime;
    const chord = triumphant ? [130.8, 196, 261.6, 329.6, 392] : [130.8, 196, 233.1, 311.1, 392];
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(300, t);
    filter.frequency.linearRampToValueAtTime(1800, t + 2.5);
    filter.connect(this.master);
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
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(140, t);
    filter.frequency.linearRampToValueAtTime(500, t + seconds * 0.6);
    filter.frequency.linearRampToValueAtTime(90, t + seconds + 1.5);
    const g = this._gain(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.8, t + 0.8);
    g.gain.setValueAtTime(0.8, t + seconds);
    g.gain.linearRampToValueAtTime(0, t + seconds + 2);
    noise.connect(filter).connect(g).connect(this.master);
    noise.start(t);
    noise.stop(t + seconds + 2.1);
  }

  // Stops every looping sound (used when a round ends).
  stopAll() {
    this.stopCharge();
    this.setShield(false);
    this.setNurture(false);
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
    osc.connect(g).connect(this.master);
    osc.start(t);
    osc.stop(t + 1.3);
  }
}
