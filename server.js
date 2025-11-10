const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

// In-memory users map: socketId -> {name, color}
const users = {};

// Basic profanity list (very small) — expand as needed
const banned = ['fuck', 'bhosdike', 'bitch', 'asshole', 'cunt'];
function filterText(text){
  let out = String(text);
  banned.forEach(w => {
    const re = new RegExp(w, 'gi');
    out = out.replace(re, match => '*'.repeat(match.length));
  });
  return out;
}

function randomName(){
  return 'User' + Math.floor(100 + Math.random() * 900);
}
function randomColor(){
  // soft pastel-ish colors
  const colors = ['#EF4444','#F97316','#F59E0B','#10B981','#06B6D4','#3B82F6','#8B5CF6','#EC4899'];
  return colors[Math.floor(Math.random()*colors.length)];
}

io.on('connection', socket => {
  const name = randomName();
  const color = randomColor();
  users[socket.id] = { name, color };

  // announce join
  io.emit('system', { text: `${name} joined the chat`, time: Date.now() });

  // send current users list to everyone
  io.emit('users', Object.values(users).map(u => ({ name: u.name, color: u.color })));

  socket.on('chat message', raw => {
    if (!raw) return;
    const text = filterText(raw).slice(0, 500); // limit length
    const payload = { from: users[socket.id].name, color: users[socket.id].color, text, time: Date.now() };
    io.emit('chat message', payload);
  });

  socket.on('disconnect', () => {
    const u = users[socket.id];
    if (u) {
      io.emit('system', { text: `${u.name} left the chat`, time: Date.now() });
      delete users[socket.id];
      io.emit('users', Object.values(users).map(x => ({ name: x.name, color: x.color })));
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Server running on http://localhost:' + PORT));
