// Client-side for improved UI + anonymous labels + colors + basic sanitization

const socket = io();

const chat = document.getElementById('chat');
const form = document.getElementById('msgForm');
const input = document.getElementById('msgInput');
const usersList = document.getElementById('usersList');
const clearBtn = document.getElementById('clearBtn');

function timeString(ts){
  const d = new Date(ts);
  return d.toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
}
function safeText(t){
  // simple sanitize: create text node -> avoids HTML injection
  const div = document.createElement('div');
  div.textContent = t;
  return div.innerHTML;
}

function appendSystem(text, ts){
  const el = document.createElement('div');
  el.className = 'system';
  el.innerHTML = `<span>${safeText(text)} <span class="msg-time">· ${timeString(ts)}</span></span>`;
  chat.appendChild(el);
  chat.scrollTop = chat.scrollHeight;
}

function appendMessage(payload){
  // payload: { from, color, text, time }
  const item = document.createElement('div');
  item.className = 'msg';

  const avatar = document.createElement('div');
  avatar.className = 'avatar';
  avatar.style.background = payload.color || '#999';
  avatar.textContent = (payload.from || 'U').slice(0,2).toUpperCase();

  const body = document.createElement('div');
  body.className = 'msg-body';

  const head = document.createElement('div');
  head.className = 'msg-head';
  const name = document.createElement('div');
  name.className = 'msg-name';
  name.textContent = payload.from || 'User';
  const time = document.createElement('div');
  time.className = 'msg-time';
  time.textContent = timeString(payload.time);

  head.appendChild(name);
  head.appendChild(time);

  const txt = document.createElement('div');
  txt.className = 'msg-text';
  txt.innerHTML = safeText(payload.text);

  body.appendChild(head);
  body.appendChild(txt);

  item.appendChild(avatar);
  item.appendChild(body);

  chat.appendChild(item);
  chat.scrollTop = chat.scrollHeight;
}

// socket events
socket.on('connect', () => {
  appendSystem('Connected to server', Date.now());
});

socket.on('disconnect', () => {
  appendSystem('Disconnected from server', Date.now());
});

socket.on('system', payload => {
  if (!payload || !payload.text) return;
  appendSystem(payload.text, payload.time || Date.now());
});

socket.on('chat message', payload => {
  appendMessage(payload);
});

socket.on('users', list => {
  usersList.innerHTML = '';
  (list || []).forEach(u => {
    const li = document.createElement('li');
    const dot = document.createElement('div');
    dot.className = 'user-dot';
    dot.style.background = u.color || '#888';
    const span = document.createElement('div');
    span.textContent = u.name;
    li.appendChild(dot);
    li.appendChild(span);
    usersList.appendChild(li);
  });
});

// form submit
form.addEventListener('submit', e => {
  e.preventDefault();
  const val = input.value.trim();
  if (!val) return;
  // send to server
  socket.emit('chat message', val);
  input.value = '';
});

// clear local messages
clearBtn.addEventListener('click', () => {
  chat.innerHTML = '';
  appendSystem('Local view cleared', Date.now());
});
