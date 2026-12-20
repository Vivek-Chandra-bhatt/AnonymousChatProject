const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Filter = require('bad-words');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const port = process.env.PORT || 3000;
const filter = new Filter();

app.use(express.static('public'));

// This intentionally remains in memory: conversations disappear when the server restarts.
const users = new Map();
const rooms = new Map();
const typingByRoom = new Map();
const RATE_WINDOW_MS = 6000;
const MAX_MESSAGES_PER_WINDOW = 7;
const MAX_NAME_LENGTH = 24;
const MAX_MESSAGE_LENGTH = 500;

function roomFor(socketId) {
  return users.get(socketId)?.room || 'global';
}

function roomUsers(room) {
  return [...users.values()].filter((user) => user.ready && user.room === room).map((user) => ({ name: user.name }));
}

function publishRoom(room) {
  const members = roomUsers(room);
  io.to(room).emit('users-update', members);
  io.to(room).emit('room-state', { room, count: members.length });
}

function announce(room, text) {
  io.to(room).emit('system', { text, time: Date.now() });
}

function generateRoomCode() {
  let code;
  do { code = String(Math.floor(10000 + Math.random() * 90000)); } while (rooms.has(code));
  return code;
}

function removeFromRoom(socketId, room) {
  if (room === 'global') return;
  const record = rooms.get(room);
  if (!record) return;
  record.members.delete(socketId);
  if (record.members.size === 0) rooms.delete(room);
}

function stopTyping(socket, room = roomFor(socket.id)) {
  const typing = typingByRoom.get(room);
  if (!typing) return;
  typing.delete(socket.id);
  if (!typing.size) typingByRoom.delete(room);
  io.to(room).emit('typing-update', [...typing].map((id) => users.get(id)?.name).filter(Boolean));
}

function moveToRoom(socket, nextRoom) {
  const user = users.get(socket.id);
  if (!user || user.room === nextRoom) return;
  const previousRoom = user.room;
  stopTyping(socket, previousRoom);
  socket.leave(previousRoom);
  removeFromRoom(socket.id, previousRoom);
  socket.join(nextRoom);
  user.room = nextRoom;
  if (nextRoom !== 'global') rooms.get(nextRoom).members.add(socket.id);
  publishRoom(previousRoom);
  publishRoom(nextRoom);
}

io.on('connection', (socket) => {
  users.set(socket.id, { id: socket.id, name: '', room: 'global', ready: false, mutedUntil: 0, messageTimes: [], roomAttempts: [] });
  socket.join('global');
  socket.emit('request-username');

  socket.on('set-username', (rawName) => {
    const user = users.get(socket.id);
    if (!user || user.ready) return;
    const name = typeof rawName === 'string' ? rawName.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH) : '';
    user.name = name || `guest-${Math.floor(1000 + Math.random() * 9000)}`;
    user.ready = true;
    socket.emit('room-state', { room: user.room, count: roomUsers(user.room).length });
    announce(user.room, `${user.name} joined the conversation`);
    publishRoom(user.room);
  });

  socket.on('typing', ({ active } = {}) => {
    const user = users.get(socket.id);
    if (!user?.ready) return;
    const room = user.room;
    const typing = typingByRoom.get(room) || new Set();
    if (active) { typing.add(socket.id); typingByRoom.set(room, typing); } else { typing.delete(socket.id); if (!typing.size) typingByRoom.delete(room); }
    io.to(room).emit('typing-update', [...typing].map((id) => users.get(id)?.name).filter(Boolean));
  });

  socket.on('send-message', ({ text } = {}) => {
    const user = users.get(socket.id);
    if (!user?.ready || typeof text !== 'string') return;
    const now = Date.now();
    if (user.mutedUntil > now) return socket.emit('muted', Math.ceil((user.mutedUntil - now) / 1000));
    const message = text.trim().slice(0, MAX_MESSAGE_LENGTH);
    if (!message) return;
    user.messageTimes = user.messageTimes.filter((time) => now - time < RATE_WINDOW_MS);
    user.messageTimes.push(now);
    if (user.messageTimes.length > MAX_MESSAGES_PER_WINDOW) {
      user.mutedUntil = now + 30000;
      user.messageTimes = [];
      stopTyping(socket);
      socket.emit('muted', 30);
      return;
    }
    const filteredMessage = /\b/.test(message) ? filter.clean(message) : message;
    io.to(user.room).emit('message', { id: socket.id, name: user.name, text: filteredMessage, time: now });
    stopTyping(socket);
  });

  socket.on('create-room', ({ maxUsers } = {}, callback) => {
    const user = users.get(socket.id);
    if (!user?.ready) return callback?.({ ok: false, error: 'Choose a nickname first.' });
    const max = Math.max(2, Math.min(Number(maxUsers) || 10, 20));
    const code = generateRoomCode();
    rooms.set(code, { members: new Set(), maxUsers: max });
    moveToRoom(socket, code);
    announce(code, 'This private room is live. Invite people you trust.');
    callback?.({ ok: true, code, maxUsers: max });
  });

  socket.on('join-room', ({ code } = {}, callback) => {
    const user = users.get(socket.id);
    if (!user?.ready) return callback?.({ ok: false, error: 'Choose a nickname first.' });
    const normalizedCode = typeof code === 'string' ? code.trim() : '';
    if (!/^\d{5}$/.test(normalizedCode)) return callback?.({ ok: false, error: 'Enter a valid five-digit room code.' });
    const now = Date.now();
    user.roomAttempts = user.roomAttempts.filter((time) => now - time < 60000);
    if (user.roomAttempts.length >= 8) return callback?.({ ok: false, error: 'Too many tries. Wait a minute before trying another code.' });
    user.roomAttempts.push(now);
    const room = rooms.get(normalizedCode);
    if (!room) return callback?.({ ok: false, error: 'That room does not exist or has expired.' });
    if (room.members.size >= room.maxUsers) return callback?.({ ok: false, error: 'That room is full.' });
    moveToRoom(socket, normalizedCode);
    announce(normalizedCode, `${user.name} joined the private room`);
    callback?.({ ok: true, room: normalizedCode });
  });

  socket.on('leave-room', () => {
    const user = users.get(socket.id);
    if (!user?.ready || user.room === 'global') return;
    const previousRoom = user.room;
    moveToRoom(socket, 'global');
    announce('global', `${user.name} joined the lounge`);
    publishRoom(previousRoom);
  });

  socket.on('disconnect', () => {
    const user = users.get(socket.id);
    if (!user) return;
    const room = user.room;
    stopTyping(socket, room);
    removeFromRoom(socket.id, room);
    users.delete(socket.id);
    if (user.ready) announce(room, `${user.name} left the conversation`);
    publishRoom(room);
  });
});

server.listen(port, () => console.log(`Hush is listening on port ${port}`));
