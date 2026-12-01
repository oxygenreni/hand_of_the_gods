// =============================================================
// lobby.js — the LOBBY screen (HTML on top of the 3D world).
//
// Two views:
//   home — your name, "play alone", "create a room" (open or locked
//          with a 4-letter PIN), and the list of rooms to join
//   room — the gods in your room; the host can begin the battle
//
// It only shows things and reports clicks (through the callbacks
// given to the constructor). main.js talks to the server.
// =============================================================

import { CONFIG } from '../shared/config.js';

const NAME_KEY = 'titan-god-name'; // your name is remembered in this browser

export class Lobby {
  // callbacks: { onSolo, onCreate(pin), onJoin(roomId, pin), onStart, onLeave, onClose }
  constructor(callbacks) {
    this.cb = callbacks;
    this.el = document.getElementById('lobby');
    this.status = document.getElementById('lobby-status');
    this.error = document.getElementById('lobby-error');
    this.nameInput = document.getElementById('lobby-name');
    this.lockBox = document.getElementById('lobby-lock');
    this.pinInput = document.getElementById('lobby-pin');
    this.createButton = document.getElementById('lobby-create');
    this.roomsBox = document.getElementById('lobby-rooms');
    this.homeView = document.getElementById('lobby-home');
    this.roomView = document.getElementById('lobby-room');
    this.closeButton = document.getElementById('lobby-close');
    this.online = false;
    this.inRoom = false;
    this.openPinFor = null; // the locked room whose PIN box is open

    const pinLength = CONFIG.network.pinLength;
    this.nameInput.maxLength = CONFIG.network.maxNameLength;
    this.pinInput.maxLength = pinLength;
    this.nameInput.value = localStorage.getItem(NAME_KEY) || '';
    this.nameInput.addEventListener('change', () => localStorage.setItem(NAME_KEY, this.name));

    document.getElementById('lobby-solo').addEventListener('click', () => this.cb.onSolo());

    // The PIN box only works when "lock" is ticked; ticking it suggests a PIN.
    this.lockBox.addEventListener('change', () => {
      this.pinInput.disabled = !this.lockBox.checked;
      if (this.lockBox.checked && !this.pinInput.value) this.pinInput.value = randomPin(pinLength);
      if (this.lockBox.checked) this.pinInput.select();
    });
    this.pinInput.addEventListener('input', () => {
      this.pinInput.value = cleanPin(this.pinInput.value, pinLength);
    });
    this.createButton.addEventListener('click', () => {
      let pin = null;
      if (this.lockBox.checked) {
        pin = cleanPin(this.pinInput.value, pinLength);
        if (pin.length !== pinLength) return this.showError(`A PIN is ${pinLength} letters (A–Z).`);
      }
      this.showError('');
      this.cb.onCreate(pin);
    });

    document.getElementById('room-start').addEventListener('click', () => this.cb.onStart());
    document.getElementById('room-leave').addEventListener('click', () => this.cb.onLeave());
    this.closeButton.addEventListener('click', () => this.cb.onClose());
  }

  // The name you typed (or nothing: the server then calls you "God 3").
  get name() {
    return this.nameInput.value.trim().slice(0, CONFIG.network.maxNameLength);
  }

  // `canClose`: a game is running behind the lobby (opened with L).
  show({ canClose = false } = {}) {
    this.el.classList.remove('hidden');
    this.closeButton.classList.toggle('hidden', !canClose);
  }

  hide() {
    this.el.classList.add('hidden');
  }

  get visible() {
    return !this.el.classList.contains('hidden');
  }

  // ---------- Connection ----------

  setOnline(online) {
    this.online = online;
    this.createButton.disabled = !online;
    this.status.textContent = online
      ? 'The online world answers. Create a room, or join one below.'
      : 'No other gods answer… (still calling: the online world may be waking up). You can play alone meanwhile.';
    this.status.classList.toggle('offline', !online);
    if (!online) {
      this.showRooms([]);
      this.showHome();
    }
  }

  showError(text) {
    this.error.textContent = text;
  }

  // ---------- Home view: the room list ----------

  showHome() {
    this.inRoom = false;
    this.homeView.classList.remove('hidden');
    this.roomView.classList.add('hidden');
  }

  showRooms(list) {
    this.rooms = list;
    if (!list.length) {
      const empty = document.createElement('p');
      empty.className = 'lobby-empty';
      empty.textContent = this.online ? 'No rooms yet. Create one and tell your friends.' : '';
      this.roomsBox.replaceChildren(empty);
      return;
    }
    this.roomsBox.replaceChildren(...list.map((room) => this._roomRow(room)));
  }

  _roomRow(room) {
    const row = document.createElement('div');
    row.className = 'lobby-room-row';
    const info = document.createElement('div');
    info.className = 'lobby-room-info';
    const name = document.createElement('span');
    name.className = 'lobby-room-name';
    name.textContent = `${room.locked ? '🔒 ' : ''}${room.name}`;
    const meta = document.createElement('span');
    meta.className = 'lobby-room-meta';
    meta.textContent = `${room.count}/${room.max} gods · ${room.playing ? 'in battle' : 'gathering'}`;
    info.append(name, meta);
    row.append(info);

    const full = room.count >= room.max;
    const join = document.createElement('button');
    join.textContent = full ? 'Full' : room.playing ? 'Watch & join' : 'Join';
    join.disabled = full;
    row.append(join);

    if (room.locked) {
      // A locked room asks for its PIN first.
      const pinBox = document.createElement('div');
      pinBox.className = 'lobby-pin-entry';
      pinBox.classList.toggle('hidden', this.openPinFor !== room.id);
      const input = document.createElement('input');
      input.placeholder = 'PIN';
      input.maxLength = CONFIG.network.pinLength;
      input.addEventListener('input', () => { input.value = cleanPin(input.value, CONFIG.network.pinLength); });
      const go = document.createElement('button');
      go.textContent = 'Enter';
      const send = () => this.cb.onJoin(room.id, input.value);
      go.addEventListener('click', send);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') send(); });
      pinBox.append(input, go);
      row.append(pinBox);
      join.addEventListener('click', () => {
        this.openPinFor = room.id;
        pinBox.classList.remove('hidden');
        input.focus();
      });
    } else {
      join.addEventListener('click', () => this.cb.onJoin(room.id, null));
    }
    return row;
  }

  // ---------- Room view ----------

  // `room` = { id, name, pin, hostId, playing, members: [{id, name}] }
  showRoom(room, myId) {
    this.inRoom = true;
    this.openPinFor = null;
    this.showError('');
    this.homeView.classList.add('hidden');
    this.roomView.classList.remove('hidden');
    document.getElementById('room-name').textContent = room.name;
    document.getElementById('room-pin').textContent = room.pin
      ? `Locked · PIN ${room.pin} (tell it to the gods you invite)`
      : 'Open room: anyone can join.';

    const colors = CONFIG.players.colors;
    const list = document.getElementById('room-members');
    list.replaceChildren(...room.members.map((m, i) => {
      const li = document.createElement('li');
      li.style.setProperty('--player-color', colors[i % colors.length]);
      li.textContent = `${m.name}${m.id === myId ? ' (you)' : ''}${m.id === room.hostId ? ' · host' : ''}`;
      return li;
    }));

    const isHost = room.hostId === myId;
    const start = document.getElementById('room-start');
    start.classList.toggle('hidden', !isHost || room.playing);
    start.textContent = room.members.length > 1 ? 'Begin the battle' : 'Begin alone (against the Hollow God)';
    const max = CONFIG.network.maxPlayers;
    let hint;
    if (room.playing) hint = 'The battle has begun.';
    else if (isHost) hint = `Up to ${max} gods. With two or more, there is no AI god.`;
    else hint = 'Waiting for the host to begin the battle…';
    document.getElementById('room-hint').textContent = hint;
  }
}

// Only letters A–Z, in capitals, at most `length` of them.
function cleanPin(text, length) {
  return String(text).toUpperCase().replace(/[^A-Z]/g, '').slice(0, length);
}

function randomPin(length) {
  let pin = '';
  for (let i = 0; i < length; i++) pin += String.fromCharCode(65 + Math.floor(Math.random() * 26));
  return pin;
}
