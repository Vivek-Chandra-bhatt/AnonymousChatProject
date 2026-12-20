(function () {
  const socket = io();
  const $ = (selector) => document.querySelector(selector);
  const chat = $('#chat');
  const msgForm = $('#msgForm');
  const msgInput = $('#msgInput');
  const identityModal = $('#identityModal');
  const roomModal = $('#roomModal');
  const landingScreen = $('#landingScreen');
  const chatView = $('#chatView');
  const connectionState = $('#connectionState');
  const characterCount = $('#characterCount');
  const onlineCount = $('#onlineCount');
  const typingLine = $('#typingLine');
  const noticeStrip = $('#noticeStrip');
  const noticeText = $('#noticeText');

  let myName = '';
  let currentRoom = 'global';
  let ownedRoom = '';
  let hasJoined = false;
  let typingTimeout;
  const sparks = [
    'What small thing made you smile today?',
    'What are you looking forward to?',
    'What is a song you cannot stop replaying?'
  ];

  function randomName() {
    const first = ['mellow', 'cosmic', 'quiet', 'golden', 'kind', 'midnight', 'soft', 'sunny'];
    const second = ['otter', 'comet', 'willow', 'cloud', 'sparrow', 'fern', 'fox', 'moon'];
    return `${first[Math.floor(Math.random() * first.length)]}-${second[Math.floor(Math.random() * second.length)]}`;
  }

  function setConnection(connected) {
    connectionState.classList.toggle('connected', connected);
    connectionState.innerHTML = `<i></i> ${connected ? 'Live now' : 'Reconnecting'}`;
  }

  function applyTheme(theme) {
    const isLight = theme === 'light';
    document.body.dataset.theme = isLight ? 'light' : 'dark';
    $('#themeIcon').textContent = isLight ? '☾' : '☼';
    $('#themeToggle').setAttribute('aria-label', `Switch to ${isLight ? 'night' : 'day'} theme`);
    document.querySelector('meta[name="theme-color"]').content = isLight ? '#f5f2ff' : '#111022';
    try { localStorage.setItem('hush-theme', isLight ? 'light' : 'dark'); } catch {}
  }

  function updateRoom(room) {
    currentRoom = room || 'global';
    if (currentRoom === 'global') ownedRoom = '';
    $('#roomName').textContent = currentRoom === 'global' ? 'The lounge' : 'Private room';
    $('#roomBtn').textContent = currentRoom === 'global' ? 'Private room' : 'Room options';
    $('#roomCreated').hidden = currentRoom !== ownedRoom;
    $('#leaveRoomBtn').hidden = currentRoom === 'global';
  }

  function showNotice(text) {
    noticeText.textContent = text;
    noticeStrip.hidden = false;
  }

  function clearWelcome() {
    const welcome = $('#welcomeMessage');
    if (welcome?.isConnected) welcome.remove();
  }

  function renderSystem(payload) {
    clearWelcome();
    const element = document.createElement('p');
    element.className = 'system-message';
    element.textContent = payload.text || payload;
    chat.append(element);
    chat.scrollTop = chat.scrollHeight;
  }

  function renderMessage(message) {
    clearWelcome();
    const nearBottom = chat.scrollTop + chat.clientHeight + 100 >= chat.scrollHeight;
    const article = document.createElement('article');
    const mine = message.id === socket.id;
    article.className = `message${mine ? ' mine' : ''}`;

    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.textContent = (message.name || 'h').slice(0, 2).toUpperCase();

    const content = document.createElement('div');
    content.className = 'message-content';
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const name = document.createElement('span');
    name.className = 'message-name';
    name.textContent = mine ? 'You' : message.name || 'Guest';
    const time = document.createElement('time');
    time.textContent = new Date(message.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    meta.append(name, time);

    const bubble = document.createElement('div');
    bubble.className = 'message-bubble';
    bubble.textContent = message.text || '';
    content.append(meta, bubble);
    article.append(avatar, content);
    chat.append(article);

    while (chat.querySelectorAll('.message, .system-message').length > 80) {
      chat.querySelector('.message, .system-message')?.remove();
    }
    if (nearBottom) chat.scrollTop = chat.scrollHeight;
  }

  function renderSparks() {
    const list = $('#sparkList');
    sparks.forEach((spark) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = spark;
      button.addEventListener('click', () => {
        msgInput.value = spark;
        msgInput.focus();
        msgInput.dispatchEvent(new Event('input'));
      });
      list.append(button);
    });
  }

  function setTyping(users) {
    const others = (users || []).filter((name) => name !== myName);
    typingLine.textContent = others.length
      ? `${others.slice(0, 2).join(' and ')} ${others.length === 1 ? 'is' : 'are'} typing…`
      : '';
  }

  renderSparks();
  try { applyTheme(localStorage.getItem('hush-theme') || 'dark'); } catch { applyTheme('dark'); }

  socket.on('connect', () => setConnection(true));
  socket.on('disconnect', () => setConnection(false));
  socket.on('request-username', () => {
    // Rejoin with the temporary nickname after a connection drop.
    if (hasJoined && myName) socket.emit('set-username', myName);
  });
  socket.on('message', renderMessage);
  socket.on('system', renderSystem);
  socket.on('room-state', ({ room, count }) => {
    updateRoom(room);
    onlineCount.textContent = `${count || 0} ${(count || 0) === 1 ? 'person' : 'people'} here`;
  });
  socket.on('users-update', (users) => {
    onlineCount.textContent = `${users.length} ${users.length === 1 ? 'person' : 'people'} here`;
  });
  socket.on('typing-update', setTyping);
  socket.on('muted', (seconds) => showNotice(`Slow down a little — try again in ${seconds} seconds.`));
  socket.on('unmuted', () => showNotice('You can send messages again.'));

  $('#startChatBtn').addEventListener('click', () => {
    if (!identityModal.open) identityModal.showModal();
  });

  $('#identityForm').addEventListener('submit', (event) => {
    event.preventDefault();
    myName = $('#nameInput').value.trim() || randomName();
    hasJoined = true;
    socket.emit('set-username', myName);
    identityModal.close();
    landingScreen.hidden = true;
    chatView.hidden = false;
    msgInput.focus();
  });

  $('#randomNameBtn').addEventListener('click', () => {
    $('#nameInput').value = randomName();
    $('#nameInput').focus();
  });

  $('#themeToggle').addEventListener('click', () => {
    applyTheme(document.body.dataset.theme === 'dark' ? 'light' : 'dark');
  });

  $('#backHomeBtn').addEventListener('click', () => {
    hasJoined = false;
    socket.disconnect();
    window.location.reload();
  });

  $('#roomBtn').addEventListener('click', () => roomModal.showModal());
  $('#dismissNoticeBtn').addEventListener('click', () => { noticeStrip.hidden = true; });
  document.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', () => $(`#${button.dataset.closeModal}`).close());
  });

  $('#createTab').addEventListener('click', () => {
    $('#createTab').classList.add('active');
    $('#joinTab').classList.remove('active');
    $('#createTab').setAttribute('aria-selected', 'true');
    $('#joinTab').setAttribute('aria-selected', 'false');
    $('#createRoomPanel').hidden = false;
    $('#joinRoomPanel').hidden = true;
  });

  $('#joinTab').addEventListener('click', () => {
    $('#joinTab').classList.add('active');
    $('#createTab').classList.remove('active');
    $('#joinTab').setAttribute('aria-selected', 'true');
    $('#createTab').setAttribute('aria-selected', 'false');
    $('#joinRoomPanel').hidden = false;
    $('#createRoomPanel').hidden = true;
    $('#roomCodeInput').focus();
  });

  $('#createRoomBtn').addEventListener('click', () => {
    socket.emit('create-room', { maxUsers: Number($('#roomSize').value) }, (result) => {
      if (!result?.ok) return showNotice('That room could not be created. Please try again.');
      ownedRoom = result.code;
      $('#createdRoomCode').textContent = result.code;
      updateRoom(result.code);
      showNotice('Your private room is ready. Share its code with people you trust.');
    });
  });

  $('#roomCodeInput').addEventListener('input', (event) => {
    event.target.value = event.target.value.replace(/\D/g, '').slice(0, 5);
  });

  $('#joinRoomBtn').addEventListener('click', () => {
    const code = $('#roomCodeInput').value.trim();
    if (!/^\d{5}$/.test(code)) return showNotice('Enter a valid five-digit room code.');
    socket.emit('join-room', { code }, (result) => {
      if (!result?.ok) return showNotice(result?.error || 'We could not find that room.');
      updateRoom(result.room);
      roomModal.close();
      showNotice('You joined a private room.');
    });
  });

  $('#leaveRoomBtn').addEventListener('click', () => {
    socket.emit('leave-room');
    updateRoom('global');
    roomModal.close();
    showNotice('You’re back in the lounge.');
  });

  $('#copyRoomCodeBtn').addEventListener('click', async () => {
    const code = $('#createdRoomCode').textContent;
    try {
      await navigator.clipboard.writeText(code);
      $('#copyRoomCodeBtn').textContent = 'Copied';
      setTimeout(() => { $('#copyRoomCodeBtn').textContent = 'Copy'; }, 1400);
    } catch {
      showNotice(`Room code: ${code}`);
    }
  });

  msgInput.addEventListener('input', () => {
    characterCount.textContent = `${msgInput.value.length} / 500`;
    msgInput.style.height = 'auto';
    msgInput.style.height = `${Math.min(msgInput.scrollHeight, 120)}px`;
    socket.emit('typing', { active: msgInput.value.trim().length > 0 });
    clearTimeout(typingTimeout);
    typingTimeout = setTimeout(() => socket.emit('typing', { active: false }), 1200);
  });

  document.querySelectorAll('.quick-reactions button').forEach((button) => {
    button.addEventListener('click', () => {
      msgInput.value += button.dataset.emoji;
      msgInput.focus();
      msgInput.dispatchEvent(new Event('input'));
    });
  });

  msgInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      msgForm.requestSubmit();
    }
  });

  msgForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = msgInput.value.trim();
    if (!text) return;
    socket.emit('send-message', { text });
    msgInput.value = '';
    msgInput.dispatchEvent(new Event('input'));
    socket.emit('typing', { active: false });
  });
})();
