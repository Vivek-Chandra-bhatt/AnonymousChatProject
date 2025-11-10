// script.js - client side logic
const socket = io();

// UI elements
const chat = document.getElementById('chat');
const msgForm = document.getElementById('msgForm');
const msgInput = document.getElementById('msgInput');

const usersList = document.getElementById('usersList');
const createRoomBtn = document.getElementById('createRoomBtn');
const joinRoomBtn = document.getElementById('joinRoomBtn');
const leaveRoomBtn = document.getElementById('leaveRoomBtn');

const adminToggleBtn = document.getElementById('adminToggleBtn');
const adminPanel = document.getElementById('adminPanel');
const adminPass = document.getElementById('adminPass');
const adminLoginBtn = document.getElementById('adminLoginBtn');

const viewReportsBtn = document.getElementById('viewReportsBtn');
const reportsModal = document.getElementById('reportsModal');

const kickIdInput = document.getElementById('kickIdInput');
const kickBtn = document.getElementById('kickBtn');
const muteSeconds = document.getElementById('muteSeconds');
const muteBtn = document.getElementById('muteBtn');
const broadcastBtn = document.getElementById('broadcastBtn');
const clearGlobalBtn = document.getElementById('clearGlobalBtn');

let myRole = 'user'; // 'user' or 'admin'
let currentRoom = 'global';
let myName = localStorage.getItem('chat_name') || null;
if(!myName) {
  const n = prompt("Choose a display name (or leave blank to stay anonymous):");
  myName = n && n.trim() ? n.trim() : 'User' + Math.floor(100 + Math.random()*900);
  localStorage.setItem('chat_name', myName);
}

// join with name
socket.emit('join', myName);

// utility - is near bottom
function isNearBottom(el, threshold = 120) {
  return el.scrollTop + el.clientHeight + threshold >= el.scrollHeight;
}

function appendSystem(payload) {
  const el = document.createElement('div');
  el.className = 'system';
  el.textContent = payload.text || payload;
  chat.appendChild(el);
  chat.scrollTop = chat.scrollHeight;
}

function appendMessage(m) {
  const wasNear = isNearBottom(chat);
  const item = document.createElement('div');
  item.className = 'msg';

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.textContent = (m.name || m.text || 'U').toString().slice(0,2).toUpperCase();

  const body = document.createElement('div');
  body.className = 'msg-body';

  const head = document.createElement('div');
  head.className = 'msg-head';
  const name = document.createElement('div');
  name.className = 'msg-name';
  name.textContent = m.name || 'User';
  const time = document.createElement('div');
  time.className = 'msg-time';
  time.textContent = new Date(m.time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});

  head.appendChild(name);
  head.appendChild(time);

  const txt = document.createElement('div');
  txt.className = 'msg-text';
  txt.textContent = m.text;

  // report button
  const rpt = document.createElement('button');
  rpt.className = 'small';
  rpt.style.marginLeft = '8px';
  rpt.style.padding = '6px';
  rpt.textContent = 'Report';
  rpt.addEventListener('click', () => {
    if(confirm(`Report ${m.name}?`)) {
      socket.emit('report-user', { reportedId: m.id, message: m.text });
      alert('Reported to admin.');
    }
  });

  body.appendChild(head);
  body.appendChild(txt);

  item.appendChild(avatar);
  item.appendChild(body);
  item.appendChild(rpt);

  chat.appendChild(item);
  // smart scroll
  if (wasNear) chat.scrollTop = chat.scrollHeight;
}

// receive history
socket.on('history', data => {
  // data: { room, messages: [...] }
  currentRoom = data.room || 'global';
  chat.innerHTML = '';
  if (data.messages && data.messages.length) {
    data.messages.forEach(m => appendMessage(m));
  }
});

// incoming message
socket.on('message', (m) => {
  appendMessage(m);
});

// system messages
socket.on('system', (m) => {
  appendSystem(m);
});

// clear history notification (admin action)
socket.on('clear-history', ({ room }) => {
  if (room === 'global' && currentRoom === 'global') {
    chat.innerHTML = '';
    appendSystem({ text: 'Global history cleared by admin', time: Date.now() });
  }
});

// muted
socket.on('muted', (seconds) => {
  alert(`You are muted for ${seconds} seconds.`);
});

// kicked
socket.on('kicked', (reason) => {
  alert(reason || 'You were kicked by admin');
  window.location.reload();
});

// role info & admin readiness
socket.on('role', ({ isAdmin }) => {
  myRole = isAdmin ? 'admin' : 'user';
  if (myRole === 'admin') {
    adminPanel.style.display = 'block';
    adminToggleBtn.style.display = 'none';
  } else {
    adminPanel.style.display = 'none';
  }
});

// users update
socket.on('users-update', list => {
  usersList.innerHTML = '';
  list.forEach(u => {
    const li = document.createElement('li');
    li.innerHTML = `<div class="user-dot"></div><span>${u.name} · ${u.id.slice(0,6)}</span>`;
    usersList.appendChild(li);
  });
});

// reports update (admin)
socket.on('reports-update', (arr) => {
  if (myRole !== 'admin') return;
  if (!arr || !arr.length) return alert('No reports');
  let s = 'Reports:\\n';
  arr.forEach((r,i) => {
    s += `${i+1}. ${r.reportedId.slice(0,6)} reported by ${r.byId.slice(0,6)} at ${new Date(r.time).toLocaleTimeString()}\\n`;
  });
  alert(s);
});

// admin notify
socket.on('admin-notify', txt => {
  if (myRole === 'admin') alert('Admin Notice: ' + txt);
});

// submit message
msgForm.addEventListener('submit', e => {
  e.preventDefault();
  const val = msgInput.value.trim();
  if (!val) return;
  socket.emit('send-message', { text: val });
  msgInput.value = '';
});

// create room
createRoomBtn.addEventListener('click', () => {
  let n = prompt('Enter max users (5 - 50):', '10');
  n = parseInt(n);
  if (!n || isNaN(n)) return alert('Enter a number');
  socket.emit('create-room', { maxUsers: n }, (resp) => {
    // we don't rely on callback but server will emit history after creation
    if (resp && resp.code) {
      alert('Room created: ' + resp.code);
    }
  });
});

// join room
joinRoomBtn.addEventListener('click', () => {
  const code = prompt('Enter room code (10 digits):');
  if (!code) return;
  socket.emit('join-room', { code }, (resp) => {
    if (!resp.ok) return alert(resp.error || 'Could not join room');
    // server sent messages in callback; we also set currentRoom in server sent history
    alert('Joined room: ' + resp.room);
  });
});

// leave room
leaveRoomBtn.addEventListener('click', () => {
  socket.emit('leave-room');
  alert('Left room, back to global.');
});

// admin toggle panel visibility
adminToggleBtn.addEventListener('click', () => {
  adminPanel.style.display = adminPanel.style.display === 'none' ? 'block' : 'none';
});

// admin login
adminLoginBtn.addEventListener('click', () => {
  const pass = adminPass.value.trim();
  if (!pass) return alert('Enter password');
  socket.emit('admin-login', { pass }, (resp) => {
    if (resp && resp.ok) {
      myRole = 'admin';
      adminPanel.style.display = 'block';
      adminToggleBtn.style.display = 'none';
      alert('Admin access granted');
    } else {
      alert('Wrong password');
    }
  });
});

// view reports
viewReportsBtn.addEventListener('click', () => {
  socket.emit('get-reports'); // server will push 'reports-update' to admin sockets
  // server already sends reports-update when updates occur; this triggers if needed.
});

// admin kick
kickBtn.addEventListener('click', () => {
  if (myRole !== 'admin') return alert('Admin only');
  const id = kickIdInput.value.trim();
  if (!id) return alert('Enter full socket ID to kick (see user list)');
  socket.emit('admin-action', { action: 'kick', targetId: id }, (resp) => {
    if (resp && resp.ok) alert('Kicked');
    else alert(resp.error || 'Failed');
  });
});

// admin mute
muteBtn.addEventListener('click', () => {
  if (myRole !== 'admin') return alert('Admin only');
  const id = kickIdInput.value.trim();
  const seconds = parseInt(muteSeconds.value.trim()) || 30;
  if (!id) return alert('Enter user id');
  socket.emit('admin-action', { action: 'mute', targetId: id, text: seconds }, (resp) => {
    if (resp && resp.ok) alert('Muted for ' + seconds + 's');
    else alert(resp.error || 'Failed');
  });
});

// broadcast
broadcastBtn.addEventListener('click', () => {
  if (myRole !== 'admin') return alert('Admin only');
  const txt = prompt('Broadcast message:');
  if (!txt) return;
  socket.emit('admin-action', { action: 'broadcast', text: txt }, (resp) => {
    if (resp && resp.ok) alert('Broadcast sent');
  });
});

// clear global
clearGlobalBtn.addEventListener('click', () => {
  if (myRole !== 'admin') return alert('Admin only');
  if (!confirm('Clear global history?')) return;
  socket.emit('admin-action', { action: 'clear-global' }, (resp) => {
    if (resp && resp.ok) {
      chat.innerHTML = '';
      alert('Global cleared');
    }
  });
});

// report result acknowledgement
socket.on('report-result', (res) => {
  if (res && res.ok) alert('Report submitted');
  else alert(res.error || 'Report failed');
});
