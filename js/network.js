// =============================================================
// network.js — the connection to the online server (a WebSocket).
//
//   connect()            — start connecting (and keep retrying quietly)
//   send(message)        — send a message (ignored while offline)
//   on(type, callback)   — run `callback(message)` for each message of a type
//                          (also "open" and "close" for the connection itself)
//
// If the server can't be reached (or is asleep: Render's free tier
// sleeps), it waits a little and tries again, forever, with growing
// pauses (CONFIG.network.reconnectSeconds).
// =============================================================

import { CONFIG } from '../shared/config.js';

// On your own computer (Live Server) use the local server, otherwise the
// online one from config.js.
export function serverUrl() {
  const host = location.hostname;
  const local = host === 'localhost' || host === '127.0.0.1' || host === '' || host === '[::1]';
  return local ? CONFIG.network.localServerUrl : CONFIG.network.serverUrl;
}

export class Network {
  constructor(url = serverUrl()) {
    this.url = url;
    this.socket = null;
    this.connected = false;
    this.tries = 0;
    this.handlers = new Map(); // type → list of callbacks
  }

  on(type, callback) {
    if (!this.handlers.has(type)) this.handlers.set(type, []);
    this.handlers.get(type).push(callback);
  }

  _emit(type, message) {
    for (const callback of this.handlers.get(type) || []) {
      try {
        callback(message);
      } catch (error) {
        console.error(`Error handling "${type}" from the server:`, error);
      }
    }
  }

  connect() {
    let socket;
    try {
      socket = new WebSocket(this.url);
    } catch (error) {
      console.warn('Could not open the connection:', error);
      this._retry();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.connected = true;
      this.tries = 0;
      this._emit('open', {});
    };
    socket.onmessage = (e) => {
      let message;
      try {
        message = JSON.parse(e.data);
      } catch {
        return;
      }
      if (message && typeof message.t === 'string') this._emit(message.t, message);
    };
    // An error is always followed by "close", which does the retrying.
    socket.onerror = () => {};
    socket.onclose = () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.socket = null;
      this._emit('close', { wasConnected });
      this._retry();
    };
  }

  _retry() {
    const waits = CONFIG.network.reconnectSeconds;
    const wait = waits[Math.min(this.tries, waits.length - 1)];
    this.tries++;
    setTimeout(() => this.connect(), wait * 1000);
  }

  send(message) {
    if (!this.connected || !this.socket) return;
    this.socket.send(JSON.stringify(message));
  }
}
