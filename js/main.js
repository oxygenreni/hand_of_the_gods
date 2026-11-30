// =============================================================
// main.js — starts the game and runs the animation loop.
//
// Each frame:
//   1. read input             → hand data + intent
//   2. powers.js              → power EVENTS
//   3. the simulation          → applies them with the rules, returns RESULTS
//   4. the simulation steps   → the AI god acts, time passes, rounds
//                               end and restart (shared/simulation.js)
//   5. effects, audio, UI, world react to the results
//   6. everything is drawn by READING the game state
//
// Everything in /shared is pure game logic (no drawing). In Phase 2 the
// multiplayer server runs that same code, and this file will send the
// events over the network instead of into the local simulation.
// =============================================================

import * as THREE from 'three';
import { CONFIG } from '../shared/config.js';
import { TitanScene } from './scene.js';
import { World } from './world.js';
import { TitanHandRenderer } from './titanHand.js';
import { InputManager } from './input/inputManager.js';
import { UI } from './ui.js';
import { createSinglePlayerState, getLocalPlayer } from '../shared/gameState.js';
import { shieldCooldownLeft, stormCooldownLeft, costFactor } from '../shared/rules.js';
import { Simulation } from '../shared/simulation.js';
import { Powers } from './powers.js';
import { Effects } from './effects.js';
import { SoundEngine } from './audio.js';
import { RockRenderer } from './rocks.js';

// The first hint after entering, for each input mode.
const INTRO_MESSAGES = {
  mouse: 'Most worshippers wins. Hold left click over the rival city to strike; right click to shield. H for help.',
  webcam: 'Most worshippers wins. Point at the rival city to charge, open your hand when the orb is full. H for help.',
};

// Friendly messages for powers that fail.
const FAIL_MESSAGES = {
  noBelief: 'Your worshippers have no more belief to give.',
  ownCity: 'You cannot strike your own city.',
  cooldown: 'Your shield is still gathering strength.',
  stormCooldown: 'The heavens are not ready for another storm.',
};

function init() {
  const ui = new UI();

  // ---------- 3D scene ----------
  let titan;
  try {
    titan = new TitanScene(document.getElementById('app'));
  } catch (error) {
    ui.showFatal('Your browser could not start WebGL, which this game needs. Try an up-to-date Chrome, Edge or Firefox.');
    console.warn(error);
    return;
  }

  // ---------- Game state + world ----------
  const gameState = createSinglePlayerState();
  const localPlayer = getLocalPlayer(gameState);
  const world = new World(titan.scene, gameState);
  titan.setCameraFacing(world.getCityAngle(localPlayer.id));

  const audio = new SoundEngine();
  const effects = new Effects(titan, world, audio, localPlayer.id);
  effects.reset(gameState);
  const hands = new TitanHandRenderer(titan.scene, world);
  const rocks = new RockRenderer(titan.scene, world);
  const powers = new Powers(localPlayer.id);
  const input = new InputManager({
    canvas: titan.canvas,
    camera: titan.camera,
    playerId: localPlayer.id,
    world,
    ui,
  });
  ui.buildBeliefBars(gameState.players, localPlayer.id);

  // The match itself: rules, the AI god and the rounds (shared/simulation.js).
  const sim = new Simulation(gameState);

  // ---------- Quality (L key) ----------
  // The player's choice is remembered by the browser (localStorage).
  const QUALITY_KEY = 'handOfTheTitan.quality';
  function readSavedQuality() {
    try { return localStorage.getItem(QUALITY_KEY); } catch { return null; } // storage can be blocked
  }
  function applyQuality(level) {
    titan.setQuality(level);
    effects.setQuality(level);
    input.setLowQuality(level === 'low');
    effects.prewarm(); // shadows on/off rebuild shaders: do it now, not mid-strike
  }
  const savedQuality = readSavedQuality();
  if (savedQuality) titan.autoLowAllowed = false; // the player already chose
  applyQuality(savedQuality === 'low' || savedQuality === 'high' ? savedQuality : CONFIG.quality.start);
  titan.onAutoLow = () => {
    effects.setQuality('low');
    input.setLowQuality(true);
    ui.showMessage('The world was straining, so it now runs on low quality. Press L to change it.', 4);
  };
  function toggleQuality() {
    const next = titan.quality === 'low' ? 'high' : 'low';
    applyQuality(next);
    titan.autoLowAllowed = false; // never overrule the player's choice
    try { localStorage.setItem(QUALITY_KEY, next); } catch { /* not remembered: fine */ }
    ui.showMessage(next === 'low'
      ? 'Low quality: no glow or shadows, fewer particles. Press L for high.'
      : 'High quality. Press L for low (for slower computers).', 3);
  }

  // No browser right-click menu on the game canvas.
  titan.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  // ---------- Start screen ----------
  let started = false;
  ui.onChooseMode(async (mode) => {
    audio.start(); // sound may only start after a click
    await input.start(mode);
    localPlayer.inputMode = input.mode;
    ui.hideStartScreen();
    started = true;
    // If the webcam failed, let its message be read first.
    const delay = input.fellBack ? 5500 : 600;
    setTimeout(() => ui.showMessage(INTRO_MESSAGES[input.mode], 5), delay);
  });

  // ---------- Global keys ----------
  window.addEventListener('keydown', (e) => {
    if (!started || e.repeat) return;
    if (e.code === 'KeyH') ui.toggleHelp();
    if (e.code === 'KeyP') ui.togglePerf();
    if (e.code === 'KeyL') toggleQuality();
    // Gesture recorder (webcam): G = live numbers, 1–6 = record a gesture.
    if (e.code === 'KeyG') input.toggleGestureNumbers();
    const digit = e.code.startsWith('Digit') ? e.code.slice(5) : null;
    if (digit && CONFIG.webcam.recordLabels[digit]) input.recordGesture(CONFIG.webcam.recordLabels[digit]);
    if (e.code === 'KeyC') input.togglePreview();
    if (e.code === 'KeyM' && !input.switching) {
      input.toggleMode().then(() => {
        if (!input.fellBack) ui.showMessage(INTRO_MESSAGES[input.mode], 4);
      });
    }
  });

  // Applies one batch of rule results to everything that reacts to them.
  function react(results) {
    if (!results.length) return;
    effects.handleResults(results, gameState, localPlayer.id);
    world.handleResults(results);
    for (const r of results) {
      if (r.type === 'powerFailed') {
        ui.flashBar(r.playerId);
        if (r.playerId === localPlayer.id) ui.showMessage(FAIL_MESSAGES[r.reason] || 'The power fails.', 2.5);
      }
      if (r.type === 'strike') announceStrike(r);
      if (r.type === 'finalPhase') ui.showMessage('The last rites: the sky burns, and every miracle costs half.', 4);
      if (r.type === 'stormCharging' && r.targetId === localPlayer.id) ui.showMessage('A Comet Storm gathers over your city!', 2.5);
      if (r.type === 'rockIgnited' && r.playerId === localPlayer.id) ui.showMessage('The rock catches fire. Throw it!', 2);
      if (r.type === 'roundEnd') ui.showVictory(r, localPlayer.id);
      if (r.type === 'newRound') startNewWorld();
      if (r.type === 'roundStart') ui.showMessage(`Round ${r.number}. A new age begins.`, 3);
    }
  }

  // Messages for the moments that matter: perfect blocks and thrown-back strikes.
  function announceStrike(r) {
    const me = localPlayer.id;
    if (r.perfect && r.targetId === me) ui.showMessage('Perfect block! Your shield hurls the strike back.', 3);
    else if (r.perfect && r.playerId === me) ui.showMessage('Perfectly blocked. Your strike is hurled back at you!', 3);
    else if (r.blocked && !r.reflected && r.targetId === me) ui.showMessage('Blocked. Raise it just before the hit for a perfect block.', 3);
  }

  // The old world has crumbled: build the new layout (it grows from rubble).
  function startNewWorld() {
    world.build(gameState);
    effects.reset(gameState);
    titan.setCameraFacing(world.getCityAngle(localPlayer.id));
    ui.buildBeliefBars(gameState.players, localPlayer.id);
    ui.hideVictory();
    powers.reset(); // (the simulation has already reset the AI god)
  }

  // ---------- Animation loop ----------
  const clock = new THREE.Clock();
  titan.renderer.setAnimationLoop(() => {
    // Cap the time step so a hiccup (or a background tab) can't cause a jump.
    const dt = Math.min(clock.getDelta(), 0.05);
    const time = clock.elapsedTime;

    // 1–2. Input → hand data → power events.
    const handList = [];
    input.setHoldingRock(!!gameState.powers[localPlayer.id]?.holding);
    const localHand = input.update(dt, time);
    // Webcam players get their own strike radius / charge time (rules.powerSettings).
    localPlayer.inputMode = input.mode;
    if (localHand) {
      handList.push(localHand);
      const { events, hints } = powers.update(localHand, input.getIntent(), gameState);
      // 3. The rules decide what actually happens.
      for (const event of events) react(sim.submit(event));
      for (const hint of hints) ui.showMessage(hint, 2.5);
    }

    // 4. The AI god acts, belief flows, shields drain, buildings rebuild,
    //    and the round clock runs.
    if (started) {
      const step = sim.step(dt, time);
      handList.push(...step.hands);
      react(step.results);
    }

    // 6. Draw.
    world.update(dt, time, handList);
    hands.update(handList, gameState.players, dt, time, gameState);
    rocks.update(gameState, handList, localPlayer.id, gameState.players, dt, time, powers.handVelocity());
    effects.update(dt, time, gameState, handList);
    ui.updateBeliefBars(gameState.players, CONFIG.belief.barScale, gameState);
    if (started) {
      ui.updateMiracles(gameState, localPlayer.id, {
        shieldWait: shieldCooldownLeft(gameState, localPlayer.id),
        stormWait: stormCooldownLeft(gameState, localPlayer.id),
        factor: costFactor(gameState),
      });
    }
    ui.updateTimer(gameState.round, gameState.phase);
    ui.updatePerf(titan.perf.fps, titan.pixelRatio, titan.quality);
    titan.update(dt, time);
    titan.render();
  });
}

init();
