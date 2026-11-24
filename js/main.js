// =============================================================
// main.js — starts the game and runs the animation loop.
//
// Each frame:
//   1. read input             → hand data + intent
//   2. powers.js              → power EVENTS
//   3. rules.applyEvent/tick  → change the game state, return RESULTS
//   4. the AI god does the same (its own hand + events)
//   5. rules.tick + round.update → time passes, rounds end and restart
//   6. effects, audio, UI, world react to the results
//   7. everything is drawn by READING the game state
// =============================================================

import * as THREE from 'three';
import { CONFIG } from './config.js';
import { TitanScene } from './scene.js';
import { World } from './world.js';
import { TitanHandRenderer } from './titanHand.js';
import { InputManager } from './input/inputManager.js';
import { UI } from './ui.js';
import { createSinglePlayerState, getLocalPlayer } from './gameState.js';
import { applyEvent, tick, shieldCooldownLeft, stormCooldownLeft, costFactor } from './rules.js';
import { Powers } from './powers.js';
import { Effects } from './effects.js';
import { SoundEngine } from './audio.js';
import { AIGod } from './aiGod.js';
import { RoundManager } from './round.js';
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

  // The AI god only exists when there is exactly one human player.
  const humans = gameState.players.filter((p) => !p.isAI);
  const aiPlayer = gameState.players.find((p) => p.isAI);
  const ai = humans.length === 1 && aiPlayer ? new AIGod(aiPlayer.id) : null;
  if (ai) ai.reset(gameState);

  const rounds = new RoundManager(gameState);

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
    powers.reset();
    if (ai) ai.reset(gameState);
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
      // 3. Rules decide what actually happens.
      for (const event of events) react(applyEvent(gameState, event));
      for (const hint of hints) ui.showMessage(hint, 2.5);
    }
    // 4. The AI god thinks, moves its hand and uses its powers.
    if (ai && started) {
      const { hand, events } = ai.update(dt, time, gameState);
      handList.push(hand);
      for (const event of events) react(applyEvent(gameState, event));
    }

    // 5. Time passes: belief flows, shields drain, buildings rebuild,
    //    and the round clock runs.
    if (started) {
      react(tick(gameState, dt));
      react(rounds.update(gameState, dt));
    }

    // 7. Draw.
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
    ui.updatePerf(titan.perf.fps, titan.pixelRatio);
    titan.update(dt, time);
    titan.render();
  });
}

init();
