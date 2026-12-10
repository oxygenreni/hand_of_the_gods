// =============================================================
// main.js — starts the game and runs the animation loop.
//
// There are two ways to play:
//   ALONE (offline) — this browser runs the Simulation itself (rules,
//     the AI god, rounds).
//   IN A ROOM (online) — the server runs the Simulation for up to 4 gods.
//     This browser sends what your hand DOES (power events + the hand's
//     position) and draws the state the server sends back (online.js).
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
// Everything in /shared is pure game logic (no drawing). Online, the
// server runs that same code, and the events go over the network instead
// of into the local simulation.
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
import { Network } from './network.js';
import { OnlineGame } from './online.js';
import { Lobby } from './lobby.js';

// The first hint after entering, for each input mode.
const INTRO_MESSAGES = {
  mouse: 'Most worshippers wins. Hold left click over a rival city to strike; right click to shield. H for help.',
  webcam: 'Most worshippers wins. Point at a rival city to charge, open your hand when the orb is full. H for help.',
};
const WATCH_MESSAGE = 'You wait at the edge of the abyss. Your city rises with the next round.';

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
  // These change when you switch between playing alone and a room.
  let gameState = createSinglePlayerState();
  let localId = getLocalPlayer(gameState).id;
  let online = null;   // the OnlineGame while you're in a room's battle
  // The match itself when playing alone: rules, the AI god and the rounds
  // (shared/simulation.js). Online the server runs it, so this is null.
  let sim = new Simulation(gameState);

  const world = new World(titan.scene, gameState);
  titan.setCameraFacing(world.getCityAngle(localId));

  const audio = new SoundEngine();
  const effects = new Effects(titan, world, audio, localId);
  effects.reset(gameState);
  const hands = new TitanHandRenderer(titan.scene, world);
  const rocks = new RockRenderer(titan.scene, world);
  let powers = new Powers(localId);
  const input = new InputManager({
    canvas: titan.canvas,
    camera: titan.camera,
    playerId: localId,
    world,
    ui,
  });
  ui.buildBeliefBars(gameState.players, localId);

  // ---------- Quality (L key) ----------
  // The player's choice is remembered by the browser (localStorage).
  const QUALITY_KEY = 'handOfTheTitan.quality';
  function readSavedQuality() {
    try { return localStorage.getItem(QUALITY_KEY); } catch { return null; } // storage can be blocked
  }
  function applyQuality(level) {
    titan.setQuality(level);
    effects.setQuality(level);
    world.setQuality(level);
    input.setLowQuality(level === 'low');
    effects.prewarm(); // shadows on/off rebuild shaders: do it now, not mid-strike
  }
  const savedQuality = readSavedQuality();
  if (savedQuality) titan.autoLowAllowed = false; // the player already chose
  applyQuality(savedQuality === 'low' || savedQuality === 'high' ? savedQuality : CONFIG.quality.start);
  titan.onAutoLow = () => {
    effects.setQuality('low');
    world.setQuality('low');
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

  let started = false; // is a battle being played (alone or online)?
  let roomSize = 0;    // how many gods are in your room (for "N gods present")

  // ---------- Switching between "alone" and "online" ----------

  // Plays alone against the AI god, in a fresh world.
  function playAlone() {
    online = null;
    useState(createSinglePlayerState(), null);
    sim = new Simulation(gameState);
  }

  // Switches every part of the game to a new game state.
  // `myId` = your id online (null = alone: the local player).
  function useState(state, myId) {
    gameState = state;
    localId = myId ?? getLocalPlayer(state).id;
    input.setPlayerId(localId);
    powers = new Powers(localId);
    sim = null;
    startNewWorld();
  }

  // Do you have a city right now? (Online watchers don't, until the next round.)
  function amPlaying() {
    return !online || online.isPlaying;
  }

  // ---------- The online world ----------
  const network = new Network();
  let myNetId = null;

  const lobby = new Lobby({
    onSolo() {
      if (network.connected) network.send({ t: 'leave' });
      playAlone();
      lobby.hide();
      started = true;
      ui.showMessage(INTRO_MESSAGES[input.mode], 5);
    },
    onCreate(pin) {
      network.send({ t: 'create', name: lobby.name, pin });
    },
    onJoin(roomId, pin) {
      network.send({ t: 'join', roomId, pin, name: lobby.name });
    },
    onStart() {
      network.send({ t: 'start' });
    },
    onLeave() {
      network.send({ t: 'leave' });
      if (online) leaveOnlineGame();
      lobby.showHome();
    },
    onClose() {
      lobby.hide();
    },
  });

  // You left your room's battle: back to the lobby (a quiet world behind it).
  function leaveOnlineGame() {
    playAlone();
    started = false;
    roomSize = 0;
    lobby.show();
  }

  network.on('hello', (msg) => {
    myNetId = msg.you;
    lobby.setOnline(true);
    lobby.showRooms(msg.rooms);
    if (lobby.name) network.send({ t: 'name', name: lobby.name });
  });
  network.on('close', ({ wasConnected }) => {
    lobby.setOnline(false);
    roomSize = 0;
    if (online) {
      // The connection dropped mid-battle: fight on alone.
      playAlone();
      started = true;
      lobby.hide();
      ui.showMessage('The online world fell silent. You fight on against the Hollow God.', 5);
    } else if (wasConnected) {
      lobby.showHome();
    }
  });
  network.on('rooms', (msg) => lobby.showRooms(msg.list));
  network.on('room', (msg) => {
    roomSize = msg.room.members.length;
    lobby.showRoom(msg.room, myNetId);
  });
  network.on('left', () => lobby.showHome());
  network.on('error', (msg) => {
    lobby.showError(msg.text);
    if (!lobby.visible) ui.showMessage(msg.text, 4);
    if (msg.closed && online) leaveOnlineGame();
  });
  network.on('notice', (msg) => ui.showMessage(msg.text, msg.seconds || 4));

  // The battle in your room begins (or you joined one already running).
  network.on('game', (msg) => {
    online = new OnlineGame(msg);
    useState(online.state, online.myId);
    lobby.hide();
    started = true;
    ui.showMessage(online.isPlaying ? INTRO_MESSAGES[input.mode] : WATCH_MESSAGE, 5);
  });
  network.on('frame', (msg) => {
    if (!online) return;
    // A new round brings a new world: switch to it before reacting
    // (its "newRound" result then rebuilds the cities).
    if (online.applyFrame(msg)) gameState = online.state;
    react(msg.r || []);
  });
  network.on('hands', (msg) => online?.setHands(msg.list));

  // ---------- Start screen ----------
  ui.onChooseMode(async (mode) => {
    audio.start(); // sound may only start after a click
    await input.start(mode);
    ui.hideStartScreen();
    // Next: the lobby (play alone, or create / join a room).
    // If the webcam failed, let its message be read first.
    setTimeout(() => lobby.show(), input.fellBack ? 3000 : 0);
  });
  network.connect();

  // ---------- Global keys ----------
  window.addEventListener('keydown', (e) => {
    if (e.repeat) return;
    // Typing your name or a PIN in the lobby is not a key command.
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    if (!started) return;
    // Esc: open / close the lobby (rooms) during a battle.
    if (e.code === 'Escape') {
      if (lobby.visible) lobby.hide();
      else lobby.show({ canClose: true });
    }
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
    effects.handleResults(results, gameState, localId);
    world.handleResults(results);
    for (const r of results) {
      if (r.type === 'powerFailed') {
        ui.flashBar(r.playerId);
        if (r.playerId === localId) ui.showMessage(FAIL_MESSAGES[r.reason] || 'The power fails.', 2.5);
      }
      if (r.type === 'strike') announceStrike(r);
      if (r.type === 'finalPhase') ui.showMessage('The last rites: the sky burns, and every miracle costs half.', 4);
      if (r.type === 'stormCharging' && r.targetId === localId) ui.showMessage('A Comet Storm gathers over your city!', 2.5);
      if (r.type === 'rockIgnited' && r.playerId === localId) ui.showMessage('The rock catches fire. Throw it!', 2);
      if (r.type === 'roundEnd') ui.showVictory(r, localId);
      if (r.type === 'newRound') startNewWorld();
      if (r.type === 'roundStart') ui.showMessage(`Round ${r.number}. A new age begins.`, 3);
      if (r.type === 'notice') ui.showMessage(r.text, 4);
      if (r.type === 'cityCrumbled') {
        const player = gameState.players.find((p) => p.id === r.playerId);
        const text = player?.isAI
          ? 'The Hollow God\'s city crumbles to ash.'
          : `${player ? player.name : 'A god'} has left. Their city crumbles to ash.`;
        ui.showMessage(text, 4);
      }
    }
  }

  // Messages for the moments that matter: perfect blocks and thrown-back strikes.
  function announceStrike(r) {
    const me = localId;
    if (r.perfect && r.targetId === me) ui.showMessage('Perfect block! Your shield hurls the strike back.', 3);
    else if (r.perfect && r.playerId === me) ui.showMessage('Perfectly blocked. Your strike is hurled back at you!', 3);
    else if (r.blocked && !r.reflected && r.targetId === me) ui.showMessage('Blocked. Raise it just before the hit for a perfect block.', 3);
  }

  // The old world has crumbled (or a new one arrived): build the new layout.
  function startNewWorld() {
    world.build(gameState);
    effects.localId = localId;
    effects.reset(gameState);
    hands.reset(); // hand colors follow the city slots, which can change
    titan.setCameraFacing(world.getCityAngle(localId));
    ui.buildBeliefBars(gameState.players, localId);
    ui.hideVictory();
    powers.reset(); // (the simulation has already reset the AI god)
  }

  // "N gods present" online, otherwise whether the online world answers.
  function updateNetStatus() {
    if (!started) return ui.setNetStatus('');
    if (online) return ui.setNetStatus(`${roomSize} ${roomSize === 1 ? 'god' : 'gods'} present`);
    ui.setNetStatus(network.connected ? 'other gods answer · Esc for the lobby' : 'no other gods answer…');
  }

  // ---------- Animation loop ----------
  const clock = new THREE.Clock();
  titan.renderer.setAnimationLoop(() => {
    // Cap the time step so a hiccup (or a background tab) can't cause a jump.
    const dt = Math.min(clock.getDelta(), 0.05);
    const time = clock.elapsedTime;

    // 1–2. Input → hand data → power events.
    const handList = [];
    input.setHoldingRock(!!gameState.powers[localId]?.holding);
    const localHand = input.update(dt, time);
    // Webcam players get their own strike radius / charge time (rules.powerSettings).
    const me = gameState.players.find((p) => p.id === localId);
    if (me) me.inputMode = input.mode;
    if (localHand && amPlaying()) {
      localHand.playerId = localId;
      handList.push(localHand);
      if (started) {
        const { events, hints } = powers.update(localHand, input.getIntent(), gameState);
        // 3. The rules decide what actually happens: online the server's,
        //    alone the local simulation's.
        for (const event of events) {
          if (online) network.send({ t: 'event', e: event });
          else if (sim) react(sim.submit(event));
        }
        for (const hint of hints) ui.showMessage(hint, 2.5);
        if (online) online.sendHand(network, localHand, input.mode, dt);
      }
    }

    if (online) {
      // Time runs smoothly between the server's updates; other gods' hands glide.
      online.advance(dt);
      handList.push(...online.remoteHands(dt));
    } else if (started && sim) {
      // 4. The AI god acts, belief flows, shields drain, buildings rebuild,
      //    and the round clock runs.
      const step = sim.step(dt, time);
      handList.push(...step.hands);
      react(step.results);
    }

    // 6. Draw.
    world.update(dt, time, handList);
    hands.update(handList, gameState.players, dt, time, gameState);
    rocks.update(gameState, handList, localId, gameState.players, dt, time, powers.handVelocity());
    effects.update(dt, time, gameState, handList);
    ui.updateBeliefBars(gameState.players, CONFIG.belief.barScale, gameState);
    if (started) {
      ui.updateMiracles(gameState, localId, {
        shieldWait: shieldCooldownLeft(gameState, localId),
        stormWait: stormCooldownLeft(gameState, localId),
        factor: costFactor(gameState),
      });
    }
    ui.updateTimer(gameState.round, gameState.phase);
    updateNetStatus();
    ui.updatePerf(titan.perf.fps, titan.pixelRatio, titan.quality);
    titan.update(dt, time);
    titan.render();
  });
}

init();
