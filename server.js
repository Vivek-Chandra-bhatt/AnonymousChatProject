// server.js
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Filter = require('bad-words');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

const PORT = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || 'Myanonymouschatbox43'; // change in production

app.use(express.static('public'));

// In-memory state
const GLOBAL_MAX_HISTORY = 50;
const ROOM_MAX_HISTORY = 50;
let globalHistory = []; // {id, name, text, time}
const rooms = {}; // roomCode -> { users: [socketId], messages: [], maxUsers }
const users = {}; // socketId -> { name, isAdmin, mutedUntil (timestamp) }
const reports = []; // { reportedId, byId, time, messageText }
const spamMap = {}; // socketId -> [timestamps]

// profanity filter
const filter = new Filter();

// Helpers
function now() { return Date.now(); }
function generateRoomCode() {
  // 10-digit numeric code
  return (Math.floor(1000000000 + Math.random() * 9000000000)).toString();
}
function pushGlobal(msgObj) {
  globalHistory.push(msgObj);
  if (globalHistory.length > GLOBAL_MAX_HISTORY) globalHistory.shift();
}
function pushRoom(roomCode, msgObj) {
  if (!rooms[roomCode]) return;
  rooms[roomCode].messages.push(msgObj);
  if (rooms[roomCode].messages.length > ROOM_MAX_HISTORY) rooms[roomCode].messages.shift();
}

// Socket.IO events
io.on('connection', socket => {
  // assign default user
  users[socket.id] = { name: `User${Math.floor(100 + Math.random()*900)}`, isAdmin: false, mutedUntil: 0 };
  // default room = global
  socket.join('global');
  socket.data.room = 'global';

  // send role info (client will hide admin UI by default)
  socket.emit('role', { isAdmin: false });

  // when client requests join (send their chosen display name)
  socket.on('join', (name) => {
    if (!name || typeof name !== 'string') name = users[socket.id].name;
    users[socket.id].name = name;
    // send last 50 global messages
    socket.emit('history', { room: 'global', messages: globalHistory.slice(-GLOBAL_MAX_HISTORY) });
    // update user list for global (only show names)
    io.to('global').emit('users-update', getUsersInRoom('global'));
    // announce
    const sys = { id: 'system', name: 'System', text: `${users[socket.id].name} joined global`, time: now(), system: true };
    pushGlobal(sys);
    io.to('global').emit('system', sys);
  });

  // smart spam detection and profanity filter and mute handling
  socket.on('send-message', ({ text }) => {
    if (!text || typeof text !== 'string') return;
    const user = users[socket.id];
    if (!user) return;

    // check mute
    if (user.mutedUntil && user.mutedUntil > now()) {
      socket.emit('muted', Math.ceil((user.mutedUntil - now())/1000));
      return;
    }

    // profanity clean
    const clean = filter.clean(text);

    // spam detection: count messages in last 6 seconds
    const timestamps = spamMap[socket.id] = (spamMap[socket.id] || []).filter(t => now() - t < 6000);
    timestamps.push(now());
    spamMap[socket.id] = timestamps;
    // threshold: if > 7 messages in 6s -> temporary mute
    if (timestamps.length > 7) {
      user.mutedUntil = now() + 30 * 1000; // mute 30 sec
      socket.emit('muted', 30);
      // inform admin (if any)
      notifyAdmin(`${user.name} auto-muted for spamming`);
      return;
    }

    const messageObj = { id: socket.id, name: user.name, text: clean, time: now() };
    const r = socket.data.room || 'global';
    if (r === 'global') {
      pushGlobal(messageObj);
      io.to('global').emit('message', messageObj);
    } else {
      // ensure room exists and user is in it
      const room = rooms[r];
      if (!room) { socket.emit('room-error', 'Room does not exist'); return; }
      if (!room.users.includes(socket.id)) { socket.emit('room-error', 'You are not member of this room'); return; }
      pushRoom(r, messageObj);
      io.to(r).emit('message', messageObj);
    }
  });

  // create room: server returns 10-digit code; min 5 max 50 enforced
  socket.on('create-room', ({ maxUsers }, callback) => {
    maxUsers = parseInt(maxUsers) || 10;
    if (maxUsers < 5) maxUsers = 5;
    if (maxUsers > 50) maxUsers = 50;
    const code = generateRoomCode();
    rooms[code] = { users: [], messages: [], maxUsers };
    // join creator immediately
    rooms[code].users.push(socket.id);
    socket.leave(socket.data.room || 'global');
    socket.join(code);
    socket.data.room = code;
    if (typeof callback === 'function') callback({ ok: true, code, maxUsers });
    // send room history (empty)
    socket.emit('history', { room: code, messages: rooms[code].messages.slice(-ROOM_MAX_HISTORY) });
    // update global user lists
    io.to('global').emit('users-update', getUsersInRoom('global'));
  });

  // join room
  socket.on('join-room', ({ code }, callback) => {
    const room = rooms[code];
    if (!room) {
      if (typeof callback === 'function') callback({ ok: false, error: 'Room not found' });
      return;
    }
    if (room.users.length >= room.maxUsers) {
      if (typeof callback === 'function') callback({ ok: false, error: 'Room full' });
      return;
    }
    // add user
    room.users.push(socket.id);
    // leave previous room
    socket.leave(socket.data.room || 'global');
    socket.join(code);
    socket.data.room = code;
    // send room history
    if (typeof callback === 'function') callback({ ok: true, room: code, messages: room.messages.slice(-ROOM_MAX_HISTORY) });
    // notify room members
    const joinSys = { id: 'system', name: 'System', text: `${users[socket.id].name} joined the room`, time: now(), system: true };
    pushRoom(code, joinSys);
    io.to(code).emit('system', joinSys);
    // update users for that room
    io.to(code).emit('users-update', getUsersInRoom(code));
  });

  // leave room -> back to global
  socket.on('leave-room', () => {
    const old = socket.data.room;
    if (old && old !== 'global') {
      // remove from room
      const room = rooms[old];
      if (room) room.users = room.users.filter(id => id !== socket.id);
      socket.leave(old);
      socket.join('global');
      socket.data.room = 'global';
      socket.emit('history', { room: 'global', messages: globalHistory.slice(-GLOBAL_MAX_HISTORY) });
      io.to('global').emit('users-update', getUsersInRoom('global'));
    }
  });

  // report user
  socket.on('report-user', ({ reportedId, message }) => {
    if (!users[reportedId]) {
      socket.emit('report-result', { ok: false, error: 'User not found' });
      return;
    }
    const rec = { reportedId, byId: socket.id, time: now(), message: message || '' };
    reports.push(rec);
    socket.emit('report-result', { ok: true });
    // notify admin if online
    notifyAdmin(`Report: ${users[reportedId].name} reported by ${users[socket.id].name}`);
    // also emit admin update with full reports array
    io.sockets.sockets.forEach(s => {
      if (users[s.id] && users[s.id].isAdmin) {
        s.emit('reports-update', reports);
      }
    });
  });

  // admin login
  socket.on('admin-login', ({ pass }, cb) => {
    if (pass === ADMIN_PASS) {
      users[socket.id].isAdmin = true;
      socket.emit('role', { isAdmin: true });
      // send reports and basic stats
      socket.emit('reports-update', reports);
      socket.emit('admin-ready', { globalHistory: globalHistory.slice(-GLOBAL_MAX_HISTORY), rooms });
      if (typeof cb === 'function') cb({ ok: true });
    } else {
      if (typeof cb === 'function') cb({ ok: false });
    }
  });

  // admin actions: kick, mute, broadcast, clear
  socket.on('admin-action', ({ action, targetId, text }, cb) => {
    if (!users[socket.id] || !users[socket.id].isAdmin) {
      if (typeof cb === 'function') cb({ ok: false, error: 'Not admin' });
      return;
    }
    if (action === 'kick') {
      if (users[targetId]) {
        io.to(targetId).emit('kicked', 'Kicked by admin');
        try { io.sockets.sockets.get(targetId).disconnect(true); } catch (e) {}
        // remove from rooms
        for (const code in rooms) rooms[code].users = rooms[code].users.filter(id => id !== targetId);
        delete users[targetId];
        io.emit('users-update', getUsersInRoom(socket.data.room || 'global'));
        if (typeof cb === 'function') cb({ ok: true });
      } else cb({ ok: false, error: 'User not found' });
    } else if (action === 'mute') {
      const dur = parseInt(text) || 30; // seconds
      if (users[targetId]) {
        users[targetId].mutedUntil = now() + dur*1000;
        io.to(targetId).emit('muted', dur);
        if (typeof cb === 'function') cb({ ok: true });
      } else cb({ ok: false, error: 'User not found' });
    } else if (action === 'broadcast') {
      const payload = { id: 'admin', name: 'Admin', text: text || '', time: now(), system: true };
      pushGlobal(payload);
      io.emit('system', payload);
      if (typeof cb === 'function') cb({ ok: true });
    } else if (action === 'clear-global') {
      globalHistory = [];
      io.emit('clear-history', { room: 'global' });
      if (typeof cb === 'function') cb({ ok: true });
    } else if (action === 'delete-room') {
      if (rooms[targetId]) {
        // kick users from room back to global
        rooms[targetId].users.forEach(id => {
          try {
            const s = io.sockets.sockets.get(id);
            if (s) {
              s.leave(targetId);
              s.join('global');
              s.data.room = 'global';
              s.emit('history', { room: 'global', messages: globalHistory.slice(-GLOBAL_MAX_HISTORY) });
            }
          } catch(e){}
        });
        delete rooms[targetId];
        if (typeof cb === 'function') cb({ ok: true });
      } else cb({ ok: false, error: 'Room not found' });
    } else {
      if (typeof cb === 'function') cb({ ok: false, error: 'Unknown action' });
    }
  });

  // disconnect cleanup
  socket.on('disconnect', () => {
    // remove from global & rooms
    const u = users[socket.id];
    if (u) {
      // announce leave
      const leaveSys = { id: 'system', name: 'System', text: `${u.name} left`, time: now(), system: true };
      pushGlobal(leaveSys);
      io.emit('system', leaveSys);
      // remove from rooms
      for (const code in rooms) rooms[code].users = rooms[code].users.filter(id => id !== socket.id);
      delete users[socket.id];
      // update lists
      io.emit('users-update', getUsersInRoom('global'));
    }
  });
});

// utility to get user names in a room
function getUsersInRoom(roomCode) {
  const list = [];
  if (roomCode === 'global') {
    for (const id in users) {
      // include only users who are currently in global room
      const s = io.sockets.sockets.get(id);
      if (s && (s.data.room === 'global')) list.push({ id, name: users[id].name });
    }
  } else {
    const room = rooms[roomCode];
    if (!room) return [];
    room.users.forEach(id => {
      if (users[id]) list.push({ id, name: users[id].name });
    });
  }
  return list;
}

function notifyAdmin(text) {
  // send string message to all sockets who are admin
  io.sockets.sockets.forEach(s => {
    if (users[s.id] && users[s.id].isAdmin) s.emit('admin-notify', text);
  });
}

server.listen(PORT, () => {
  console.log(`Server started on port ${PORT}`);
});
