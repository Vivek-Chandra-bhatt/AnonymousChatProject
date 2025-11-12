/**
 * script.js
 * Client-side logic for Anonymous Chat
 *
 * Key behavior implemented here:
 *  - Prompt user for username every time (no localStorage)
 *  - Connect to socket.io and set username
 *  - Live-only chat: do not display previous history on join/refresh
 *  - Append messages and system notices
 *  - Admin broadcast messages go to #adminBroadcasts and styled specially
 *  - Admin login & admin-only controls visible after server authorize
 *  - Reporting, create/join rooms, leave-room, kick/mute actions (by username)
 *  - Spam/profanity handling done on server (client displays events)
 *
 * NOTE: Keep code expanded and commented for learning.
 */

(function () {
  // -----------------------
  // Socket and UI elements
  // -----------------------
  const socket = io();

  const adminBroadcasts = document.getElementById('adminBroadcasts');
  const chat = document.getElementById('chat');
  const msgForm = document.getElementById('msgForm');
  const msgInput = document.getElementById('msgInput');

  const usersList = document.getElementById('usersList');

  const createRoomBtn = document.getElementById('createRoomBtn');
  const joinRoomBtn = document.getElementById('joinRoomBtn');
  const leaveRoomBtn = document.getElementById('leaveRoomBtn');

  const adminToggleBtn = document.getElementById('adminToggleBtn');
  const adminPanel = document.getElementById('adminPanel');
  const adminPassInput = document.getElementById('adminPass');
  const adminLoginBtn = document.getElementById('adminLoginBtn');

  const viewReportsBtn = document.getElementById('viewReportsBtn');
  const targetUsernameInput = document.getElementById('targetUsername');
  const kickBtn = document.getElementById('kickBtn');
  const muteSecondsInput = document.getElementById('muteSeconds');
  const muteBtn = document.getElementById('muteBtn');
  const unmuteBtn = document.getElementById('unmuteBtn');
  const broadcastBtn = document.getElementById('broadcastBtn');
  const clearGlobalBtn = document.getElementById('clearGlobalBtn');

  // Local state
  let myRole = 'user'; // 'user' or 'admin'
  let currentRoom = 'global';
  let myName = '';     // username (set each connection)

  // -----------------------
  // Prompt for username each connection
  // -----------------------
  // The server will emit 'request-username' immediately after connect.
  socket.on('request-username', () => {
    // Prompt the user each time they connect or refresh
    let name = prompt('Choose a display name (leave blank for anonymous):');
    // send to server (server will set default if blank)
    socket.emit('set-username', name);
  });

  // server may return 'role' when admin or not
  socket.on('role', ({ isAdmin }) => {
    myRole = isAdmin ? 'admin' : 'user';
    // show/hide admin panel
    adminPanel.style.display = myRole === 'admin' ? 'block' : 'none';
    adminToggleBtn.style.display = myRole === 'admin' ? 'none' : 'block';
  });

  // server will not send previous messages on join (live-only)
  // but will emit user/system events which we handle below.

  // -----------------------
  // Utility helpers
  // -----------------------
  function isNearBottom(el, threshold = 120) {
    return el.scrollTop + el.clientHeight + threshold >= el.scrollHeight;
  }

  // keep only a small number of items in chat DOM to avoid huge memory
  const MAX_DOM_MSGS = 50;
  function trimDom(el) {
    while (el.children.length > MAX_DOM_MSGS) {
      el.removeChild(el.firstChild);
    }
  }

  // -----------------------
  // Rendering functions
  // -----------------------
  // Render a system message centered and small
  function renderSystem(payload) {
    const d = document.createElement('div');
    d.className = 'system';
    d.textContent = payload.text || payload;
    chat.appendChild(d);
    trimDom(chat);
    // do not force-scroll if user scrolled up (but keep basic behavior)
    chat.scrollTop = chat.scrollHeight;
  }

  // Render an admin broadcast in top box
  function renderBroadcast(payload) {
    // payload: { id:'admin', name:'Admin', text, time, adminBroadcast:true }
    const wrap = document.createElement('div');
    wrap.className = 'broadcast';
    const t = document.createElement('div');
    t.className = 'msg-time';
    t.style.fontSize = '12px';
    t.style.color = 'rgba(255,255,255,0.65)';
    t.textContent = new Date(payload.time).toLocaleTimeString();
    const txt = document.createElement('div');
    txt.textContent = payload.text || '';
    wrap.appendChild(txt);
    wrap.appendChild(t);
    adminBroadcasts.appendChild(wrap);
    // trim broadcast DOM to last 10 items
    while (adminBroadcasts.children.length > 10) adminBroadcasts.removeChild(adminBroadcasts.firstChild);
    adminBroadcasts.scrollTop = adminBroadcasts.scrollHeight;
  }

  // Render a regular chat message
  function renderMessage(m) {
    const wasNear = isNearBottom(chat);

    const item = document.createElement('div');
    item.className = 'msg';

    const avatar = document.createElement('div');
    avatar.className = 'avatar';
    const short = (m.name || 'U').toString().slice(0,2).toUpperCase();
    avatar.textContent = short;

    const body = document.createElement('div');
    body.className = 'msg-body';

    const head = document.createElement('div');
    head.className = 'msg-head';

    const name = document.createElement('div');
    name.className = 'msg-name';
    name.textContent = m.name || 'User';

    const time = document.createElement('div');
    time.className = 'msg-time';
    time.textContent = new Date(m.time).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' });

    head.appendChild(name);
    head.appendChild(time);

    const txt = document.createElement('div');
    txt.className = 'msg-text';
    txt.textContent = m.text || '';

    // Report button (sends reportedName to server)
    const reportBtn = document.createElement('button');
    reportBtn.className = 'small';
    reportBtn.style.marginLeft = '8px';
    reportBtn.style.padding = '6px';
    reportBtn.textContent = 'Report';
    reportBtn.addEventListener('click', () => {
      if (!confirm(`Report ${m.name}?`)) return;
      socket.emit('report-user', { reportedName: m.name, message: m.text });
      alert('Report submitted to admin.');
    });

    body.appendChild(head);
    body.appendChild(txt);

    item.appendChild(avatar);
    item.appendChild(body);
    item.appendChild(reportBtn);

    chat.appendChild(item);

    trimDom(chat);
    if (wasNear) chat.scrollTop = chat.scrollHeight;
  }

  // -----------------------
  // Socket event handlers
  // -----------------------

  // server may send 'system' for system messages and also admin broadcast payloads
  socket.on('system', (payload) => {
    // If payload.adminBroadcast === true -> go to admin broadcast area
    if (payload && payload.adminBroadcast) {
      // render in top box
      renderBroadcast(payload);
    } else {
      // regular system notice in middle of chat
      renderSystem(payload);
    }
  });

  // normal message from server
  socket.on('message', (m) => {
    renderMessage(m);
  });

  // clear history instruction (admin)
  socket.on('clear-history', ({ room }) => {
    if (!room || room === 'global') {
      chat.innerHTML = '';
      renderSystem({ text: 'Global history cleared by admin', time: Date.now(), system: true });
    }
  });

  // muted notification
  socket.on('muted', (seconds) => {
    alert(`You are muted for ${seconds} seconds.`);
  });

  // kicked notification
  socket.on('kicked', (reason) => {
    alert(reason || 'You were kicked by admin');
    // force reload to drop out
    window.location.reload();
  });

  // reports update (admin)
  socket.on('reports-update', (arr) => {
    if (myRole !== 'admin') return;
    if (!arr || !arr.length) return alert('No reports');
    let s = 'Reports:\\n';
    arr.forEach((r,i) => {
      s += `${i+1}. ${r.reportedUsername} reported by ${r.bySocketId.slice(0,6)} at ${new Date(r.time).toLocaleTimeString()} - note: ${r.note}\\n`;
    });
    alert(s);
  });

  // admin notifications (server -> only admin sees)
  socket.on('admin-notify', (txt) => {
    if (myRole === 'admin') alert('Admin notice: ' + txt);
  });

  // role update (server informs if you are admin)
  socket.on('role', ({ isAdmin }) => {
    myRole = isAdmin ? 'admin' : 'user';
    adminPanel.style.display = myRole === 'admin' ? 'block' : 'none';
    adminToggleBtn.style.display = myRole === 'admin' ? 'none' : 'block';
  });

  // update user list
  socket.on('users-update', (list) => {
    usersList.innerHTML = '';
    (list || []).forEach(u => {
      const li = document.createElement('li');
      li.innerHTML = `<div class="user-dot"></div><span>${u.name} · ${u.id.slice(0,6)}</span>`;
      usersList.appendChild(li);
    });
  });

  // report result ack
  socket.on('report-result', (res) => {
    if (res && res.ok) alert('Report submitted');
    else alert(res.error || 'Report failed');
  });

  // -----------------------
  // Form & UI interactions
  // -----------------------

  // Submit a normal message
  msgForm.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const text = msgInput.value && msgInput.value.trim();
    if (!text) return;
    socket.emit('send-message', { text });
    msgInput.value = '';
  });

  // Create room
  createRoomBtn.addEventListener('click', () => {
    let n = prompt('Enter max users for this room (5 - 50)', '10');
    if (n === null) return;
    n = parseInt(n);
    if (!n || isNaN(n)) return alert('Enter a valid number');
    socket.emit('create-room', { maxUsers: n }, (resp) => {
      if (resp && resp.ok) {
        alert('Room created: ' + resp.code + ' (max ' + resp.maxUsers + ')');
      } else {
        alert('Failed to create room');
      }
    });
  });

  // Join by code
  joinRoomBtn.addEventListener('click', () => {
    const code = prompt('Enter 10-digit room code:');
    if (!code) return;
    socket.emit('join-room', { code }, (resp) => {
      if (!resp.ok) return alert(resp.error || 'Could not join');
      alert('Joined room: ' + resp.room);
      currentRoom = resp.room || 'global';
    });
  });

  // Leave room back to global
  leaveRoomBtn.addEventListener('click', () => {
    socket.emit('leave-room');
    alert('Left room, back to global');
    currentRoom = 'global';
  });

  // Admin toggle to show panel (non-authenticated toggle; server determines actual rights)
  adminToggleBtn.addEventListener('click', () => {
    adminPanel.style.display = adminPanel.style.display === 'none' ? 'block' : 'none';
  });

  // Admin login
  adminLoginBtn.addEventListener('click', () => {
    const pass = adminPassInput.value && adminPassInput.value.trim();
    if (!pass) return alert('Enter admin password');
    socket.emit('admin-login', { pass }, (resp) => {
      if (resp && resp.ok) {
        myRole = 'admin';
        adminPanel.style.display = 'block';
        adminToggleBtn.style.display = 'none';
        alert('Admin access granted');
      } else {
        alert('Admin login failed');
      }
    });
  });

  // View reports (server will respond by emitting 'reports-update' to admin sockets)
  viewReportsBtn.addEventListener('click', () => {
    // server already sends reports to admin on events; this can trigger if needed
    socket.emit('request-reports'); // optional hook handled on server if you add it
  });

  // Kick by username
  kickBtn.addEventListener('click', () => {
    if (myRole !== 'admin') return alert('Admin only');
    const target = targetUsernameInput.value && targetUsernameInput.value.trim();
    if (!target) return alert('Enter target username');
    socket.emit('admin-action', { action: 'kick', targetName: target }, (resp) => {
      if (resp && resp.ok) alert('User kicked');
      else alert(resp.error || 'Kick failed');
    });
  });

  // Mute by username
  muteBtn.addEventListener('click', () => {
    if (myRole !== 'admin') return alert('Admin only');
    const target = targetUsernameInput.value && targetUsernameInput.value.trim();
    const seconds = parseInt(muteSecondsInput.value && muteSecondsInput.value.trim()) || 30;
    if (!target) return alert('Enter target username');
    socket.emit('admin-action', { action: 'mute', targetName: target, seconds }, (resp) => {
      if (resp && resp.ok) alert('User muted for ' + seconds + 's');
      else alert(resp.error || 'Mute failed');
    });
  });

  // Unmute by username
  unmuteBtn.addEventListener('click', () => {
    if (myRole !== 'admin') return alert('Admin only');
    const target = targetUsernameInput.value && targetUsernameInput.value.trim();
    if (!target) return alert('Enter target username');
    socket.emit('admin-action', { action: 'unmute', targetName: target }, (resp) => {
      if (resp && resp.ok) alert('User unmuted');
      else alert(resp.error || 'Unmute failed');
    });
  });

  // Broadcast (admin)
  broadcastBtn.addEventListener('click', () => {
    if (myRole !== 'admin') return alert('Admin only');
    const text = prompt('Broadcast message to everyone:');
    if (!text) return;
    socket.emit('admin-action', { action: 'broadcast', text }, (resp) => {
      if (resp && resp.ok) alert('Broadcast sent');
      else alert('Broadcast failed');
    });
  });

  // Clear global
  clearGlobalBtn.addEventListener('click', () => {
    if (myRole !== 'admin') return alert('Admin only');
    if (!confirm('Clear all global chat displays for everyone?')) return;
    socket.emit('admin-action', { action: 'clear-global' }, (resp) => {
      if (resp && resp.ok) {
        chat.innerHTML = '';
        alert('Global cleared');
      } else {
        alert(resp.error || 'Clear failed');
      }
    });
  });

  // Report result
  socket.on('report-result', (res) => {
    if (res && res.ok) alert('Report submitted');
    else alert(res.error || 'Report failed');
  });

  // Optional: server can send 'admin-ready' when an admin logs in
  socket.on('admin-ready', (payload) => {
    // payload may contain room list, stats, etc.
    // we keep it simple: maybe show an admin notify
    if (payload) console.log('Admin ready:', payload);
  });

  // Handle 'kicked' event anywhere (some servers may send it)
  socket.on('kicked', (msg) => {
    alert(msg || 'You were kicked');
    window.location.reload();
  });

  // Safety: If server asks client to set username again, the handler above will prompt.
  // End of client IIFE
})();
