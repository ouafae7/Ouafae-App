'use strict';
const $ = (s) => document.querySelector(s);
const DEFAULT_SETTINGS = { fontSize:'small', bold:true, theme:'pink', ringtone:'classic',
  autoplay:true, voiceGuide:true, vibration:true, notifications:false, acceptRequests:true };
let token = localStorage.getItem('wafaa_token') || '';
let me = null, settings = { ...DEFAULT_SETTINGS };
let state = { friends:[], incoming:[], outgoing:[], blocked:[] };
let selectedFriend = null, chatFriend = null, ws = null, wsRetry = 0;
let playedVoices = new Set(JSON.parse(localStorage.getItem('wafaa_played') || '[]'));
let voiceQueue = [], currentVoice = null, bannerFrom = null;
let ringCtx = null, ringTimer = null, incomingRingFrom = null, outgoingRingTo = null;

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden');
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), 3500);
}
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts,
    headers: { 'Content-Type':'application/json', ...(token ? { Authorization:'Bearer ' + token } : {}), ...(opts.headers||{}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'وقع مشكل، عاود المحاولة');
  return data;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const vibrate = (p) => { if (settings.vibration && navigator.vibrate) navigator.vibrate(p); };
function notify(title, body) {
  if (settings.notifications && 'Notification' in window && Notification.permission === 'granted' && document.hidden)
    new Notification(title, { body, icon:'/icon.svg' });
}

// ---------- settings ----------
function applySettings() {
  document.body.className = `theme-${settings.theme} font-${settings.fontSize}` + (settings.bold ? '' : ' not-bold');
  $('#setFontSize').value = settings.fontSize; $('#setBold').checked = settings.bold;
  $('#setTheme').value = settings.theme; $('#setRingtone').value = settings.ringtone;
  $('#setAutoplay').checked = settings.autoplay; $('#setVoiceGuide').checked = settings.voiceGuide !== false; $('#setVibration').checked = settings.vibration;
  $('#setNotifications').checked = settings.notifications;
  $('#setAcceptRequests').checked = settings.acceptRequests;
}
let saveTimer = null;
function saveSettings() {
  applySettings();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api('/api/me', { method:'POST', body: JSON.stringify({ settings }) }).catch(()=>{}), 400);
}

// ---------- state / rendering ----------
async function refreshState() {
  state = await api('/api/state');
  me = state.user;
  settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
  if (!localStorage.getItem('wafaa_font_small_v4')) {
    localStorage.setItem('wafaa_font_small_v4', '1');
    if (settings.fontSize !== 'small') { settings.fontSize = 'small'; saveSettings(); }
  }
  applySettings(); renderAll();
  if (me && !welcomeDone) {
    welcomeDone = true;
    welcomePending = `مرحبا بيك ${me.name}`;
    if (navigator.userActivation && navigator.userActivation.hasBeenActive) {
      guideSpeak(welcomePending); welcomePending = '';
    }
  }
}
function friendRow(f, withActions = true) {
  const u = f.user;
  return `<div class="friend-row">
    <div class="avatar">${esc(u.name.slice(0,1))}</div>
    <div class="friend-info"><div>${esc(u.name)}</div>
    <div class="${f.online ? 'online' : 'offline'}">${f.online ? '🟢 متصل الآن' : 'غير متصل'}</div></div>
    ${withActions ? `<button class="btn ring-btn" data-ring="${u.id}">📞 صوني</button>
    <button class="btn" data-chat="${u.id}">💬 محادثة</button>
    <button class="btn" data-talk="${u.id}">🎙️ صوت</button>` : ''}
  </div>`;
}
function renderAll() {
  $('#myCode').textContent = me.code;
  $('#setName').value = me.name;
  const req = $('#requestsBox');
  req.classList.toggle('hidden', state.incoming.length === 0);
  $('#requestsList').innerHTML = state.incoming.map((f) => `<div class="friend-row">
    <div class="avatar">${esc(f.user.name.slice(0,1))}</div>
    <div class="friend-info">${esc(f.user.name)}<div class="offline">بغا يولي صديقك</div></div>
    <button class="btn primary" data-accept="${f.friendshipId}">قبل</button>
    <button class="btn danger" data-decline="${f.friendshipId}">رفض</button></div>`).join('');
  $('#friendsList').innerHTML = state.friends.map((f) => friendRow(f)).join('');
  $('#noFriends').classList.toggle('hidden', state.friends.length > 0);
  $('#chatFriendsList').innerHTML = state.friends.length
    ? state.friends.map((f) => friendRow(f)).join('')
    : '<p class="note">مازال ما عندك أصدقاء.</p>';
  $('#outgoingBox').innerHTML = state.outgoing.length
    ? '<h3>طلبات صيفطتيها</h3>' + state.outgoing.map((f) =>
      `<div class="friend-row"><div class="friend-info">${esc(f.user.name)}</div><span class="offline">كنتسنى الجواب…</span></div>`).join('')
    : '';
  $('#blockedList').innerHTML = state.blocked.length
    ? state.blocked.map((u) => `<div class="friend-row"><div class="friend-info">${esc(u.name)}</div>
      <button class="btn" data-unblock="${u.id}">فك الحظر</button></div>`).join('')
    : '<p class="note">ما كاين حتى واحد محظور.</p>';
  if (selectedFriend && !state.friends.some((f) => f.user.id === selectedFriend.id)) selectTalkFriend(null);
  if (chatFriend && !state.friends.some((f) => f.user.id === chatFriend.id)) {
    chatFriend = null; $('#chatBox').classList.add('hidden');
  }
}
function selectTalkFriend(user) {
  selectedFriend = user;
  $('#talkBtn').disabled = !user;
  $('#talkTargetLabel').textContent = user
    ? `غادي تصيفط صوتك لـ ${user.name}` : 'ختار صديق من الفوق باش تصيفط ليه صوتك';
}
function findFriend(uid) { return state.friends.find((f) => f.user.id === uid)?.user || null; }

// ---------- tabs ----------
document.querySelectorAll('.nav-btn').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
const TAB_NAMES = { home:'الرئيسية', chat:'المحادثات', code:'الكود', settings:'الإعدادات', private:'محادثتك الخاصة' };
function showTab(name, silent = false) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.add('hidden'));
  $('#tab-' + name).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (!silent && TAB_NAMES[name]) guideSpeak(TAB_NAMES[name], true);
}

// ---------- chat ----------
async function openChat(user) {
  chatFriend = user; showTab('chat', true); guideSpeak(`محادثة مع ${user.name}`);
  $('#chatBox').classList.remove('hidden');
  $('#chatTitle').textContent = user.name;
  const { messages } = await api('/api/messages/' + user.id);
  $('#messages').innerHTML = messages.map(msgHtml).join('') || '<p class="note">بداو المحادثة 👋</p>';
  scrollMessages();
}
function msgHtml(m) {
  const time = new Date(m.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
  const inner = m.type === 'voice'
    ? `<audio controls preload="none" src="${m.audioUrl}?token=${encodeURIComponent(token)}"></audio>`
    : `<span class="msg-text">${esc(m.text)}</span><button class="speak-btn" title="اسمع الرسالة" aria-label="اسمع الرسالة">🔊</button>`;
  return `<div class="bubble ${m.fromId === me.id ? 'mine' : ''}" data-mid="${m.id}">${inner}<span class="time">${time}</span></div>`;
}
function appendMessage(m) {
  if (!chatFriend || (m.fromId !== chatFriend.id && m.toId !== chatFriend.id)) return;
  if (document.querySelector(`[data-mid="${m.id}"]`)) return;
  const box = $('#messages');
  if (box.querySelector('.note')) box.innerHTML = '';
  box.insertAdjacentHTML('beforeend', msgHtml(m)); scrollMessages();
}
function scrollMessages() { const b = $('#messages'); b.scrollTop = b.scrollHeight; }
$('#sendMsgBtn').addEventListener('click', sendText);
$('#msgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendText(); });
async function sendText() {
  const text = $('#msgInput').value.trim();
  if (!text || !chatFriend) return;
  try {
    const { message } = await api('/api/messages', { method:'POST',
      body: JSON.stringify({ toId: chatFriend.id, text }) });
    $('#msgInput').value = ''; appendMessage(message);
  } catch (e) { toast(e.message); }
}
$('#chatRingBtn').addEventListener('click', () => chatFriend && startRing(chatFriend));
$('#chatBlockBtn').addEventListener('click', async () => {
  if (!chatFriend || !confirm(`تبغي تبلوكي ${chatFriend.name}؟`)) return;
  await api('/api/block', { method:'POST', body: JSON.stringify({ userId: chatFriend.id }) });
  toast('تم الحظر 🚫'); chatFriend = null; $('#chatBox').classList.add('hidden'); refreshState();
});

// ---------- press to talk ----------
function setupTalkButton(btn, getTarget, onSend) {
  let recorder = null, chunks = [], startedAt = 0, stream = null;
  const start = async (e) => {
    e.preventDefault();
    const target = getTarget();
    if (!target) return toast('ختار صديق أولاً');
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunks = []; recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (ev) => chunks.push(ev.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        btn.classList.remove('recording'); btn.textContent = btn.dataset.label;
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 800) return toast('المقطع قصير بزاف، عاود');
        const base64 = await blobToBase64(blob);
        const payload = { audioBase64: base64, mime: blob.type,
          duration: (Date.now() - startedAt) / 1000 };
        try {
          if (onSend) await onSend(payload);
          else {
            const { message } = await api('/api/voice', { method:'POST',
              body: JSON.stringify({ toId: target.id, ...payload }) });
            appendMessage(message);
          }
          toast('تصيفط الصوت ✅');
        } catch (err) { toast(err.message); }
      };
      startedAt = Date.now(); recorder.start();
      btn.classList.add('recording'); btn.textContent = btn.classList.contains('wa-round-btn') ? '🔴' : '🔴 كتسجل… حيد صبعك باش تصيفط';
      vibrate(60);
    } catch { toast('خاصك تعطي إذن الميكروفون 🎙️'); }
  };
  const stop = (e) => { e.preventDefault(); if (recorder && recorder.state === 'recording') recorder.stop(); };
  btn.dataset.label = btn.textContent;
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', stop);
  btn.addEventListener('pointercancel', stop);
  btn.addEventListener('pointerleave', stop);
}
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject; r.readAsDataURL(blob);
  });
}
setupTalkButton($('#talkBtn'), () => selectedFriend);
setupTalkButton($('#chatTalkBtn'), () => chatFriend);

// ---------- voice autoplay queue ----------
function onIncomingVoice(message, from) {
  appendMessage(message);
  if (!settings.autoplay) guideSpeak(`مقطع صوتي من ${from.name}`);
  notify('🎙️ مقطع صوتي جديد', `${from.name} صيفط ليك صوت`);
  if (!settings.autoplay) return;
  if (playedVoices.has(message.id)) return;
  if (Date.now() - message.createdAt > 5 * 60 * 1000) return; // ما نعاودوش القدام
  voiceQueue.push({ message, from });
  playNextVoice();
}
function markPlayed(id) {
  playedVoices.add(id);
  localStorage.setItem('wafaa_played', JSON.stringify([...playedVoices].slice(-200)));
}
function playNextVoice() {
  if (currentVoice || !voiceQueue.length) return;
  const { message, from } = voiceQueue.shift();
  bannerFrom = from;
  $('#voiceBannerText').textContent = `🎙️ صوت من ${from.name}`;
  $('#voiceListenBtn').classList.add('hidden');
  $('#voiceBanner').classList.remove('hidden');
  vibrate([120, 60, 120]);
  const audio = new Audio(`${message.audioUrl}?token=${encodeURIComponent(token)}`);
  currentVoice = audio;
  const done = () => { markPlayed(message.id); currentVoice = null;
    $('#voiceBanner').classList.add('hidden'); playNextVoice(); };
  audio.onended = done; audio.onerror = done;
  audio.play().catch(() => {
    // المتصفح منع التشغيل التلقائي قبل أول ضغطة
    $('#voiceListenBtn').classList.remove('hidden');
    $('#voiceListenBtn').onclick = () => { $('#voiceListenBtn').classList.add('hidden'); audio.play().catch(done); };
  });
}
$('#voiceStopBtn').addEventListener('click', () => {
  if (currentVoice) { currentVoice.pause(); currentVoice.onended?.(); }
});
$('#voiceOpenBtn').addEventListener('click', () => { if (bannerFrom) openChat(bannerFrom); });

// ---------- ring ----------
function ringSound(start) {
  stopRingSound();
  if (!start) return;
  try {
    ringCtx = ringCtx || new (window.AudioContext || window.webkitAudioContext)();
    const freqs = { classic:[880, 660], soft:[523, 659], alarm:[1200, 900] }[settings.ringtone] || [880, 660];
    let i = 0;
    const beep = () => {
      const o = ringCtx.createOscillator(), g = ringCtx.createGain();
      o.frequency.value = freqs[i++ % freqs.length]; o.type = 'sine';
      g.gain.setValueAtTime(0.25, ringCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ringCtx.currentTime + 0.45);
      o.connect(g).connect(ringCtx.destination); o.start(); o.stop(ringCtx.currentTime + 0.5);
    };
    beep(); ringTimer = setInterval(beep, 700);
  } catch {}
}
function stopRingSound() { if (ringTimer) { clearInterval(ringTimer); ringTimer = null; } navigator.vibrate?.(0); }
function showRingOverlay(title, sub, mode) {
  $('#ringTitle').textContent = title; $('#ringSub').textContent = sub;
  $('#ringAnswerBtn').classList.toggle('hidden', mode !== 'incoming');
  $('#ringDeclineBtn').classList.toggle('hidden', mode !== 'incoming');
  $('#ringCancelBtn').classList.toggle('hidden', mode !== 'outgoing');
  $('#ringOverlay').classList.remove('hidden');
}
function hideRing() { $('#ringOverlay').classList.add('hidden'); stopRingSound(); incomingRingFrom = null; outgoingRingTo = null; }
function startRing(user) {
  if (!ws || ws.readyState !== 1) return toast('الاتصال مقطوع، تسنى شوية');
  outgoingRingTo = user;
  ws.send(JSON.stringify({ type:'ring', toId: user.id }));
  showRingOverlay(`كنصوني على ${user.name}…`, 'كنتسنى الجواب 📞', 'outgoing');
  ringSound(true);
  setTimeout(() => { if (outgoingRingTo) { hideRing(); toast('ما جاوبش، عاود من بعد'); } }, 45000);
}
$('#ringCancelBtn').addEventListener('click', () => {
  if (outgoingRingTo) ws?.send(JSON.stringify({ type:'ring-cancel', toId: outgoingRingTo.id }));
  hideRing();
});
$('#ringAnswerBtn').addEventListener('click', () => {
  const from = incomingRingFrom; hideRing();
  if (from) { ws?.send(JSON.stringify({ type:'ring-answer', toId: from.id })); openChat(from); }
});
$('#ringDeclineBtn').addEventListener('click', () => {
  if (incomingRingFrom) ws?.send(JSON.stringify({ type:'ring-decline', toId: incomingRingFrom.id }));
  hideRing();
});

// ---------- websocket ----------
function connectWs() {
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?token=${encodeURIComponent(token)}`);
  ws.onopen = () => { wsRetry = 0; $('#connDot').classList.add('on'); refreshState().catch(()=>{}); };
  ws.onclose = () => { $('#connDot').classList.remove('on');
    setTimeout(connectWs, Math.min(15000, 1000 * ++wsRetry)); };
  ws.onmessage = (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch { return; }
    if (m.type === 'friend-request') { guideSpeak(`طلب صداقة من ${m.from.name}`); toast(`طلب صداقة من ${m.from.name} 🌸`); notify('طلب صداقة', m.from.name); refreshState(); }
    else if (m.type === 'friend-accepted') { toast(`${m.from.name} قبل طلبك 🎉`); refreshState(); }
    else if (m.type === 'presence') {
      const f = state.friends.find((x) => x.user.id === m.userId);
      if (f) { f.online = m.online; renderAll(); }
    }
    else if (m.type === 'message') { appendMessage(m.message); guideSpeak(`رسالة جديدة من ${m.from.name}` + (settings.autoplay && m.message.text ? `. ${m.message.text}` : '')); toast(`💬 ${m.from.name}: ${m.message.text}`); notify(m.from.name, m.message.text); }
    else if (m.type === 'voice') onIncomingVoice(m.message, m.from);
    else if (m.type === 'ring') {
      incomingRingFrom = m.from;
      showRingOverlay(`${m.from.name} كيصوني عليك 📞`, 'جاوب ولا رفض', 'incoming');
      ringSound(true); vibrate([400, 200, 400, 200, 400]);
      notify('📞 تصوينة', `${m.from.name} كيصوني عليك`);
      setTimeout(() => { if (incomingRingFrom) hideRing(); }, 45000);
    }
    else if (m.type === 'ring-answer') { const u = outgoingRingTo; hideRing(); toast('جاوبك 🎉'); if (u) openChat(u); }
    else if (m.type === 'ring-decline') { hideRing(); toast('رفض التصوينة'); }
    else if (m.type === 'ring-cancel') { hideRing(); toast('قطع التصوينة'); }
    else if (m.type === 'ring-status' && !m.delivered) toast('صاحبك ما حالش التطبيق دابا، التصوينة ما وصلاتوش');
    else if (m.type === 'ring-error') { hideRing(); toast(m.error); }
  };
}

// ---------- global click delegation ----------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.ring) startRing(findFriend(b.dataset.ring));
    else if (b.dataset.chat) openChat(findFriend(b.dataset.chat));
    else if (b.dataset.talk) { selectTalkFriend(findFriend(b.dataset.talk)); showTab('home'); toast('اضغط مطولاً على الزر الكبير باش تهضر 🎙️'); }
    else if (b.dataset.accept) { await api(`/api/friends/${b.dataset.accept}/accept`, { method:'POST', body:'{}' }); toast('وليتو أصدقاء 🎉'); refreshState(); }
    else if (b.dataset.decline) { await api(`/api/friends/${b.dataset.decline}/decline`, { method:'POST', body:'{}' }); refreshState(); }
    else if (b.dataset.unblock) { await api('/api/unblock', { method:'POST', body: JSON.stringify({ userId: b.dataset.unblock }) }); toast('تفك الحظر'); refreshState(); }
  } catch (err) { toast(err.message); }
});

// ---------- code tab ----------
$('#addFriendBtn').addEventListener('click', async () => {
  const code = $('#friendCodeInput').value.trim();
  if (!code) return toast('دخل الكود ديال صاحبك');
  try {
    const r = await api('/api/friends/request', { method:'POST', body: JSON.stringify({ code }) });
    toast(`تصيفط الطلب لـ ${r.to.name} ✅`); $('#friendCodeInput').value = ''; refreshState();
  } catch (e) { toast(e.message); }
});
$('#shareCodeBtn').addEventListener('click', async () => {
  const text = `زيدني صديق في تطبيق تواصل وفاء، الكود ديالي: ${me.code}\n${location.origin}`;
  if (navigator.share) navigator.share({ title:'تواصل وفاء', text }).catch(()=>{});
  else { await navigator.clipboard.writeText(text).catch(()=>{}); toast('تنسخ الكود، صيفطو لصحابك 📋'); }
});
$('#scanBtn').addEventListener('click', async () => {
  if (!('BarcodeDetector' in window)) return toast('الكاميرا ما مدعوماش هنا، دخل الكود بالكتابة');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode:'environment' } });
    const video = $('#scanVideo'); video.srcObject = stream; video.classList.remove('hidden');
    await video.play();
    const detector = new BarcodeDetector({ formats: ['qr_code'] });
    const tick = async () => {
      if (!video.srcObject) return;
      const codes = await detector.detect(video).catch(() => []);
      if (codes.length) {
        $('#friendCodeInput').value = codes[0].rawValue.trim().toUpperCase();
        stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; video.classList.add('hidden');
        toast('تلقى الكود ✅ ضغط «صيفط طلب صداقة»');
        return;
      }
      requestAnimationFrame(tick);
    };
    tick();
  } catch { toast('خاصك تعطي إذن الكاميرا 📷'); }
});


// ---------- نطق الرسائل المكتوبة (اضغط على الرسالة باش تسمعها) ----------
let speakingText = '';
// الإيموجيات تنطق بأسمائها بالعربية
const EMOJI_NAMES = {
  '❤️':'قلب أحمر','❤':'قلب أحمر','💗':'قلب وردي','💖':'قلب يلمع','💕':'قلبين','💓':'قلب ينبض',
  '💔':'قلب مكسور','🧡':'قلب برتقالي','💛':'قلب أصفر','💚':'قلب أخضر','💙':'قلب أزرق','💜':'قلب بنفسجي',
  '🖤':'قلب أسود','🤍':'قلب أبيض','💋':'قبلة','😍':'وجه عاشق','🥰':'وجه فرحان بالحب','😘':'قبلة في الهواء',
  '😂':'ضحك','🤣':'ضحك بزاف','😊':'وجه مبتسم','😀':'وجه فرحان','😁':'ابتسامة كبيرة','🙂':'ابتسامة خفيفة',
  '😉':'غمزة','😎':'وجه بالنظارات','🤔':'وجه يفكر','😴':'وجه ناعس','🥱':'تثاؤب','😢':'وجه حزين','😭':'بكاء',
  '😡':'وجه غاضب','😱':'وجه خائف','🥺':'وجه يترجى','😳':'وجه محرج','🤗':'حضن','🙏':'دعاء وشكر',
  '👍':'مزيان','👎':'ماشي مزيان','👏':'تصفيق','🙌':'يدان مرفوعتان','💪':'قوة','✌️':'علامة النصر',
  '👋':'سلام باليد','🤝':'مصافحة','👌':'تمام','☝️':'إصبع يشير','👉':'يشير لليمين','👈':'يشير لليسار',
  '🔔':'جرس','🔕':'جرس صامت','📞':'تليفون','📱':'هاتف','🎙️':'ميكروفون','🎤':'ميكروفون','🔊':'صوت عالي',
  '🔇':'صامت','🎵':'موسيقى','🎶':'نغمات','🌹':'وردة','🌸':'زهرة','🌺':'وردة حمراء','🌻':'دوار الشمس',
  '🌙':'هلال','⭐':'نجمة','🌟':'نجمة تلمع','✨':'لمعان','☀️':'شمس','🌧️':'مطر','❄️':'ثلج','🔥':'نار',
  '🎉':'احتفال','🎂':'كعكة عيد ميلاد','🎁':'هدية','🏆':'كأس','🥇':'ميدالية ذهبية','✅':'صحيح','✔️':'صحيح',
  '❌':'خطأ','⚠️':'تحذير','🚫':'ممنوع','🔒':'قفل','🔓':'قفل مفتوح','🔑':'مفتاح','💬':'محادثة',
  '📷':'كاميرا','📸':'تصوير','🕋':'الكعبة','🕌':'مسجد','📿':'سبحة','🤲':'دعاء','☕':'قهوة','🍵':'أتاي',
  '🍎':'تفاحة','🍓':'فراولة','🍰':'حلوى','😋':'وجه يستمتع بالطعام','🐱':'قطة','🐶':'كلب','🦁':'أسد',
  '🐴':'حصان','🦋':'فراشة','🐦':'عصفور','👶':'طفل','👧':'بنت','👦':'ولد','👩':'امرأة','👨':'رجل',
  '👵':'جدة','👴':'جد','💐':'باقة ورد','🌿':'أوراق خضراء','🍀':'حظ سعيد','💯':'مائة في المائة','🆗':'حسنا'
};
function emojisToWords(text) {
  let out = String(text || '');
  for (const [e, name] of Object.entries(EMOJI_NAMES).sort((a, b) => b[0].length - a[0].length))
    out = out.split(e).join(' ' + name + ' ');
  // أي إيموجي آخر ما معروفش: نحيدوه باش ما يتعطلش النطق
  out = out.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F\u200D]/gu, ' ');
  return out.replace(/\s+/g, ' ').trim();
}

function pickArabicVoice() {
  const voices = speechSynthesis.getVoices();
  const ar = voices.filter((v) => /^ar([-_]|$)/i.test(v.lang));
  if (!ar.length) return null;
  const female = /(female|woman|salma|amina|layla|leila|nour|hoda|mariam|fatima|zira|amira|dalia)/i;
  return ar.find((v) => /^ar[-_]MA/i.test(v.lang) && female.test(v.name))
      || ar.find((v) => /^ar[-_]MA/i.test(v.lang))
      || ar.find((v) => female.test(v.name))
      || ar[0];
}
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => {};
function speakText(text) {
  text = emojisToWords(text);
  if (!text) return;
  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
    toast('🔊 النطق ما خدامش في هاد الجهاز، جرّب تفتح التطبيق في المتصفح');
    return;
  }
  if (speechSynthesis.speaking && speakingText === text) { // ضغطة ثانية = وقف
    speechSynthesis.cancel(); speakingText = ''; return;
  }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const voice = pickArabicVoice();
  if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'ar-MA';
  u.rate = 1.0; u.pitch = 1.05;
  speakingText = text;
  u.onend = u.onerror = () => { if (speakingText === text) speakingText = ''; };
  speechSynthesis.speak(u);
}

// ---------- الصوت المرشد: التطبيق كامل بالصوت ----------
let welcomeDone = false, welcomePending = '';
function guideSpeak(text, queue = false) {
  if (settings.voiceGuide === false) return;
  text = emojisToWords(text);
  if (!text || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') return;
  try {
    if (!queue) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voice = pickArabicVoice();
    if (voice) { u.voice = voice; u.lang = voice.lang; } else u.lang = 'ar-MA';
    u.rate = 1.0; u.pitch = 1.05;
    speechSynthesis.speak(u);
  } catch {}
}
// الترحيب كيبدا مع أول ضغطة إلا منع المتصفح الصوت قبلها
document.addEventListener('pointerdown', () => {
  if (welcomePending) { const w = welcomePending; welcomePending = ''; guideSpeak(w, true); }
}, { capture: true });

document.addEventListener('click', (e) => {
  const btn = e.target.closest('.speak-btn');
  const bubble = e.target.closest('.bubble');
  if (!bubble) return;
  if (!btn && e.target.closest('audio,button,a,input')) return; // ما نتدخلوش في الصوت/الأزرار
  const span = bubble.querySelector('.msg-text');
  if (span) speakText(span.textContent);
});

// ---------- settings wiring ----------
$('#saveNameBtn').addEventListener('click', async () => {
  try {
    const r = await api('/api/me', { method:'POST', body: JSON.stringify({ name: $('#setName').value }) });
    me = r.user; toast('تحفظ الاسم ✅');
  } catch (e) { toast(e.message); }
});
const bind = (id, key, parse = (el) => el.checked) =>
  $(id).addEventListener('change', (e) => { settings[key] = parse(e.target); saveSettings(); });
bind('#setFontSize', 'fontSize', (el) => el.value);
bind('#setBold', 'bold');
bind('#setTheme', 'theme', (el) => el.value);
bind('#setRingtone', 'ringtone', (el) => el.value);
bind('#setAutoplay', 'autoplay');
$('#setVoiceGuide').addEventListener('change', (e) => {
  settings.voiceGuide = e.target.checked; saveSettings();
  if (settings.voiceGuide) guideSpeak('الصوت المرشد خدام');
});
bind('#setVibration', 'vibration');
bind('#setAcceptRequests', 'acceptRequests');
$('#setNotifications').addEventListener('change', async (e) => {
  settings.notifications = e.target.checked;
  if (settings.notifications && 'Notification' in window) {
    const p = await Notification.requestPermission();
    if (p !== 'granted') { settings.notifications = false; toast('الإشعارات ما تسمحاتش'); }
  }
  saveSettings();
});
$('#resetSettingsBtn').addEventListener('click', () => {
  settings = { ...DEFAULT_SETTINGS }; saveSettings(); toast('رجعات الإعدادات كيف كانت ↩️');
});


// ---------- محادثة خاصة (غير بالكود السري) ----------
let privateToken = localStorage.getItem('wafaa_private_token') || '';
let privatePoll = null;
async function privateApi(path, opts = {}) {
  const res = await fetch(path, { ...opts,
    headers: { 'Content-Type':'application/json',
      ...(token ? { Authorization:'Bearer ' + token } : {}),
      ...(privateToken ? { 'x-private-token': privateToken } : {}),
      ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'وقع مشكل، عاود المحاولة');
  return data;
}
function privateUiState() {
  $('#privateOpenBtn').classList.toggle('hidden', !privateToken);
  $('#privateUnlockBox').classList.toggle('hidden', !!privateToken);
}
let privateSeenVoices = null;
function privateMsgHtml(m) {
  const time = new Date(m.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
  if (m.type === 'ring')
    return `<div class="bubble ring-bubble" data-pmid="${m.id}">🔔 رنيتي على Muse<span class="time">${time}</span></div>`;
  if (m.type === 'voice') {
    const src = `${m.audioUrl}?token=${encodeURIComponent(token)}&ptoken=${encodeURIComponent(privateToken)}`;
    const label = m.sender === 'wafaa' ? '🎙️ صوتك' : '🔊 صوت Muse';
    const cap = m.text ? `<div>${esc(m.text)}</div>` : '';
    return `<div class="bubble ${m.sender === 'wafaa' ? 'mine' : ''}" data-pmid="${m.id}"><span class="voice-label">${label}</span><audio controls preload="none" src="${src}"></audio>${cap}<span class="time">${time}</span></div>`;
  }
  return `<div class="bubble ${m.sender === 'wafaa' ? 'mine' : ''}" data-pmid="${m.id}"><span class="msg-text">${esc(m.text)}</span><button class="speak-btn" title="اسمع الرسالة" aria-label="اسمع الرسالة">🔊</button><span class="time">${time}</span></div>`;
}
async function refreshPrivateMessages() {
  if (!privateToken) return;
  try {
    const { messages } = await privateApi('/api/private/messages');
    // تشغيل تلقائي لصوت Muse الجديد (إلا كان الإعداد خدام)
    const museVoices = messages.filter((m) => m.type === 'voice' && m.sender === 'muse');
    if (privateSeenVoices === null) {
      privateSeenVoices = new Set(museVoices.map((m) => m.id));
    } else if (settings.autoplay) {
      for (const m of museVoices) {
        if (!privateSeenVoices.has(m.id) && Date.now() - m.createdAt < 5 * 60 * 1000) {
          privateSeenVoices.add(m.id);
          new Audio(`${m.audioUrl}?token=${encodeURIComponent(token)}&ptoken=${encodeURIComponent(privateToken)}`)
            .play().catch(() => toast('🔊 وصل صوت من Muse، ضغط على التشغيل'));
          vibrate([120, 60, 120]);
        }
      }
    } else museVoices.forEach((m) => privateSeenVoices.add(m.id));
    const box = $('#privateMessages');
    const html = messages.map(privateMsgHtml).join('') || '<p class="note">بدا المحادثة 👋</p>';
    if (box.innerHTML !== html) {
      box.innerHTML = html;
      box.scrollTop = box.scrollHeight;
    }
    privateUiState();
  } catch {
    privateToken = ''; localStorage.removeItem('wafaa_private_token'); privateUiState();
  }
}
async function openPrivateChat() {
  if (!privateToken) return;
  showTab('private', true); guideSpeak('محادثتك الخاصة مع ميوز');
  await refreshPrivateMessages();
  clearInterval(privatePoll);
  privatePoll = setInterval(() => {
    if (!$('#tab-private').classList.contains('hidden')) refreshPrivateMessages();
  }, 5000);
}
$('#privateUnlockBtn').addEventListener('click', async () => {
  const code = $('#privateCodeInput').value.trim();
  if (!code) return toast('دخل الكود السري');
  try {
    const r = await privateApi('/api/private/unlock', { method:'POST', body: JSON.stringify({ code }) });
    privateToken = r.privateToken;
    localStorage.setItem('wafaa_private_token', privateToken);
    $('#privateCodeInput').value = '';
    privateUiState(); toast('تفتحات المحادثة الخاصة 💗');
    openPrivateChat();
  } catch (e) { toast(e.message); }
});
$('#privateOpenBtn').addEventListener('click', openPrivateChat);
$('#privateBackBtn').addEventListener('click', () => showTab('settings'));
$('#privateLockBtn').addEventListener('click', async () => {
  try { await privateApi('/api/private/lock', { method:'POST', body:'{}' }); } catch {}
  privateToken = ''; localStorage.removeItem('wafaa_private_token');
  clearInterval(privatePoll); privateUiState(); showTab('settings');
  toast('تقفلت المحادثة 🔒');
});
async function sendPrivateText() {
  const text = $('#privateMsgInput').value.trim();
  if (!text) return;
  try {
    await privateApi('/api/private/messages', { method:'POST', body: JSON.stringify({ text }) });
    $('#privateMsgInput').value = '';
    $('#privateMsgInput').dispatchEvent(new Event('input'));
    await refreshPrivateMessages();
  } catch (e) { toast(e.message); }
}
$('#privateSendBtn').addEventListener('click', sendPrivateText);
$('#privateMsgInput').addEventListener('input', (e) => {
  const has = !!e.target.value.trim();
  $('#privateSendBtn').classList.toggle('hidden', !has);
  $('#privateTalkBtn').classList.toggle('hidden', has);
});
setupTalkButton($('#privateTalkBtn'), () => (privateToken ? { id: 'muse' } : null), async (payload) => {
  await privateApi('/api/private/voice', { method:'POST', body: JSON.stringify(payload) });
  await refreshPrivateMessages();
});
$('#privateRingBtn').addEventListener('click', async () => {
  const btn = $('#privateRingBtn'), status = $('#privateStatus');
  btn.disabled = true;
  try {
    await privateApi('/api/private/ring', { method:'POST', body:'{}' });
    status.textContent = '🔔 كنرن على Muse… غادي تجاوبك هنا قريب 💗';
    status.classList.remove('hidden');
    vibrate([200, 100, 200]);
    ringSound(true); setTimeout(stopRingSound, 2500);
    await refreshPrivateMessages();
  } catch (e) { toast(e.message); }
  setTimeout(() => { btn.disabled = false; }, 15000);
});
$('#privateMsgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendPrivateText(); });

// ---------- boot ----------
$('#createProfileBtn').addEventListener('click', async () => {
  const name = $('#nameInput').value.trim();
  if (!name) return toast('كتب الاسم ديالك');
  try {
    const r = await api('/api/profile', { method:'POST', body: JSON.stringify({ name }) });
    token = r.token; localStorage.setItem('wafaa_token', token);
    await enterApp();
  } catch (e) { toast(e.message); }
});
async function enterApp() {
  await refreshState();
  $('#onboarding').classList.add('hidden');
  $('#mainUi').classList.remove('hidden');
  const { qr } = await api('/api/me/qr');
  $('#qrImg').src = qr;
  const prefill = new URLSearchParams(location.search).get('code');
  if (prefill) { $('#friendCodeInput').value = prefill.toUpperCase(); showTab('code'); }
  privateUiState();
  if (privateToken) refreshPrivateMessages();
  connectWs();
}
(async () => {
  applySettings();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});
  if (token) {
    try { await enterApp(); return; }
    catch { token = ''; localStorage.removeItem('wafaa_token'); }
  }
  $('#onboarding').classList.remove('hidden');
})();
