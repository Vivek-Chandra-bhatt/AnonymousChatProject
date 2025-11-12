/**
 * server.js
 * Full-featured backend for Anonymous Chat
 *
 * Features:
 *  - Express static server (serves /public)
 *  - Socket.IO real-time messaging
 *  - Rooms (10-digit codes), min/max users per room
 *  - Username prompt each connection (server expects client to set it)
 *  - No history sent on join (live-only experience)
 *  - Profanity filtering (bad-words)
 *  - Spam detection -> auto-mute
 *  - Admin login (password) -> admin actions:
 *      * kick by username
 *      * mute/unmute by username
 *      * broadcast (admin message) -> displayed specially
 *      * clear global (signal clients to clear)
 *  - Reporting: users can report by target username
 *
 * NOTE: This implementation uses in-memory storage (simple, ideal for student project).
 * For production, replace with persistent DB + proper auth.
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const Filter = require('bad-words');

const app = express();
const server = http.createServer(app);

// Socket.IO server
const io = new Server(server, {
  // CORS default is fine for localhost; configure if deploying cross-origin
});

const PORT = process.env.PORT || 3000;
const ADMIN_PASS = process.env.ADMIN_PASS || "Myanonymouschatbox43"; // change in prod

// Serve static frontend from ./public
app.use(express.static('public'));

// ---------------------------
// In-memory state (simple)
// ---------------------------
const users = {};      // socketId -> { username, room, mutedUntil, isAdmin }
const rooms = {};      // roomCode -> { users: [socketId], maxUsers, messages: [] }  (messages optional; we won't send on join)
const reports = [];    // [{ reportedUsername, bySocketId, time, note }]
const spamMap = {};    // socketId -> [timestamps]
const filter = new Filter(); // profanity filter

// Helpers
function now() { return Date.now(); }

// Generate a 10-digit numeric room code
function generateRoomCode() {
  return (Math.floor(1000000000 + Math.random() * 9000000000)).toString();
}

// Find socketId (and socket) by username (returns { id, socket } or null)
function findSocketByUsername(username) {
  for (const id of Object.keys(users)) {
    if (users[id].username === username) {
      const s = io.sockets.sockets.get(id);
      return s ? { id, socket: s } : null;
    }
  }
  return null;
}

// Notify all admin sockets with a text string
function notifyAdmins(text) {
  io.sockets.sockets.forEach(s => {
    const u = users[s.id];
    if (u && u.isAdmin) {
      s.emit('admin-notify', text);
    }
  });
}

// Return list of user objects (username + first6 id) in a room
function getUsersInRoom(room) {
  const out = [];
  for (const [sockId, u] of Object.entries(users)) {
    const s = io.sockets.sockets.get(sockId);
    if (!s) continue;
    if ((u.room || 'global') === room) {
      out.push({ id: sockId, name: u.username || `User${sockId.slice(0,6)}` });
    }
  }
  return out;
}

// Auto-mute helper: if too many messages in short time
function registerSpam(socketId) {
  const windowMs = 6000; // 6 seconds
  const threshold = 7;   // >7 messages in window -> mute
  const nowTs = now();
  spamMap[socketId] = (spamMap[socketId] || []).filter(t => (nowTs - t) < windowMs);
  spamMap[socketId].push(nowTs);
  if (spamMap[socketId].length > threshold) {
    return true;
  }
  return false;
}

// ---------------------------
// Socket.IO connection logic
// ---------------------------
io.on('connection', (socket) => {
  // Initialize user placeholder (username must be set by client)
  users[socket.id] = { username: '', room: 'global', mutedUntil: 0, isAdmin: false };

  // Auto-join 'global' room
  socket.join('global');
  users[socket.id].room = 'global';

  // Inform client to ask for username (client must call 'set-username' afterwards)
  socket.emit('request-username');

  // Send role info (default false) so client hides admin UI
  socket.emit('role', { isAdmin: false });

  // ----- set username (every connection prompts this) -----
  socket.on('set-username', (name) => {
    // name may be blank -> generate random
    if (!name || typeof name !== 'string' || !name.trim()) {
      name = `User${Math.floor(100 + Math.random()*900)}`;
    } else {
      name = name.trim();
    }
    users[socket.id].username = name;

    // Do not send past messages (live-only). But inform others as a system notice.
    const sys = { id: 'system', name: 'System', text: `${name} joined`, time: now(), system: true };
    io.to(users[socket.id].room || 'global').emit('system', sys);

    // Update user lists for room and global
    io.to('global').emit('users-update', getUsersInRoom('global'));
    const curRoom = users[socket.id].room || 'global';
    io.to(curRoom).emit('users-update', getUsersInRoom(curRoom));
  });

  // ----- send message (user) -----
  socket.on('send-message', ({ text } = {}) => {
    // basic validations
    if (!text || typeof text !== 'string') return;
    const u = users[socket.id];
    if (!u) return;

    // Check if muted
    if (u.mutedUntil && u.mutedUntil > now()) {
      // inform the user of remaining mute seconds
      socket.emit('muted', Math.ceil((u.mutedUntil - now()) / 1000));
      return;
    }

    // Spam detection: register and possibly auto-mute
    const didSpam = registerSpam(socket.id);
    if (didSpam) {
      u.mutedUntil = now() + (30 * 1000); // 30 seconds
      socket.emit('muted', 30);
      notifyAdmins(`${u.username} auto-muted for spamming`);
      return;
    }

    // Profanity filter (clean instead of block to be gentle)
    const cleaned = filter.clean(text);

    // Message payload
    const payload = { id: socket.id, name: u.username, text: cleaned, time: now() };

    // Determine room to broadcast to
    const room = u.room || 'global';

    // Emit to the room (live only)
    io.to(room).emit('message', payload);
  });

  // ----- create room (min 5, max 50) -----
  socket.on('create-room', ({ maxUsers } = {}, cb) => {
    let maxN = parseInt(maxUsers) || 10;
    if (maxN < 5) maxN = 5;
    if (maxN > 50) maxN = 50;

    const code = generateRoomCode();
    rooms[code] = { users: [], messages: [], maxUsers: maxN };

    // Move creator into room
    const prevRoom = users[socket.id].room || 'global';
    // Remove from previous room users list (if managed)
    if (rooms[prevRoom]) {
      rooms[prevRoom].users = rooms[prevRoom].users.filter(id => id !== socket.id);
    }
    socket.leave(prevRoom);
    socket.join(code);
    users[socket.id].room = code;
    rooms[code].users.push(socket.id);

    // Return result callback with room code & maxUsers
    if (typeof cb === 'function') cb({ ok: true, code, maxUsers: maxN });

    // Inform room
    const sys = { id: 'system', name: 'System', text: `${users[socket.id].username} created and joined the room`, time: now(), system: true };
    io.to(code).emit('system', sys);
    io.to(code).emit('users-update', getUsersInRoom(code));
    io.to('global').emit('users-update', getUsersInRoom('global'));
  });

  // ----- join existing room by code -----
  socket.on('join-room', ({ code } = {}, cb) => {
    if (!code || !rooms[code]) {
      if (typeof cb === 'function') cb({ ok: false, error: 'Room not found' });
      return;
    }
    const room = rooms[code];
    if (room.users.length >= room.maxUsers) {
      if (typeof cb === 'function') cb({ ok: false, error: 'Room full' });
      return;
    }

    // Move user into the room
    const prev = users[socket.id].room || 'global';
    if (rooms[prev]) rooms[prev].users = rooms[prev].users.filter(id => id !== socket.id);
    socket.leave(prev);

    socket.join(code);
    users[socket.id].room = code;
    room.users.push(socket.id);

    // Notify room members
    const sys = { id: 'system', name: 'System', text: `${users[socket.id].username} joined the room`, time: now(), system: true };
    io.to(code).emit('system', sys);
    io.to(code).emit('users-update', getUsersInRoom(code));
    io.to('global').emit('users-update', getUsersInRoom('global'));

    if (typeof cb === 'function') cb({ ok: true, room: code });
  });

  // ----- leave room -> back to global -----
  socket.on('leave-room', () => {
    const oldRoom = users[socket.id].room || 'global';
    if (oldRoom && oldRoom !== 'global' && rooms[oldRoom]) {
      // remove from room membership
      rooms[oldRoom].users = rooms[oldRoom].users.filter(id => id !== socket.id);
      socket.leave(oldRoom);

      // join global
      socket.join('global');
      users[socket.id].room = 'global';

      // notify
      const sys = { id: 'system', name: 'System', text: `${users[socket.id].username} left the room`, time: now(), system: true };
      io.to('global').emit('system', sys);
      io.to(oldRoom).emit('users-update', getUsersInRoom(oldRoom));
      io.to('global').emit('users-update', getUsersInRoom('global'));
    }
  });

  // ----- report user by username -----
  socket.on('report-user', ({ reportedName, message } = {}) => {
    if (!reportedName) {
      socket.emit('report-result', { ok: false, error: 'No username provided' });
      return;
    }
    // check exists
    const found = findSocketByUsername(reportedName);
    if (!found) {
      socket.emit('report-result', { ok: false, error: 'User not found' });
      return;
    }
    // push report
    const rec = { reportedUsername: reportedName, bySocketId: socket.id, time: now(), note: message || '' };
    reports.push(rec);

    socket.emit('report-result', { ok: true });
    notifyAdmins(`Report submitted: ${reportedName} reported by ${users[socket.id].username || socket.id}`);
    // also send updated reports array to any admin sockets
    io.sockets.sockets.forEach(s => {
      if (users[s.id] && users[s.id].isAdmin) {
        s.emit('reports-update', reports);
      }
    });
  });

  // ----- admin login -----
  socket.on('admin-login', ({ pass } = {}, cb) => {
    if (pass === ADMIN_PASS) {
      users[socket.id].isAdmin = true;
      socket.emit('role', { isAdmin: true });
      // send current reports and summary
      socket.emit('reports-update', reports);
      socket.emit('admin-ready', { rooms: Object.keys(rooms), userCount: Object.keys(users).length });
      if (typeof cb === 'function') cb({ ok: true });
      notifyAdmins(`${users[socket.id].username || socket.id} logged in as admin`);
    } else {
      if (typeof cb === 'function') cb({ ok: false });
    }
  });

  // ----- admin actions by username -----
  // payload: { action: 'kick'|'mute'|'unmute'|'broadcast'|'clear-global'|'delete-room', targetName, seconds, text }
  socket.on('admin-action', (payload = {}, cb) => {
    const actor = users[socket.id];
    if (!actor || !actor.isAdmin) {
      if (typeof cb === 'function') cb({ ok: false, error: 'Not admin' });
      return;
    }

    const action = payload.action;

    if (action === 'kick') {
      const targetName = payload.targetName;
      const found = findSocketByUsername(targetName);
      if (!found) return cb?.({ ok: false, error: 'User not found' });
      const targetId = found.id;
      io.to(targetId).emit('kicked', 'Kicked by admin');
      // attempt disconnect
      try { io.sockets.sockets.get(targetId)?.disconnect(true); } catch (e) {}
      // cleanup
      for (const code in rooms) {
        if (rooms[code].users) rooms[code].users = rooms[code].users.filter(id => id !== targetId);
      }
      delete users[targetId];
      io.emit('system', { id: 'system', name: 'System', text: `${targetName} was kicked by admin`, time: now(), system: true });
      io.emit('users-update', getUsersInRoom('global'));
      return cb?.({ ok: true });
    }

    if (action === 'mute') {
      const targetName = payload.targetName;
      const seconds = parseInt(payload.seconds) || 30;
      const found = findSocketByUsername(targetName);
      if (!found) return cb?.({ ok: false, error: 'User not found' });
      users[found.id].mutedUntil = now() + seconds * 1000;
      io.to(found.id).emit('muted', seconds);
      io.emit('system', { id: 'system', name: 'System', text: `${targetName} was muted by admin (${seconds}s)`, time: now(), system: true });
      return cb?.({ ok: true });
    }

    if (action === 'unmute') {
      const targetName = payload.targetName;
      const found = findSocketByUsername(targetName);
      if (!found) return cb?.({ ok: false, error: 'User not found' });
      users[found.id].mutedUntil = 0;
      io.to(found.id).emit('unmuted');
      io.emit('system', { id: 'system', name: 'System', text: `${targetName} was unmuted by admin`, time: now(), system: true });
      return cb?.({ ok: true });
    }

    if (action === 'broadcast') {
      const text = payload.text || '';
      // send a system-like admin payload with a special flag
      const adminPayload = { id: 'admin', name: 'Admin', text, time: now(), system: true, adminBroadcast: true };
      io.emit('system', adminPayload); // clients will render admin broadcast specially
      return cb?.({ ok: true });
    }

    if (action === 'clear-global') {
      // just emit a clear instruction to all clients for the global room
      io.emit('clear-history', { room: 'global' });
      return cb?.({ ok: true });
    }

    if (action === 'delete-room') {
      const code = payload.targetName; // in this action we expect room code in targetName
      if (!rooms[code]) return cb?.({ ok: false, error: 'Room not found' });
      // move all users in that room back to global
      rooms[code].users.forEach(id => {
        const s = io.sockets.sockets.get(id);
        if (s) {
          s.leave(code);
          s.join('global');
          users[id].room = 'global';
          s.emit('history', { room: 'global', messages: [] }); // no history, but keep API
        }
      });
      delete rooms[code];
      io.emit('system', { id: 'system', name: 'System', text: `Room ${code} was deleted by admin`, time: now(), system: true });
      io.emit('users-update', getUsersInRoom('global'));
      return cb?.({ ok: true });
    }

    // unknown action
    return cb?.({ ok: false, error: 'Unknown action' });
  });

  // ----- disconnect cleanup -----
  socket.on('disconnect', (reason) => {
    const u = users[socket.id];
    if (u && u.username) {
      // announce leave as system message in the user's room and global
      const sys = { id: 'system', name: 'System', text: `${u.username} left`, time: now(), system: true };
      io.to(u.room || 'global').emit('system', sys);
    }
    // remove from rooms membership arrays
    for (const code in rooms) {
      if (rooms[code].users) rooms[code].users = rooms[code].users.filter(id => id !== socket.id);
    }
    // delete user record
    delete users[socket.id];
    // update global user list
    io.emit('users-update', getUsersInRoom('global'));
  });

}); // end io.on('connection')

// ---------------------------
// Start server
// ---------------------------
server.listen(PORT, () => {
  console.log(`✅ Server running on port ${PORT}`);
});
