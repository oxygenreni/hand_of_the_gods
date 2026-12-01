// =============================================================
// server.js — the online world for Hand of the Titan.
//
// A small Node.js program using the `ws` (WebSocket) library.
// It keeps the LOBBY (the list of rooms) and passes messages between
// the browsers and their rooms. The rooms themselves, and the rules for
// who plays, are in matchmaking.js.
//
// Run it on your own computer:   cd server   →   npm install   →   npm start
// It listens on port 8080 (or the PORT that Render gives it).
// `npm test` (selfTest.js) plays a whole match with the shared rules;
// Render runs it before every deploy (see render.yaml).
//
// Privacy: only numbers travel through here (hand coordinates and power
// events). Video never leaves a player's computer.
// =============================================================

import http from 'node:http';
import { WebSocketServer } from 'ws';
import { CONFIG } from '../shared/config.js';
import { Room } from './matchmaking.js';
import { Simulation } from '../shared/simulation.js';
import { createSinglePlayerState } from '../shared/gameState.js';

const NET = CONFIG.network;
const PORT = Number(process.env.PORT) || 8080;

const rooms = new Map();   // room id → Room
const members = new Set(); // every connected browser
let nextMemberNumber = 1;

// A quick check that the game logic works here before accepting anyone.
new Simulation(createSinglePlayerState(1)).step(1 / 30, 0);

// ---------- A tiny web page, so Render (and you) can see it's awake ----------
const httpServer = http.createServer((req, res) => {
  // Render checks this address to know the server is alive.
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(`Hand of the Titan server is awake. ${members.size} gods connected, ${rooms.size} rooms.\n`);
});

const wss = new WebSocketServer({ server: httpServer, maxPayload: 16 * 1024 });

// ---------- Cleaning up what players type ----------

// A god's name: no control characters, no angle brackets, at most 16 letters.
function cleanName(name, fallback) {
  const text = String(name ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, NET.maxNameLength);
  return text || fallback;
}

// A PIN is exactly 4 letters A–Z (stored in capitals), or nothing.
function cleanPin(pin) {
  if (pin === null || pin === undefined || pin === '') return null;
  const text = String(pin).toUpperCase();
  return new RegExp(`^[A-Z]{${NET.pinLength}}$`).test(text) ? text : undefined; // undefined = invalid
}

// A short, hard-to-guess room code.
function newRoomId() {
  let id;
  do id = Math.random().toString(36).slice(2, 8); while (rooms.has(id));
  return id;
}

// ---------- The lobby ----------

function roomList() {
  return [...rooms.values()].map((room) => room.summary());
}

// Everyone not in a room sees the up-to-date list of rooms.
function sendLobby() {
  const text = JSON.stringify({ t: 'rooms', list: roomList() });
  for (const m of members) if (!m.room) m.sendRaw(text);
}

function leaveRoom(member) {
  const room = member.room;
  if (!room) return;
  room.remove(member.id);
  if (room.isEmpty) rooms.delete(room.id);
}

// ---------- Messages from a browser ----------

function handleMessage(member, msg) {
  switch (msg.t) {
    case 'name':
      member.name = cleanName(msg.name, member.name);
      break;

    case 'list':
      member.send({ t: 'rooms', list: roomList() });
      break;

    case 'create': {
      const pin = cleanPin(msg.pin);
      if (pin === undefined) return member.send({ t: 'error', text: `A PIN is ${NET.pinLength} letters (A–Z).` });
      if (rooms.size >= NET.maxRooms) return member.send({ t: 'error', text: 'The heavens are crowded. Try again soon.' });
      member.name = cleanName(msg.name, member.name);
      leaveRoom(member);
      const room = new Room({ id: newRoomId(), pin });
      rooms.set(room.id, room);
      room.add(member);
      sendLobby();
      break;
    }

    case 'join': {
      const room = rooms.get(String(msg.roomId));
      if (!room) return member.send({ t: 'error', text: 'That room has closed.' });
      if (room === member.room) return;
      if (room.isFull) return member.send({ t: 'error', text: `That room is full (${NET.maxPlayers} gods).` });
      if (!room.pinMatches(msg.pin)) return member.send({ t: 'error', text: 'Wrong PIN.', pinWrong: true, roomId: room.id });
      member.name = cleanName(msg.name, member.name);
      leaveRoom(member);
      room.add(member);
      sendLobby();
      break;
    }

    case 'leave':
      leaveRoom(member);
      member.send({ t: 'left' });
      sendLobby();
      break;

    case 'start':
      if (member.room) {
        member.room.start(member.id);
        sendLobby(); // the room now shows "in battle"
      }
      break;

    case 'event':
      member.room?.handleEvent(member.id, msg.e);
      break;

    case 'hand':
      member.room?.handleHand(member, msg.h, msg.m);
      break;
  }
}

// ---------- Connections ----------

wss.on('connection', (socket) => {
  const number = nextMemberNumber++;
  const member = {
    id: `g${number}`,
    name: `God ${number}`,
    inputMode: 'mouse',
    room: null,
    hand: null,
    budget: 120, // messages allowed; refills every second (see below)
    sendRaw(text) {
      if (socket.readyState === socket.OPEN) socket.send(text);
    },
    send(message) {
      this.sendRaw(JSON.stringify(message));
    },
  };
  members.add(member);
  member.send({ t: 'hello', you: member.id, rooms: roomList(), maxPlayers: NET.maxPlayers });

  // Heartbeat: the browser answers our pings automatically.
  socket.isAlive = true;
  socket.on('pong', () => { socket.isAlive = true; });

  socket.on('message', (data) => {
    // Too many messages (a broken or cheating client) are simply dropped.
    if (member.budget <= 0) return;
    member.budget--;
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    try {
      handleMessage(member, msg);
    } catch (error) {
      console.error('Error handling a message:', error);
    }
  });

  socket.on('close', () => {
    leaveRoom(member);
    members.delete(member);
    sendLobby();
  });
});

// Refill each browser's message budget once a second.
setInterval(() => {
  for (const m of members) m.budget = 120;
}, 1000);

// Every 20 s, close connections that stopped answering (a closed laptop).
setInterval(() => {
  wss.clients.forEach((socket) => {
    if (socket.isAlive === false) return socket.terminate(); // 'close' then cleans up
    socket.isAlive = false;
    socket.ping();
  });
}, 20000);

// ---------- The game clock: every room steps forward ----------

let last = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min((now - last) / 1000, 0.1); // never jump more than 0.1 s
  last = now;
  for (const room of rooms.values()) {
    try {
      room.step(dt);
    } catch (error) {
      console.error(`Room ${room.id} crashed and was closed:`, error);
      room.broadcast({ t: 'error', text: 'The room collapsed. Back to the lobby.', closed: true });
      for (const m of [...room.members]) m.room = null;
      rooms.delete(room.id);
      sendLobby();
    }
  }
}, 1000 / NET.tickRate);

httpServer.listen(PORT, () => {
  console.log(`Hand of the Titan server listening on port ${PORT}`);
});
