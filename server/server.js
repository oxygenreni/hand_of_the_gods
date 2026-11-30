// =============================================================
// server.js — the multiplayer server (PREPARATION for Phase 2).
//
// What it does now:
//   • answers http://…/health with "ok" (Render checks this to know
//     the server is alive)
//   • accepts WebSocket connections (the browser's live line to the
//     server) and tells everyone how many gods are present
//   • checks on startup that the shared game rules load (../shared)
//
// What Phase 2 will add (spec §14), using the SAME shared code the
// browser runs: an authoritative Simulation (shared/simulation.js),
// matchmaking (matchmaking.js), and syncing hands and events.
//
// Only numbers are ever sent: never video or images.
//
// Run it on your own computer (inside the server folder):
//   npm install      (once)
//   npm start        → ws://localhost:8080
// Render runs it with the PORT it chooses.
// =============================================================

import http from 'node:http';
import { WebSocketServer } from 'ws';
import { Simulation } from '../shared/simulation.js'; // proves the shared rules load
import { createSinglePlayerState } from '../shared/gameState.js';

const PORT = Number(process.env.PORT) || 8080;
const MAX_MESSAGE_BYTES = 16 * 1024;   // hand data is tiny; anything bigger is refused
const HEARTBEAT_SECONDS = 30;          // drop connections that stop answering

// A quick check that the game logic works here before accepting anyone.
new Simulation(createSinglePlayerState(1)).step(1 / 30, 0);

// ---------- Plain web requests ----------
const httpServer = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Hand of the Titan server. ${wss.clients.size} god(s) present.\n`);
});

// ---------- Live connections (WebSocket) ----------
const wss = new WebSocketServer({ server: httpServer, maxPayload: MAX_MESSAGE_BYTES });

function send(socket, message) {
  if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
}

function broadcast(message) {
  for (const socket of wss.clients) send(socket, message);
}

// Everyone hears how many gods are here ("N gods present", spec §14).
function announcePresence() {
  broadcast({ type: 'presence', gods: wss.clients.size });
}

wss.on('connection', (socket) => {
  socket.alive = true;
  socket.on('pong', () => { socket.alive = true; });

  send(socket, { type: 'welcome', version: 1, gods: wss.clients.size });
  announcePresence();

  socket.on('message', (data) => {
    // Messages are JSON. Anything that isn't is ignored (never trusted).
    let message;
    try { message = JSON.parse(data.toString()); } catch { return; }
    if (!message || typeof message.type !== 'string') return;

    // For now the only thing a browser can say is "ping" (to measure lag).
    if (message.type === 'ping') send(socket, { type: 'pong', t: message.t });
  });

  socket.on('close', announcePresence);
  socket.on('error', (err) => console.warn('Connection error:', err.message));
});

// Heartbeat: a browser that vanished without saying goodbye (closed
// laptop, lost wifi) is noticed and removed.
const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    if (!socket.alive) { socket.terminate(); continue; }
    socket.alive = false;
    socket.ping();
  }
}, HEARTBEAT_SECONDS * 1000);
wss.on('close', () => clearInterval(heartbeat));

httpServer.listen(PORT, () => {
  console.log(`Hand of the Titan server listening on port ${PORT}`);
});
