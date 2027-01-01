'use strict';
const $ = (s) => document.querySelector(s);
const DEFAULT_SETTINGS = { fontSize:'small', bold:true, theme:'pink', ringtone:'classic',
  autoplay:true, voiceGuide:true, vibration:true, notifications:false, acceptRequests:true,
  voiceEffect:'natural', chatBg:'default', night:false, pinned:[], showLikes:true, readReceipts:true,
  colorTheme:'pages', fontFamily:'default', fontColor:'default', appBg:'default',
  myBubble:'default', friendBubble:'default' };
let token = localStorage.getItem('wafaa_token') || '';
let me = null, settings = { ...DEFAULT_SETTINGS };
let hasPassword = true, passwordPrompted = false;
let state = { friends:[], incoming:[], outgoing:[], blocked:[] };
let selectedFriend = null, chatFriend = null, ws = null, wsRetry = 0;
let markedUnread = new Set();
const convKey = (kind, target) => kind + ':' + target;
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
// ---------- متصل/آخر ظهور + علامات ✓✓ + بادجات حمراء 🔴 ----------
function presenceText(online, lastSeen) {
  if (online) return '🟢 متصل الآن';
  if (lastSeen) return '⚪ غير متصل · آخر ظهور ' + new Date(lastSeen).toLocaleString('ar-MA');
  return '⚪ غير متصل';
}
const TICK_LABEL = { sent:'تصيفطات ✓', delivered:'وصلات ✓✓', read:'تقرأت ✓✓ زرقاء' };
function ticksHtml(status) {
  const st = TICK_LABEL[status] ? status : 'sent';
  const label = TICK_LABEL[st];
  return `<span class="ticks ticks-${st}" role="img" aria-label="${label}" title="${label}" data-speak="${label}">${st === 'sent' ? '✓' : '✓✓'}</span>`;
}
function setTicksIn(boxSel, status) {
  document.querySelectorAll(boxSel + ' .ticks').forEach((t) => {
    if (status === 'delivered' && !t.classList.contains('ticks-sent')) return;
    t.className = 'ticks ticks-' + status;
    t.textContent = status === 'sent' ? '✓' : '✓✓';
    t.title = TICK_LABEL[status]; t.dataset.speak = TICK_LABEL[status];
    t.setAttribute('aria-label', TICK_LABEL[status]);
  });
}
const BADGE_NAMES = { whatsapp:'واتساب', facebook:'فيسبوك', tiktok:'تيك توك', instagram:'إنستغرام',
  youtube:'يوتيوب', google:'جوجل', assistants:'المساعدون', settings:'الإعدادات' };
let lastBadges = {};
function renderBadges(badges, announce) {
  if (!badges) return;
  const grew = [];
  for (const [key, n] of Object.entries(badges)) {
    document.querySelectorAll(`[data-badge="${key}"]`).forEach((el) => {
      el.textContent = n > 99 ? '99+' : String(n || '');
      el.classList.toggle('hidden', !n);
    });
    const btn = document.querySelector(`[data-badge="${key}"]`)?.closest('button');
    if (btn && BADGE_NAMES[key])
      btn.dataset.speak = n ? `${BADGE_NAMES[key]}، عندك ${n} جديد` : BADGE_NAMES[key];
    if (announce && n > (lastBadges[key] || 0) && BADGE_NAMES[key])
      grew.push(`${BADGE_NAMES[key]}: ${n} جديد`);
  }
  lastBadges = { ...badges };
  if (grew.length) guideSpeak(grew.join('، '), true);
}
async function refreshBadges(announce = false) {
  if (!me || window.guestMode) return;
  try { const { badges } = await api('/api/badges'); renderBadges(badges, announce); } catch {}
}
window.refreshBadges = refreshBadges; window.renderBadges = renderBadges;
setInterval(() => refreshBadges(true), 30000);
const vibrate = (p) => { if (settings.vibration && navigator.vibrate) navigator.vibrate(p); };
function notify(title, body) {
  if (settings.notifications && 'Notification' in window && Notification.permission === 'granted' && document.hidden)
    new Notification(title, { body, icon:'/icon.svg' });
}

// ---------- settings ----------
function applySettings() {
  const keep = [...document.body.classList]
    .filter((c) => c.startsWith('page-theme-') || c === 'chat-full' || c === 'guest');
  const colorTheme = settings.colorTheme || 'pages';
  document.body.className = `theme-${settings.theme || 'pink'} font-${settings.fontSize} chatbg-${settings.chatBg || 'default'}`
    + ` fontfam-${settings.fontFamily || 'default'} fontcolor-${settings.fontColor || 'default'} appbg-${settings.appBg || 'default'}`
    + (colorTheme !== 'pages' ? ` color-theme-${colorTheme}` : '')
    + (settings.bold ? '' : ' not-bold') + (settings.night ? ' night' : '')
    + (keep.length ? ' ' + keep.join(' ') : '');
  $('#setFontSize').value = settings.fontSize; $('#setBold').checked = settings.bold;
  const themeSel = $('#setTheme'); if (themeSel) themeSel.value = colorTheme;
  document.querySelectorAll('[data-color-theme]').forEach((b) =>
    b.classList.toggle('active', b.dataset.colorTheme === colorTheme));
  const ff = $('#setFontFamily'); if (ff) ff.value = settings.fontFamily || 'default';
  const fc = $('#setFontColor'); if (fc) fc.value = settings.fontColor || 'default';
  const ab = $('#setAppBg'); if (ab) ab.value = settings.appBg || 'default';
  document.querySelectorAll('[data-font-family]').forEach((b) =>
    b.classList.toggle('active', b.dataset.fontFamily === (settings.fontFamily || 'default')));
  document.querySelectorAll('[data-font-color]').forEach((b) =>
    b.classList.toggle('active', b.dataset.fontColor === (settings.fontColor || 'default')));
  document.querySelectorAll('[data-app-bg]').forEach((b) =>
    b.classList.toggle('active', b.dataset.appBg === (settings.appBg || 'default')));
  const BUBBLE = { green:['#c8e6c9','#0f3d24'], pink:['#ffd6e8','#4a1030'],
    red:['#ffcdd2','#4d0d0d'], blue:['#bbdefb','#0d2b52'], purple:['#e1bee7','#2c1454'],
    gold:['#ffe9a8','#4a3200'], silver:['#eceff1','#263238'], teal:['#b2dfdb','#004d40'],
    orange:['#ffe0b2','#4e2600'] };
  const setBubbleVars = (prefix, key) => {
    const v = BUBBLE[key];
    if (v) { document.documentElement.style.setProperty(prefix + '-bg', v[0]);
      document.documentElement.style.setProperty(prefix + '-ink', v[1]); }
    else { document.documentElement.style.removeProperty(prefix + '-bg');
      document.documentElement.style.removeProperty(prefix + '-ink'); }
  };
  setBubbleVars('--mine', settings.myBubble || 'default');
  setBubbleVars('--friend', settings.friendBubble || 'default');
  const mb = $('#setMyBubble'); if (mb) mb.value = settings.myBubble || 'default';
  const fb = $('#setFriendBubble'); if (fb) fb.value = settings.friendBubble || 'default';
  document.querySelectorAll('[data-my-bubble]').forEach((b) =>
    b.classList.toggle('active', b.dataset.myBubble === (settings.myBubble || 'default')));
  document.querySelectorAll('[data-friend-bubble]').forEach((b) =>
    b.classList.toggle('active', b.dataset.friendBubble === (settings.friendBubble || 'default')));
  $('#setRingtone').value = settings.ringtone;
  $('#setAutoplay').checked = settings.autoplay; $('#setVoiceGuide').checked = settings.voiceGuide !== false; $('#setVibration').checked = settings.vibration;
  $('#setVoiceEffect').value = settings.voiceEffect || 'natural';
  $('#setChatBg').value = settings.chatBg || 'default';
  $('#setNight').checked = !!settings.night;
  $('#setShowLikes').checked = settings.showLikes !== false;
  renderMyAvatar();
  $('#setNotifications').checked = settings.notifications;
  $('#setAcceptRequests').checked = settings.acceptRequests;
  const rr = $('#setReadReceipts'); if (rr) rr.checked = settings.readReceipts !== false;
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
  hasPassword = state.hasPassword !== false;
  renderPasswordSettings();
  if (!hasPassword && !passwordPrompted) {
    passwordPrompted = true;
    setTimeout(() => { toast('ديري كلمة سر 🔑 في الإعدادات باش تحمي حسابك');
      guideSpeak('ديري كلمة سر في الإعدادات باش حتى واحد ما يدخل لحسابك'); }, 1200);
  }
  settings = { ...DEFAULT_SETTINGS, ...(state.settings || {}) };
  if (!localStorage.getItem('wafaa_font_small_v4')) {
    localStorage.setItem('wafaa_font_small_v4', '1');
    if (settings.fontSize !== 'small') { settings.fontSize = 'small'; saveSettings(); }
  }
  try { const { unread } = await api('/api/conversations/unread');
    markedUnread = new Set(unread.map((x) => convKey(x.kind, x.targetId))); } catch {}
  applySettings(); renderAll(); if (state.badges) renderBadges(state.badges, false);
  if (me && !welcomeDone) {
    welcomeDone = true;
    welcomePending = `مرحبا بيك ${me.name}`;
    if (navigator.userActivation && navigator.userActivation.hasBeenActive) {
      guideSpeak(welcomePending); welcomePending = '';
    }
  }
}
function avatarHtml(u, online) {
  const dot = online ? '<span class="online-dot" aria-label="متصل" title="متصل"></span>' : '';
  if (u && u.avatar && u.avatar.startsWith('data:image')) return `<div class="avatar"><img src="${u.avatar}" alt="">${dot}</div>`;
  if (u && u.avatar && u.avatar.startsWith('emoji:')) return `<div class="avatar">${esc(u.avatar.slice(6))}${dot}</div>`;
  return `<div class="avatar">${esc((u && u.name || '؟').slice(0,1))}${dot}</div>`;
}
function renderMyAvatar() {
  const el = $('#myAvatarPreview'); if (!el || !me) return;
  if (me.avatar && me.avatar.startsWith('data:image')) el.innerHTML = `<img src="${me.avatar}" alt="">`;
  else el.textContent = me.avatar && me.avatar.startsWith('emoji:') ? me.avatar.slice(6) : me.name.slice(0,1);
}
function friendRow(f, withActions = true) {
  const u = f.user;
  const marked = f.unreadMarked || markedUnread.has(convKey('chat', u.id));
  return `<div class="friend-row${marked ? ' unread-marked' : ''}" data-conv-kind="chat" data-conv-target="${u.id}" data-conv-name="${esc(u.name)}">
    ${avatarHtml(u, f.online)}
    <div class="friend-info"><div>${esc(u.name)}${marked ? ' <span class="unread-dot" title="غير مقروءة">🔴</span>' : ''}</div>
    <div class="presence-line ${f.online ? 'online' : 'offline'}" data-speak="${esc(u.name)} ${f.online ? 'متصل الآن' : 'غير متصل'}" title="${f.online ? 'متصل الآن' : 'غير متصل'}">${presenceText(f.online, u.lastSeen)}</div></div>
    ${withActions ? `<button class="btn ring-btn icon-only" data-ring="${u.id}" aria-label="صوني" title="صوني" data-speak="صوني">📞</button>
    <button class="btn icon-only" data-chat="${u.id}" aria-label="محادثة" title="محادثة" data-speak="محادثة">💬</button>
    <button class="btn icon-only vocal-btn" data-talk="${u.id}" aria-label="مقطع صوتي" title="مقطع صوتي" data-speak="مقطع صوتي">🎙️</button>
    <button class="btn icon-only" data-profile="${u.id}" aria-label="الملف" title="الملف" data-speak="الملف">👤</button>` : ''}
  </div>`;
}
function renderAll() {
  $('#myCode').textContent = me.code;
  $('#setName').value = me.name;
  const req = $('#requestsBox');
  req.classList.toggle('hidden', state.incoming.length === 0);
  $('#requestsList').innerHTML = state.incoming.map((f) => `<div class="friend-row">
    ${avatarHtml(f.user)}
    <div class="friend-info">${esc(f.user.name)}<div class="offline">بغا يولي صديقك</div></div>
    <button class="btn primary icon-only" data-accept="${f.friendshipId}" aria-label="قبل" title="قبل" data-speak="قبل">✅</button>
    <button class="btn danger icon-only" data-decline="${f.friendshipId}" aria-label="رفض" title="رفض" data-speak="رفض">❌</button></div>`).join('');
  $('#friendsList').innerHTML = state.friends.map((f) => friendRow(f)).join('');
  $('#noFriends').classList.toggle('hidden', state.friends.length > 0);
  const pinned = settings.pinned || [];
  const sortedFriends = [...state.friends].sort((a, b) =>
    (pinned.includes(b.user.id) ? 1 : 0) - (pinned.includes(a.user.id) ? 1 : 0));
  $('#chatFriendsList').innerHTML = sortedFriends.length
    ? sortedFriends.map((f) => friendRow(f)).join('')
    : '<p class="note">مازال ما عندك أصدقاء.</p>';
  renderGroupPick();
  $('#outgoingBox').innerHTML = state.outgoing.length
    ? '<h3>طلبات صيفطتيها</h3>' + state.outgoing.map((f) =>
      `<div class="friend-row"><div class="friend-info">${esc(f.user.name)}</div><span class="offline">كنتسنى الجواب…</span></div>`).join('')
    : '';
  $('#blockedList').innerHTML = state.blocked.length
    ? state.blocked.map((u) => `<div class="friend-row"><div class="friend-info">${esc(u.name)}</div>
      <button class="btn icon-only" data-unblock="${u.id}" aria-label="فك الحظر" title="فك الحظر" data-speak="فك الحظر">🔓</button></div>`).join('')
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
let currentPlatform = 'google';
const TAB_NAMES = { home:'الرئيسية', chat:'المحادثات', assistants:'المساعدون', videos:'الفيديوهات', platforms:'المنصات: جوجل، يوتيوب، تيك توك، فيسبوك، إنستغرام', code:'الكود', settings:'الإعدادات', private:'محادثتك الخاصة' };
function showTab(name, silent = false) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.add('hidden'));
  $('#tab-' + name).classList.remove('hidden');
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  if (!silent && TAB_NAMES[name]) guideSpeak(TAB_NAMES[name], true);
  if (name === 'videos') loadVideos();
  if (name === 'platforms') showPlatform(currentPlatform || 'google', true);
  syncPager(name);
}


// ---------- الصفحات: واتساب/فيسبوك/تيك توك/إنستغرام/جوجل/المساعدون/الإعدادات ----------
const PAGES = [
  { name:'واتساب', tab:'chat', theme:'whatsapp' },
  { name:'فيسبوك', tab:'home', theme:'facebook' },
  { name:'تيك توك', tab:'videos', theme:'tiktok' },
  { name:'إنستغرام', tab:'platforms', platform:'instagram', theme:'instagram' },
  { name:'يوتيوب', tab:'platforms', platform:'youtube', theme:'youtube' },
  { name:'جوجل', tab:'platforms', platform:'google', theme:'google' },
  { name:'المساعدون', tab:'assistants', theme:'assistants' },
  { name:'الإعدادات', tab:'settings', theme:'settings' },
];
// كل صفحة باللون ديال التطبيق ديالها
function applyPageTheme() {
  const key = (PAGES[currentPage] && PAGES[currentPage].theme) || 'facebook';
  document.body.className = document.body.className.replace(/\bpage-theme-\w+\b/g, '').trim();
  document.body.classList.add('page-theme-' + key);
  document.body.dataset.pageTheme = key;
}
let currentPage = 1;
function renderPageDots() {
  const dots = $('#pageDots');
  if (dots) dots.innerHTML = PAGES.map((_, i) => `<span class="${i === currentPage ? 'active' : ''}"></span>`).join('');
  document.querySelectorAll('[data-page]').forEach((b) => b.classList.toggle('active', Number(b.dataset.page) === currentPage));
  applyPageTheme();
}
function syncPager(tab) {
  let idx = PAGES.findIndex((pg) => pg.tab === tab && (!pg.platform || pg.platform === currentPlatform));
  if (tab === 'code') idx = 1;
  if (idx >= 0) currentPage = idx;
  renderPageDots();
}
function showPage(i, silent = false) {
  exitChatFull();
  if (window.guestMode) i = Math.max(1, Math.min(5, i));
  currentPage = Math.max(0, Math.min(PAGES.length - 1, i));
  const pg = PAGES[currentPage];
  if (pg.platform) currentPlatform = pg.platform;
  showTab(pg.tab, true);
  if (pg.platform) showPlatform(pg.platform, true);
  if (pg.name === 'فيسبوك') loadPlatformVideos('facebook', 'fbReels');
  if (pg.name === 'تيك توك' && window.loadPagePosts) loadPagePosts('tiktok');
  renderPageDots();
  if (!silent) guideSpeak(`صفحة ${pg.name}`, true);
  // فتح الصفحة كيمسح البادجة الحمراء ديالها (واتساب/المساعدون: حتى تتقرا المحادثة)
  const badgeKey = pg.theme;
  if (me && !window.guestMode && ['facebook','tiktok','instagram','youtube','google'].includes(badgeKey))
    api('/api/badges/seen', { method:'POST', body: JSON.stringify({ page: badgeKey }) })
      .then((r) => renderBadges(r.badges, false)).catch(()=>{});
  else if (me && !window.guestMode) refreshBadges(false);
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
document.querySelectorAll('[data-page]').forEach((b) => b.addEventListener('click', () => showPage(Number(b.dataset.page))));
document.querySelectorAll('[data-goto-page]').forEach((b) => b.addEventListener('click', () => showPage(Number(b.dataset.gotoPage))));
document.querySelectorAll('[data-goto-tab]').forEach((b) => b.addEventListener('click', () => { showTab(b.dataset.gotoTab, true); guideSpeak('زيدي صديق بالكود', true); }));
const fbProfileBtn = $('#fbProfileBtn'); if (fbProfileBtn) fbProfileBtn.addEventListener('click', () => $('#myProfileBtn').click());
const fbNotifBtn = $('#fbNotifBtn'); if (fbNotifBtn) fbNotifBtn.addEventListener('click', () => $('#notifBtn').click());
// شريط أيقونات كل منصة: كل أيقونة كتوصل لخدمة حقيقية في التطبيق
function shortcutScroll(id) { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior:'smooth', block:'start' }); }
document.querySelectorAll('[data-shortcut]').forEach((b) => b.addEventListener('click', () => {
  if (window.guestMode && b.hasAttribute('data-guest-hide')) return;
  const [kind, arg, arg2] = b.dataset.shortcut.split(':');
  if (b.dataset.speak) guideSpeak(b.dataset.speak, true);
  if (kind === 'scroll') shortcutScroll(arg);
  else if (kind === 'focus') { const el = document.getElementById(arg); if (el) { el.scrollIntoView({ behavior:'smooth', block:'center' }); el.focus(); } }
  else if (kind === 'click') { const el = document.getElementById(arg); if (el) el.click(); }
  else if (kind === 'page') showPage(Number(arg));
  else if (kind === 'page-scroll') { showPage(Number(arg), true); setTimeout(() => shortcutScroll(arg2), 80); }
  else if (kind === 'page-video') { const el = document.querySelector(`[data-page-video="${arg}"]`); if (el) el.click(); }
  else if (kind === 'notifications') $('#notifBtn').click();
  else if (kind === 'profile') $('#myProfileBtn').click();
  else if (kind === 'following') { const t = document.querySelector('[data-vsource="app"]'); if (t) t.click(); shortcutScroll('videoFeed'); }
  else if (kind === 'translator') { showPage(6, true); setTimeout(() => { const t = document.querySelector('[data-assistant="translator"]'); if (t) t.click(); }, 80); }
  else if (kind === 'call') {
    const box = $('#chatBox');
    if (box && !box.classList.contains('hidden')) $(arg === 'video' ? '#chatVideoCallBtn' : '#chatCallBtn').click();
    else { shortcutScroll('chatFriendsList'); toast('📞 اختار صديق من المحادثات باش تعيط ليه'); }
  }
  else if (kind === 'wa-search') {
    const box = $('#chatBox');
    if (box && !box.classList.contains('hidden')) { const el = $('#chatSearchInput'); el.scrollIntoView({ behavior:'smooth', block:'center' }); el.focus(); }
    else shortcutScroll('chatFriendsList');
  }
  else if (kind === 'wa-camera') {
    const box = $('#chatBox');
    if (box && !box.classList.contains('hidden')) $('#chatPhotoInput').click();
    else { showTab('code', true); setTimeout(() => shortcutScroll('scanBtn'), 80); }
  }
}));
// تقليب الصفحات بالصبع
let touchStartX = null, touchStartY = null;
const mainUiEl = $('#mainUi');
if (mainUiEl) {
  mainUiEl.addEventListener('touchstart', (e) => {
    if (document.body.classList.contains('chat-full')) { touchStartX = null; return; }
    if (e.target.closest('input,textarea,select,video,iframe,.link-video-card,.page-tabs,.platform-tabs,.status-strip,.video-source-tabs,.page-icon-bar')) { touchStartX = null; return; }
    touchStartX = e.touches[0].clientX; touchStartY = e.touches[0].clientY;
  }, { passive: true });
  mainUiEl.addEventListener('touchend', (e) => {
    if (touchStartX === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    touchStartX = null;
    if (Math.abs(dx) < 80 || Math.abs(dx) < Math.abs(dy) * 2) return; // عمودي = فيديو، أفقي = صفحة
    showPage(currentPage + (dx < 0 ? 1 : -1));
  }, { passive: true });
}
renderPageDots();

// ---------- chat ----------
function updateChatPresence() {
  const el = $('#chatPresence'); if (!el || !chatFriend) return;
  const f = state.friends.find((x) => x.user.id === chatFriend.id);
  const online = f ? f.online : chatFriend.online;
  const lastSeen = (f && f.user.lastSeen) || chatFriend.lastSeen;
  el.textContent = presenceText(online, lastSeen);
  el.className = 'note presence-line ' + (online ? 'online' : 'offline');
  const head = $('#chatPresenceHead');
  if (head) head.textContent = el.textContent;
  el.dataset.speak = `${chatFriend.name} ${online ? 'متصل الآن' : 'غير متصل'}`;
  el.title = el.dataset.speak;
}
window.updateChatPresence = updateChatPresence;
// ---------- محادثة بملء الشاشة 📱: غير المحادثة، بلا أيقونات ولا كتابة زايدة ----------
let chatFullKind = null;
function enterChatFull(kind) {
  const was = document.body.classList.contains('chat-full');
  chatFullKind = kind;
  document.body.classList.add('chat-full');
  document.body.dataset.chatFull = kind;
  if (!was) { try { history.pushState({ chatFull: kind }, ''); } catch {} }
  setTimeout(() => {
    const box = { chat:'#messages', group:'#groupMessages',
      private:'#privateMessages', assistant:'#assistantMessages' }[kind];
    const el = box && $(box); if (el) el.scrollTop = el.scrollHeight;
  }, 60);
}
function exitChatFull(fromPop = false) {
  if (!document.body.classList.contains('chat-full')) return;
  document.body.classList.remove('chat-full');
  delete document.body.dataset.chatFull;
  chatFullKind = null;
  if (!fromPop && history.state && history.state.chatFull) { try { history.back(); } catch {} }
}
window.addEventListener('popstate', () => {
  if (!document.body.classList.contains('chat-full')) return;
  const back = { chat:'#chatBackBtn', group:'#groupBackBtn',
    private:'#privateBackBtn', assistant:'#assistantBackBtn' }[chatFullKind];
  exitChatFull(true);
  const btn = back && $(back); if (btn) btn.click();
});
async function openChat(user) {
  chatFriend = user; showTab('chat', true);
  const f0 = state.friends.find((x) => x.user.id === user.id);
  guideSpeak(`محادثة مع ${user.name}، ${f0 && f0.online ? 'متصل الآن' : 'غير متصل'}`);
  $('#chatBox').classList.remove('hidden');
  enterChatFull('chat');
  $('#chatTitle').textContent = user.name;
  updateChatPresence();
  const { messages } = await api('/api/messages/' + user.id);
  $('#messages').innerHTML = messages.map(msgHtml).join('') || '<p class="note">بداو المحادثة 👋</p>';
  scrollMessages(); refreshBadges(false);
}
const msgData = (m) => `data-created="${m.createdAt || ''}" data-delivered="${m.deliveredAt || ''}" data-read="${m.readAt || ''}" data-status="${m.status || ''}" data-edited="${m.editedAt || ''}" data-pinned="${m.pinned ? 1 : ''}" data-readcount="${m.readCount ?? ''}" data-membercount="${m.memberCount ?? ''}"`;
const starBtn = (kind, text, audioUrl, fromName, key) =>
  `<button class="star-btn" title="حفظ في المفضلة" data-favkind="${kind}" data-favtext="${esc(text || '')}" data-favaudio="${esc(audioUrl || '')}" data-favfrom="${esc(fromName || '')}" data-favkey="${esc(key)}" data-speak="حفظ في المفضلة">⭐</button>`;
function msgHtml(m) {
  const ticks = (m.fromId === me.id && m.type !== 'deleted') ? ticksHtml(m.status) : '';
  const time = new Date(m.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
  const fromName = m.fromId === me.id ? 'أنا' : (chatFriend ? chatFriend.name : '');
  const delBtn = m.fromId === me.id ? `<button class="del-btn" title="حذف للجميع" data-delkind="chat" data-delid="${m.id}" data-speak="حذف للجميع">🗑️</button>` : '';
  const extraBtns = `<button class="msg-act" title="تفاعل" data-msgreact="${m.id}" data-speak="تفاعل">❤️</button><button class="msg-act" title="رد" data-msgquote="${m.id}" data-quotetext="${esc(m.text || '')}" data-speak="رد">↩️</button><button class="msg-act" title="حوّل" data-msgforward="${m.id}" data-forwardtext="${esc(m.text || '')}" data-forwardtype="${m.type}" data-speak="حوّل">↗️</button>`;
  const reacts = m.reactions && m.reactions.length ? `<span class="msg-reactions">${m.reactions.map((r) => esc(r.reaction)).join('')}</span>` : '';
  const quote = m.replyTo ? '<div class="quote">↩️ رد على رسالة</div>' : '';
  if (m.type === 'deleted')
    return `<div class="bubble deleted-bubble" data-mid="${m.id}" ${msgData(m)}>🚫 تحذفات الرسالة<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'photo')
    return `<div class="bubble ${m.fromId === me.id ? 'mine' : ''}" data-mid="${m.id}" ${msgData(m)}><img class="msg-photo" src="${m.photoUrl}?token=${encodeURIComponent(token)}"><span class="msg-text">${m.viewOnce ? '👁️ صورة مرة وحدة. ' : ''}${esc(m.text || '')}</span>${starBtn('text', m.text, '', fromName, 'msg:' + m.id)}${extraBtns}${delBtn}${reacts}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'sticker')
    return `<div class="bubble sticker-bubble ${m.fromId === me.id ? 'mine' : ''}" data-mid="${m.id}" ${msgData(m)}><span class="msg-text">${esc(m.text)}</span>${starBtn('sticker', m.text, '', fromName, 'msg:' + m.id)}${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  const inner = m.type === 'voice'
    ? `<audio controls preload="none" src="${m.audioUrl}?token=${encodeURIComponent(token)}"></audio>${starBtn('voice', '', m.audioUrl, fromName, 'msg:' + m.id)}${delBtn}`
    : `<span class="msg-text">${esc(m.text)}</span><button class="speak-btn" title="اسمع الرسالة" aria-label="اسمع الرسالة" data-speak="اسمع الرسالة">🔊</button>${starBtn('text', m.text, '', fromName, 'msg:' + m.id)}${delBtn}`;
  return `<div class="bubble ${m.fromId === me.id ? 'mine' : ''}" data-mid="${m.id}" ${msgData(m)}>${quote}${inner}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
}
function appendMessage(m) {
  if (!chatFriend || (m.fromId !== chatFriend.id && m.toId !== chatFriend.id)) return;
  if (document.querySelector(`[data-mid="${m.id}" ${msgData(m)}]`)) return;
  const box = $('#messages');
  if (box.querySelector('.note')) box.innerHTML = '';
  box.insertAdjacentHTML('beforeend', msgHtml(m)); scrollMessages();
  if (m.fromId === chatFriend.id && !$('#chatBox').classList.contains('hidden')) {
    clearTimeout(appendMessage._rt);
    appendMessage._rt = setTimeout(() => api('/api/messages/read', { method:'POST',
      body: JSON.stringify({ friendId: chatFriend.id }) })
      .then((r) => renderBadges(r.badges, false)).catch(()=>{}), 400);
  }
}
function scrollMessages() { const b = $('#messages'); b.scrollTop = b.scrollHeight; }
$('#sendMsgBtn').addEventListener('click', sendText);
$('#msgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendText(); });
async function sendText() {
  const text = $('#msgInput').value.trim();
  if (!text || !chatFriend) return;
  try {
    const { message } = await api('/api/messages', { method:'POST',
      body: JSON.stringify({ toId: chatFriend.id, text, replyTo: window.quoteMsgId || null }) });
    window.quoteMsgId = null; const qb = $('#quoteBar'); if (qb) qb.classList.add('hidden');
    $('#msgInput').value = ''; appendMessage(message);
  } catch (e) { toast(e.message); }
}
$('#chatRingBtn').addEventListener('click', () => chatFriend && startRing(chatFriend));
$('#chatBlockBtn').addEventListener('click', async () => {
  if (!chatFriend || !confirm(`تبغي تبلوكي ${chatFriend.name}؟`)) return;
  await api('/api/block', { method:'POST', body: JSON.stringify({ userId: chatFriend.id }) });
  toast('تم الحظر 🚫'); chatFriend = null; $('#chatBox').classList.add('hidden'); exitChatFull(); refreshState();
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
        let blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 800) return toast('المقطع قصير بزاف، عاود');
        const duration = (Date.now() - startedAt) / 1000;
        // تغيير الصوت إلا اختارت تأثير في الإعدادات (الأصدقاء والمساعدون والمحادثة الخاصة)
        if (settings.voiceEffect && settings.voiceEffect !== 'natural') {
          try { blob = await transformVoiceBlob(blob, settings.voiceEffect); }
          catch { toast('تغيير الصوت ما خدمش هاد المرة، تصيفط بصوتك الطبيعي'); }
        }
        const base64 = await blobToBase64(blob);
        const payload = { audioBase64: base64, mime: blob.type, duration };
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
      btn.classList.add('recording'); btn.textContent = btn.classList.contains('wa-round-btn') ? '🔴' : '🔴🎙️';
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

// ---------- تغيير الصوت 🎭 ----------
async function transformVoiceBlob(blob, effect) {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx || !window.VoiceFX) throw new Error('no_webaudio');
  const ctx = new Ctx();
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    // دمج القنوات في قناة وحدة
    const mono = new Float32Array(buf.length);
    for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < buf.length; i++) mono[i] += d[i] / buf.numberOfChannels;
    }
    let out = VoiceFX.applyPreset(mono, buf.sampleRate, effect);
    const targetRate = buf.duration > 60 ? 12000 : 16000; // باش يبقى الحجم مقبول
    out = VoiceFX.convertSampleRate(out, buf.sampleRate, targetRate);
    return new Blob([VoiceFX.encodeWav(out, targetRate)], { type: 'audio/wav' });
  } finally { ctx.close().catch(() => {}); }
}
// جرّبي الصوت: سجلي حتى 4 ثواني وسمعي صوتك بالتأثير المختار
let previewRec = null;
$('#voicePreviewBtn').addEventListener('click', async () => {
  const btn = $('#voicePreviewBtn');
  if (previewRec && previewRec.state === 'recording') { previewRec.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = [];
    previewRec = new MediaRecorder(stream);
    previewRec.ondataavailable = (ev) => chunks.push(ev.data);
    previewRec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      btn.textContent = '🎙️';
      let blob = new Blob(chunks, { type: previewRec.mimeType || 'audio/webm' });
      if (settings.voiceEffect && settings.voiceEffect !== 'natural') {
        try { blob = await transformVoiceBlob(blob, settings.voiceEffect); }
        catch { toast('تغيير الصوت ما خدمش في هاد الجهاز'); }
      }
      new Audio(URL.createObjectURL(blob)).play().catch(() => toast('ما قدرتش نشغل الصوت'));
    };
    previewRec.start();
    btn.textContent = '🔴🎙️';
    toast('هضري دابا 🎙️');
    setTimeout(() => { if (previewRec && previewRec.state === 'recording') previewRec.stop(); }, 5000);
  } catch { toast('خاصك تعطي إذن الميكروفون 🎙️'); }
});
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
    if (m.type === 'friend-request') { guideSpeak(`طلب صداقة من ${m.from.name}`); refreshBadges(true); toast(`طلب صداقة من ${m.from.name} 🌸`); notify('طلب صداقة', m.from.name); refreshState(); }
    else if (m.type === 'friend-accepted') { toast(`${m.from.name} قبل طلبك 🎉`); refreshState(); }
    else if (m.type === 'presence') {
      const f = state.friends.find((x) => x.user.id === m.userId);
      if (f) { f.online = m.online; f.user.online = m.online;
        if (m.lastSeen) f.user.lastSeen = m.lastSeen; renderAll(); }
      if (chatFriend && chatFriend.id === m.userId) {
        chatFriend.online = m.online; if (m.lastSeen) chatFriend.lastSeen = m.lastSeen;
        updateChatPresence();
      }
    }
    else if (m.type === 'read') {
      if (chatFriend && chatFriend.id === m.userId) setTicksIn('#messages', 'read');
    }
    else if (m.type === 'delivered') {
      if (chatFriend && chatFriend.id === m.userId) setTicksIn('#messages', 'delivered');
    }
    else if (m.type === 'group-read') {
      if (currentGroup && m.groupId === currentGroup.id) refreshGroupMessages();
    }
    else if (m.type === 'message') { appendMessage(m.message); refreshBadges(true); guideSpeak(`رسالة جديدة من ${m.from.name}` + (settings.autoplay && m.message.text ? `. ${m.message.text}` : '')); toast(`💬 ${m.from.name}: ${m.message.text}`); notify(m.from.name, m.message.text); }
    else if (m.type === 'voice') { onIncomingVoice(m.message, m.from); refreshBadges(true); }
    else if (m.type === 'group-message') {
      if (currentGroup && m.group.id === currentGroup.id) refreshGroupMessages();
      guideSpeak(`رسالة في مجموعة ${m.group.name} من ${m.from.name}`);
      toast(`👥 ${m.group.name}: ${m.from.name}`);
      loadGroups(); refreshBadges(true);
    }
    else if (m.type === 'group-created') { guideSpeak(`تزادتي لمجموعة ${m.group.name}`); toast(`👥 مجموعة جديدة: ${m.group.name}`); loadGroups(); }
    else if (m.type === 'message-deleted') { if (chatFriend) openChat(chatFriend); }
    else if (m.type === 'message-updated') { if (chatFriend && m.from && m.from.id === chatFriend.id) openChat(chatFriend); }
    else if (m.type === 'group-message-updated') { if (currentGroup && m.groupId === currentGroup.id) refreshGroupMessages(); }
    else if (m.type === 'group-message-deleted') { if (currentGroup && m.groupId === currentGroup.id) refreshGroupMessages(); }
    else if (m.type === 'video-new') { guideSpeak(`فيديو جديد من ${m.from.name}`); toast(`🎬 فيديو جديد من ${m.from.name}`); refreshBadges(true); }
    else if (m.type === 'video-comment') { guideSpeak(`${m.from.name} علق على الفيديو ديالك`); toast(`💬 ${m.from.name} علق على الفيديو ديالك`); }
    else if (m.type === 'status-new') { guideSpeak(`حالة جديدة من ${m.from.name}`); toast(`🌅 حالة جديدة من ${m.from.name}`); loadStatuses(); }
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
    else if (window.onExtraWs) window.onExtraWs(m);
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
  const tickEl = e.target.closest('.ticks');
  if (tickEl) { speakText(tickEl.dataset.speak || tickEl.title); return; }
  const presEl = e.target.closest('.presence-line');
  if (presEl && presEl.dataset.speak) { speakText(presEl.dataset.speak); return; }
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
function renderPasswordSettings() {
  const note = $('#passwordNote'), cur = $('#currentPasswordField');
  if (!note) return;
  note.textContent = hasPassword
    ? 'حسابك محمي بكلمة سر 🔑 حتى واحد ما يدخل غير بالاسم ديالك.'
    : '⚠️ ما عندكش كلمة سر دابا: ديري وحدة باش حتى واحد ما يدخل لحسابك غير بالاسم.';
  if (cur) cur.classList.toggle('hidden', !hasPassword);
}
$('#savePasswordBtn').addEventListener('click', async () => {
  const password = cleanPw($('#newPasswordInput').value);
  if ([...password].length < 4) return toast('كلمة السر خاصها تكون 4 حروف ولا كثر 🔑');
  try {
    await api('/api/me/password', { method:'POST', body: JSON.stringify({
      password, currentPassword: cleanPw($('#currentPasswordInput').value) }) });
    hasPassword = true; renderPasswordSettings();
    $('#newPasswordInput').value = ''; $('#currentPasswordInput').value = '';
    toast('تحفظات كلمة السر 🔑✅'); guideSpeak('تحفظات كلمة السر، حسابك محمي');
  } catch (e) { toast(e.message); guideSpeak(e.message, true); }
});
const bind = (id, key, parse = (el) => el.checked) =>
  $(id).addEventListener('change', (e) => { settings[key] = parse(e.target); saveSettings(); });
bind('#setFontSize', 'fontSize', (el) => el.value);
bind('#setBold', 'bold');
bind('#setRingtone', 'ringtone', (el) => el.value);
bind('#setAutoplay', 'autoplay');
bind('#setVoiceEffect', 'voiceEffect', (el) => el.value);
bind('#setChatBg', 'chatBg', (el) => el.value);
bind('#setShowLikes', 'showLikes');
$('#setNight').addEventListener('change', (e) => {
  settings.night = e.target.checked; saveSettings();
  guideSpeak(settings.night ? 'الوضع الليلي خدام' : 'الوضع الليلي طافي');
});
$('#setVoiceGuide').addEventListener('change', (e) => {
  settings.voiceGuide = e.target.checked; saveSettings();
  if (settings.voiceGuide) guideSpeak('الصوت المرشد خدام');
});
bind('#setVibration', 'vibration');
bind('#setAcceptRequests', 'acceptRequests');
const rrEl = $('#setReadReceipts');
if (rrEl) rrEl.addEventListener('change', (e) => {
  settings.readReceipts = e.target.checked; saveSettings();
  guideSpeak(settings.readReceipts ? 'علامات القراءة خدامة' : 'علامات القراءة طافية', true);
});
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
  const ticks = (m.sender === 'wafaa' && m.type !== 'deleted') ? ticksHtml(m.status) : '';
  const time = new Date(m.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
  if (m.type === 'ring')
    return `<div class="bubble ring-bubble" data-pmid="${m.id}" ${msgData(m)}>🔔 رنيتي على Muse<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  const fromName = m.sender === 'wafaa' ? 'أنا' : 'Muse';
  const delBtn = m.sender === 'wafaa' ? `<button class="del-btn" title="حذف للجميع" data-delkind="private" data-delid="${m.id}" data-speak="حذف للجميع">🗑️</button>` : '';
  if (m.type === 'deleted')
    return `<div class="bubble deleted-bubble" data-pmid="${m.id}" ${msgData(m)}>🚫 تحذفات الرسالة<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'photo')
    return `<div class="bubble ${m.sender === 'wafaa' ? 'mine' : ''}" data-pmid="${m.id}" ${msgData(m)}><img class="msg-photo" src="${m.photoUrl}?token=${encodeURIComponent(token)}&ptoken=${encodeURIComponent(privateToken)}"><span class="msg-text">${esc(m.text || '')}</span>${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'sticker')
    return `<div class="bubble sticker-bubble ${m.sender === 'wafaa' ? 'mine' : ''}" data-pmid="${m.id}" ${msgData(m)}><span class="msg-text">${esc(m.text)}</span>${starBtn('sticker', m.text, '', fromName, 'private:' + m.id)}${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'voice') {
    const src = `${m.audioUrl}?token=${encodeURIComponent(token)}&ptoken=${encodeURIComponent(privateToken)}`;
    const label = m.sender === 'wafaa' ? '🎙️ صوتك' : '🔊 صوت Muse';
    const cap = m.text ? `<div>${esc(m.text)}</div>` : '';
    return `<div class="bubble ${m.sender === 'wafaa' ? 'mine' : ''}" data-pmid="${m.id}" ${msgData(m)}><span class="voice-label">${label}</span><audio controls preload="none" src="${src}"></audio>${starBtn('voice', m.text, m.audioUrl, fromName, 'private:' + m.id)}${cap}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  }
  return `<div class="bubble ${m.sender === 'wafaa' ? 'mine' : ''}" data-pmid="${m.id}" ${msgData(m)}><span class="msg-text">${esc(m.text)}</span><button class="speak-btn" title="اسمع الرسالة" aria-label="اسمع الرسالة" data-speak="اسمع الرسالة">🔊</button>${starBtn('text', m.text, '', fromName, 'private:' + m.id)}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
}
// مؤشر «كيكتب…» فوري: ملي آخر رسالة ديالي وباقي ما تجاوباتش، كيبان مباشرة بلا ما نستناو
function typingBubbleHtml(messages, mySender, name) {
  const last = messages[messages.length - 1];
  if (!last || last.sender !== mySender) return '';
  if (Date.now() - last.createdAt > 4 * 60 * 1000) return '';
  return `<div class="bubble typing-bubble" data-speak="${name} كيكتب"><span class="msg-text">${name} كيكتب<span class="typing-dots"><i>.</i><i>.</i><i>.</i></span></span></div>`;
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
    const html = (messages.map(privateMsgHtml).join('') + typingBubbleHtml(messages, 'wafaa', 'Muse')) || '<p class="note">بدا المحادثة 👋</p>';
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
  showTab('private', true); enterChatFull('private'); guideSpeak('محادثتك الخاصة مع ميوز');
  await refreshPrivateMessages();
  clearInterval(privatePoll);
  privatePoll = setInterval(() => {
    if (!$('#tab-private').classList.contains('hidden')) refreshPrivateMessages();
  }, 3000);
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
$('#privateBackBtn').addEventListener('click', () => { exitChatFull(); showTab('settings'); });
$('#privateLockBtn').addEventListener('click', async () => {
  try { await privateApi('/api/private/lock', { method:'POST', body:'{}' }); } catch {}
  privateToken = ''; localStorage.removeItem('wafaa_private_token');
  clearInterval(privatePoll); privateUiState(); exitChatFull(); showTab('settings');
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

// ---------- المساعدون 🤖 ----------
const ASSISTANTS = [
  { id:'muse', name:'Muse', icon:'💗', desc:'محادثتك الخاصة، غير بالكود السري' },
  { id:'teacher', name:'المعلمة', icon:'👩‍🏫', desc:'كتشرح ليك الدروس ببساطة' },
  { id:'story', name:'الحكواتية', icon:'📖', desc:'كتعاود ليك قصص وحكايات' },
  { id:'translator', name:'المترجمة', icon:'🌍', desc:'ترجمة عربي، فرنسي، إنجليزي' },
  { id:'health', name:'مساعدة الصحة', icon:'🩺', desc:'معلومات صحية عامة فقط' },
  { id:'news', name:'مساعدة الأخبار', icon:'📰', desc:'أخبار المغرب من مصادر موثوقة' },
  { id:'quran', name:'مساعدة القرآن والأذكار', icon:'📿', desc:'قرآن وأذكار من مصادر موثوقة' },
  { id:'writer', name:'كاتبة المنشورات', icon:'✍️', desc:'منشورات وعناوين فيديو' },
  { id:'chef', name:'الشيف', icon:'👩‍🍳', desc:'وصفات وأفكار للطبخ' },
];
let currentAssistant = null, assistantPoll = null, assistantSeenVoices = null;
function renderAssistants() {
  $('#assistantsList').innerHTML = ASSISTANTS.map((a) => {
    const kind = a.id === 'muse' ? 'private' : 'assistant';
    const target = a.id === 'muse' ? 'muse' : a.id;
    const marked = markedUnread.has(convKey(kind, target));
    return `<div class="friend-row${marked ? ' unread-marked' : ''}" data-conv-kind="${kind}" data-conv-target="${target}" data-conv-name="${esc(a.name)}">
    <div class="avatar">${a.icon}</div>
    <div class="friend-info"><div>${esc(a.name)}${marked ? ' <span class="unread-dot">🔴</span>' : ''}</div>
    <div class="offline">${esc(a.desc)}</div></div>
    <button class="btn primary icon-only" data-assistant="${a.id}" aria-label="هضري معاها" title="هضري معاها" data-speak="هضري معاها">💬</button></div>`; }).join('');
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-assistant]');
  if (!b) return;
  const a = ASSISTANTS.find((x) => x.id === b.dataset.assistant);
  if (!a) return;
  if (a.id === 'muse') {
    // Muse كتبقى محمية بالكود السري كيف ما هي
    if (privateToken) openPrivateChat();
    else {
      showTab('settings', true);
      guideSpeak('محادثة ميوز خاصة، دخلي الكود السري في الإعدادات');
      toast('🔒 دخلي الكود السري في الإعدادات باش تفتحي محادثة Muse');
    }
    return;
  }
  openAssistant(a);
});
function assistantMsgHtml(m) {
  const ticks = (m.sender === 'user' && m.type !== 'deleted') ? ticksHtml(m.status) : '';
  const time = new Date(m.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
  if (m.type === 'ring')
    return `<div class="bubble ring-bubble" data-amid="${m.id}" ${msgData(m)}>🔔 رنيتي على ${esc(currentAssistant.name)}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  const fromName = m.sender === 'user' ? 'أنا' : currentAssistant.name;
  const delBtn = m.sender === 'user' ? `<button class="del-btn" title="حذف للجميع" data-delkind="assistant" data-delid="${m.id}" data-speak="حذف للجميع">🗑️</button>` : '';
  if (m.type === 'deleted')
    return `<div class="bubble deleted-bubble" data-amid="${m.id}" ${msgData(m)}>🚫 تحذفات الرسالة<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'photo')
    return `<div class="bubble ${m.sender === 'user' ? 'mine' : ''}" data-amid="${m.id}" ${msgData(m)}><img class="msg-photo" src="${m.photoUrl}?token=${encodeURIComponent(token)}"><span class="msg-text">${esc(m.text || '')}</span>${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'sticker')
    return `<div class="bubble sticker-bubble ${m.sender === 'user' ? 'mine' : ''}" data-amid="${m.id}" ${msgData(m)}><span class="msg-text">${esc(m.text)}</span>${starBtn('sticker', m.text, '', fromName, 'asst:' + m.id)}${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'voice') {
    const src = `${m.audioUrl}?token=${encodeURIComponent(token)}`;
    const label = m.sender === 'user' ? '🎙️ صوتك' : `🔊 صوت ${esc(currentAssistant.name)}`;
    const cap = m.text ? `<div>${esc(m.text)}</div>` : '';
    return `<div class="bubble ${m.sender === 'user' ? 'mine' : ''}" data-amid="${m.id}" ${msgData(m)}><span class="voice-label">${label}</span><audio controls preload="none" src="${src}"></audio>${starBtn('voice', m.text, m.audioUrl, fromName, 'asst:' + m.id)}${cap}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  }
  return `<div class="bubble ${m.sender === 'user' ? 'mine' : ''}" data-amid="${m.id}" ${msgData(m)}><span class="msg-text">${esc(m.text)}</span><button class="speak-btn" title="اسمع الرسالة" aria-label="اسمع الرسالة" data-speak="اسمع الرسالة">🔊</button>${starBtn('text', m.text, '', fromName, 'asst:' + m.id)}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
}
async function refreshAssistantMessages() {
  if (!currentAssistant) return;
  try {
    const { messages } = await api(`/api/assistants/${currentAssistant.id}/messages`);
    const voices = messages.filter((m) => m.type === 'voice' && m.sender === 'assistant');
    if (assistantSeenVoices === null) {
      assistantSeenVoices = new Set(voices.map((m) => m.id));
    } else if (settings.autoplay) {
      for (const m of voices) {
        if (!assistantSeenVoices.has(m.id) && Date.now() - m.createdAt < 5 * 60 * 1000) {
          assistantSeenVoices.add(m.id);
          new Audio(`${m.audioUrl}?token=${encodeURIComponent(token)}`)
            .play().catch(() => toast(`🔊 وصل صوت من ${currentAssistant.name}، ضغط على التشغيل`));
          vibrate([120, 60, 120]);
        }
      }
    } else voices.forEach((m) => assistantSeenVoices.add(m.id));
    const box = $('#assistantMessages');
    const html = (messages.map(assistantMsgHtml).join('') + typingBubbleHtml(messages, 'user', currentAssistant ? currentAssistant.name : 'المساعدة')) || '<p class="note">بدا المحادثة 👋</p>';
    if (box.innerHTML !== html) { box.innerHTML = html; box.scrollTop = box.scrollHeight; }
    refreshBadges(false);
  } catch (e) { toast(e.message); }
}
async function openAssistant(a) {
  currentAssistant = a;
  assistantSeenVoices = null;
  showTab('assistants', true);
  guideSpeak(`محادثة مع ${a.name}`);
  $('#assistantsListBox').classList.add('hidden');
  $('#assistantChatBox').classList.remove('hidden');
  enterChatFull('assistant');
  $('#assistantAvatar').textContent = a.icon;
  $('#assistantName').textContent = a.name;
  $('#assistantDesc').textContent = a.desc;
  $('#assistantStatus').classList.add('hidden');
  await refreshAssistantMessages();
  clearInterval(assistantPoll);
  assistantPoll = setInterval(() => {
    if (currentAssistant && !$('#tab-assistants').classList.contains('hidden')
        && !$('#assistantChatBox').classList.contains('hidden')) refreshAssistantMessages();
  }, 3000);
}
$('#assistantBackBtn').addEventListener('click', () => {
  exitChatFull();
  currentAssistant = null; clearInterval(assistantPoll);
  $('#assistantChatBox').classList.add('hidden');
  $('#assistantsListBox').classList.remove('hidden');
  guideSpeak('المساعدون', true);
});
async function sendAssistantText() {
  const text = $('#assistantMsgInput').value.trim();
  if (!text || !currentAssistant) return;
  try {
    await api(`/api/assistants/${currentAssistant.id}/messages`, { method:'POST', body: JSON.stringify({ text }) });
    $('#assistantMsgInput').value = '';
    $('#assistantMsgInput').dispatchEvent(new Event('input'));
    await refreshAssistantMessages();
  } catch (e) { toast(e.message); }
}
$('#assistantSendBtn').addEventListener('click', sendAssistantText);
$('#assistantMsgInput').addEventListener('input', (e) => {
  const has = !!e.target.value.trim();
  $('#assistantSendBtn').classList.toggle('hidden', !has);
  $('#assistantTalkBtn').classList.toggle('hidden', has);
});
$('#assistantMsgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendAssistantText(); });
setupTalkButton($('#assistantTalkBtn'), () => currentAssistant, async (payload) => {
  await api(`/api/assistants/${currentAssistant.id}/voice`, { method:'POST', body: JSON.stringify(payload) });
  await refreshAssistantMessages();
});
$('#assistantRingBtn').addEventListener('click', async () => {
  if (!currentAssistant) return;
  const btn = $('#assistantRingBtn'), status = $('#assistantStatus');
  btn.disabled = true;
  try {
    await api(`/api/assistants/${currentAssistant.id}/ring`, { method:'POST', body:'{}' });
    status.textContent = `🔔 كنرن على ${currentAssistant.name}… غادي تجاوبك هنا قريب 💗`;
    status.classList.remove('hidden');
    vibrate([200, 100, 200]);
    ringSound(true); setTimeout(stopRingSound, 2500);
    await refreshAssistantMessages();
  } catch (e) { toast(e.message); }
  setTimeout(() => { btn.disabled = false; }, 15000);
});


// ---------- الملصقات 😊 ----------
const STICKERS = ['❤️','💗','😂','🥰','😍','🌹','🎉','👍','👏','🙏','😴','🤔','🔥','⭐','🌙','☕','🍓','🦋','🐱','💐','🎂','🏆','💪','🤗'];
async function sendSticker(context, sticker) {
  try {
    if (context === 'chat') {
      if (!chatFriend) return toast('ختار صديق أولاً');
      const { message } = await api('/api/messages', { method:'POST',
        body: JSON.stringify({ toId: chatFriend.id, text: sticker, type: 'sticker' }) });
      appendMessage(message);
    } else if (context === 'private') {
      await privateApi('/api/private/messages', { method:'POST', body: JSON.stringify({ text: sticker, type: 'sticker' }) });
      await refreshPrivateMessages();
    } else if (context === 'group') {
      if (!currentGroup) return toast('ختار مجموعة أولاً');
      await api(`/api/groups/${currentGroup.id}/messages`, { method:'POST',
        body: JSON.stringify({ text: sticker, type: 'sticker' }) });
      await refreshGroupMessages();
    } else if (context === 'assistant') {
      if (!currentAssistant) return;
      await api(`/api/assistants/${currentAssistant.id}/messages`, { method:'POST',
        body: JSON.stringify({ text: sticker, type: 'sticker' }) });
      await refreshAssistantMessages();
    }
    speakText(sticker);
  } catch (e) { toast(e.message); }
}
document.querySelectorAll('.sticker-panel').forEach((panel) => {
  const context = panel.id.replace('stickerPanel-', '');
  panel.innerHTML = STICKERS.map((st) => `<button title="ملصق" data-speak="ملصق">${st}</button>`).join('');
  panel.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    panel.classList.add('hidden'); sendSticker(context, b.textContent);
  }));
});
document.querySelectorAll('.sticker-toggle').forEach((b) => b.addEventListener('click', () => {
  const panel = $('#stickerPanel-' + b.dataset.stickers);
  const opening = panel.classList.contains('hidden');
  document.querySelectorAll('.sticker-panel').forEach((x) => x.classList.add('hidden'));
  if (opening) { panel.classList.remove('hidden'); guideSpeak('الملصقات', true); }
}));

// ---------- المفضلة ⭐ ----------
async function loadFavorites() {
  try {
    const { favorites } = await api('/api/favorites');
    const box = $('#favoritesList');
    if (!favorites.length) {
      box.innerHTML = '<p class="note">اضغطي على ⭐ حدا أي رسالة باش تحفظيها هنا.</p>';
      return;
    }
    box.innerHTML = favorites.map((f) => {
      const body = f.kind === 'voice' && f.audioUrl
        ? `<audio controls preload="none" src="${f.audioUrl}?token=${encodeURIComponent(token)}&ptoken=${encodeURIComponent(privateToken)}"></audio>${f.text ? `<div>${esc(f.text)}</div>` : ''}`
        : f.kind === 'sticker'
          ? `<span class="msg-text" style="font-size:2.6rem">${esc(f.text)}</span>`
          : `<span class="msg-text">${esc(f.text)}</span>`;
      return `<div class="fav-row" data-favid="${f.id}"><div class="fav-body">${body}
        <div class="offline">من ${esc(f.fromName || '')}</div></div>
        <button class="btn small danger icon-only" data-favdel="${f.id}" aria-label="حذف" title="حذف" data-speak="حذف">🗑️</button></div>`;
    }).join('');
  } catch {}
}
document.addEventListener('click', async (e) => {
  const star = e.target.closest('.star-btn');
  if (star) {
    try {
      await api('/api/favorites', { method:'POST', body: JSON.stringify({
        kind: star.dataset.favkind, text: star.dataset.favtext,
        audioUrl: star.dataset.favaudio || null, fromName: star.dataset.favfrom,
        sourceKey: star.dataset.favkey }) });
      toast('تحفظات في المفضلة ⭐'); guideSpeak('تحفظات في المفضلة', true);
      loadFavorites();
    } catch (err) { toast(err.message); }
    return;
  }
  const del = e.target.closest('[data-favdel]');
  if (del) {
    try {
      await api('/api/favorites/' + del.dataset.favdel, { method:'DELETE' });
      toast('تحذفات من المفضلة'); loadFavorites();
    } catch (err) { toast(err.message); }
  }
});

// ---------- الحالات 🌅 ----------
let statusesCache = [];
async function loadStatuses() {
  try {
    const { statuses } = await api('/api/statuses');
    statusesCache = statuses;
    const byUser = new Map();
    for (const st of statuses) if (!byUser.has(st.user.id)) byUser.set(st.user.id, st);
    const strip = $('#statusStrip');
    strip.innerHTML = [...byUser.values()].map((st) => `
      <button class="status-item" data-status-user="${st.user.id}">
        <div class="status-ring">${avatarHtml(st.user)}</div>
        <span>${st.user.id === me.id ? 'حالتي' : esc(st.user.name)}</span>
      </button>`).join('') || '<p class="note">ما كاين حتى حالة دابا. نشري حالتك الأولى 🌅</p>';
    strip.querySelectorAll('[data-status-user]').forEach((b) =>
      b.addEventListener('click', () => viewStatuses(b.dataset.statusUser)));
  } catch {}
}
function viewStatuses(userId) {
  const list = statusesCache.filter((st) => st.user.id === userId);
  if (!list.length) return;
  const author = list[0].user;
  guideSpeak(userId === me.id ? 'حالاتك' : `حالات ${author.name}`);
  const viewer = $('#statusViewer');
  viewer.classList.remove('hidden');
  viewer.innerHTML = `<h3>${userId === me.id ? 'حالاتك' : 'حالات ' + esc(author.name)}</h3>` + list.map((st) => {
    const when = new Date(st.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
    let body = '';
    if (st.type === 'text' || st.type === 'photo' && st.text)
      body += `<div class="status-text"><span class="msg-text">${esc(st.text)}</span></div>`;
    if (st.type === 'photo')
      body += `<img src="${st.photoUrl}?token=${encodeURIComponent(token)}" alt="صورة الحالة">`;
    if (st.type === 'voice')
      body += `<audio controls src="${st.audioUrl}?token=${encodeURIComponent(token)}"></audio>`;
    const del = userId === me.id ? `<button class="btn small icon-only" data-statushl="${st.id}" aria-label="أبرز الحالات" title="أبرز الحالات" data-speak="أبرز الحالات">⭐</button><button class="btn small danger icon-only" data-statusdel="${st.id}" aria-label="حذف" title="حذف" data-speak="حذف">🗑️</button>` : '';
    return `<div class="fav-row"><div class="fav-body">${body}<div class="offline">${when}</div></div>${del}</div>`;
  }).join('') + '<button class="btn small icon-only" id="statusViewerClose" aria-label="سد" title="سد" data-speak="سد">✖️</button>';
  $('#statusViewerClose').addEventListener('click', () => viewer.classList.add('hidden'));
  viewer.querySelectorAll('[data-statusdel]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await api('/api/statuses/' + b.dataset.statusdel, { method:'DELETE' });
      toast('تحذفات الحالة'); viewer.classList.add('hidden'); loadStatuses();
    } catch (err) { toast(err.message); }
  }));
  const firstText = list.find((st) => st.text);
  if (firstText) setTimeout(() => speakText(firstText.text), 600);
}
async function postStatus(payload, label) {
  try {
    payload.audience = ($('#statusAudience') || {}).value || 'friends';
    await api('/api/statuses', { method:'POST', body: JSON.stringify(payload) });
    toast('تنشرات الحالة 🌅'); guideSpeak('تنشرات حالتك', true);
    loadStatuses();
  } catch (e) { toast(e.message); }
}
$('#statusTextBtn').addEventListener('click', () => {
  const text = $('#statusTextInput').value.trim();
  if (!text) return toast('كتب الحالة أولاً');
  $('#statusTextInput').value = '';
  postStatus({ type:'text', text });
});
function resizeImageFile(file, maxSize, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale); canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
$('#statusPhotoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const dataUrl = await resizeImageFile(file, 1080);
    await postStatus({ type:'photo', photoBase64: dataUrl.split(',')[1], mime:'image/jpeg',
      text: $('#statusTextInput').value.trim() });
    $('#statusTextInput').value = '';
  } catch { toast('الصورة ما تقراتش، عاود المحاولة'); }
});
let statusRec = null;
$('#statusVoiceBtn').addEventListener('click', async () => {
  const btn = $('#statusVoiceBtn');
  if (statusRec && statusRec.state === 'recording') { statusRec.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const chunks = []; const startedAt = Date.now();
    statusRec = new MediaRecorder(stream);
    statusRec.ondataavailable = (ev) => chunks.push(ev.data);
    statusRec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      btn.textContent = '🎙️';
      let blob = new Blob(chunks, { type: statusRec.mimeType || 'audio/webm' });
      if (blob.size < 800) return toast('المقطع قصير بزاف، عاود');
      if (settings.voiceEffect && settings.voiceEffect !== 'natural') {
        try { blob = await transformVoiceBlob(blob, settings.voiceEffect); } catch {}
      }
      postStatus({ type:'voice', audioBase64: await blobToBase64(blob), mime: blob.type,
        duration: (Date.now() - startedAt) / 1000 });
    };
    statusRec.start();
    btn.textContent = '🔴🎙️';
    toast('هضري دابا 🎙️');
    setTimeout(() => { if (statusRec && statusRec.state === 'recording') statusRec.stop(); }, 60000);
  } catch { toast('خاصك تعطي إذن الميكروفون 🎙️'); }
});

// ---------- الصورة الشخصية ----------
const AVATAR_EMOJIS = ['💗','🌸','🌹','🦋','⭐','🌙','😊','🥰','👑','🎀'];
function renderAvatarPicker() {
  const row = $('#avatarEmojiRow'); if (!row) return;
  row.innerHTML = AVATAR_EMOJIS.map((e) => `<button title="صورة شخصية" data-speak="صورة شخصية">${e}</button>`).join('');
  row.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => saveAvatar('emoji:' + b.textContent)));
  renderMyAvatar();
}
async function saveAvatar(avatar) {
  try {
    const r = await api('/api/me/avatar', { method:'POST', body: JSON.stringify({ avatar }) });
    me = r.user; renderMyAvatar(); renderAll();
    toast('تبدلات الصورة الشخصية 🖼️'); guideSpeak('تبدلات صورتك الشخصية', true);
  } catch (e) { toast(e.message); }
}
$('#avatarPhotoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try { saveAvatar(await resizeImageFile(file, 256, 0.8)); }
  catch { toast('الصورة ما تقراتش، عاود المحاولة'); }
});


// ---------- المجموعات 👥 ----------
let currentGroup = null, groupPoll = null, groupsCache = [];
function renderGroupPick() {
  const box = $('#groupMembersPick'); if (!box) return;
  box.innerHTML = state.friends.length
    ? '<div class="group-member-pick">' + state.friends.map((f) =>
      `<label><input type="checkbox" value="${f.user.id}"> ${esc(f.user.name)}</label>`).join('') + '</div>'
    : '<p class="note">خاصك أصدقاء أولاً باش تصايب مجموعة.</p>';
}
async function loadGroups() {
  try {
    const { groups } = await api('/api/groups');
    groupsCache = groups;
    $('#groupsList').innerHTML = groups.length ? groups.map((g) => `
      <div class="friend-row${(g.unreadMarked || markedUnread.has(convKey('group', g.id))) ? ' unread-marked' : ''}" data-conv-kind="group" data-conv-target="${g.id}" data-conv-name="${esc(g.name)}"><div class="avatar">👥</div>
        <div class="friend-info"><div>${esc(g.name)}${(g.unreadMarked || markedUnread.has(convKey('group', g.id))) ? ' <span class="unread-dot">🔴</span>' : ''}</div>
        <div class="offline">${g.members.length} أعضاء: ${g.members.map((u) => esc(u.name)).join('، ')}</div></div>
        <button class="btn primary icon-only" data-group="${g.id}" aria-label="دخلي" title="دخلي" data-speak="دخلي">💬</button></div>`).join('')
      : '<p class="note">ما عندك حتى مجموعة دابا.</p>';
    document.querySelectorAll('[data-group]').forEach((b) => b.addEventListener('click', () => {
      const g = groupsCache.find((x) => x.id === b.dataset.group);
      if (g) openGroup(g);
    }));
  } catch {}
}
$('#createGroupBtn').addEventListener('click', async () => {
  const name = $('#groupNameInput').value.trim();
  const memberIds = [...document.querySelectorAll('#groupMembersPick input:checked')].map((i) => i.value);
  if (!name) return toast('كتب اسم المجموعة');
  if (!memberIds.length) return toast('ختار صديق واحد على الأقل');
  try {
    const { group } = await api('/api/groups', { method:'POST', body: JSON.stringify({ name, memberIds }) });
    $('#groupNameInput').value = '';
    toast('تصايبات المجموعة 👥'); guideSpeak(`تصايبات مجموعة ${group.name}`, true);
    await loadGroups(); openGroup(group);
  } catch (e) { toast(e.message); }
});
function groupMsgHtml(m) {
  const time = new Date(m.createdAt).toLocaleTimeString('ar-MA', { hour:'2-digit', minute:'2-digit' });
  const mine = m.fromId === me.id;
  const ticks = (mine && m.type !== 'deleted')
    ? ticksHtml(m.status).replace('data-speak="', `data-speak="قراها ${m.readCount || 0} من ${(m.memberCount || 1) - 1}، `) : '';
  const SENDER_COLORS = [['#c8e6c9','#0f3d24'],['#bbdefb','#0d2b52'],['#ffe0b2','#4e2600'],
    ['#e1bee7','#2c1454'],['#b2dfdb','#004d40'],['#ffcdd2','#4d0d0d'],
    ['#fff9c4','#4a3a00'],['#d7ccc8','#3e2723']];
  let senderStyle = '', senderInk = '';
  if (!mine && m.fromId) {
    let hash = 0; for (const ch of m.fromId) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    const [bg, ink] = SENDER_COLORS[hash % SENDER_COLORS.length];
    senderStyle = ` style="--sender-bg:${bg};--sender-ink:${ink}"`;
    senderInk = ink;
  }
  const who = mine ? '' : `<div class="voice-label sender-name" style="color:${senderInk}">${esc(m.from ? m.from.name : '')}</div>`;
  const delBtn = mine ? `<button class="del-btn" title="حذف للجميع" data-delkind="group" data-delid="${m.id}" data-speak="حذف للجميع">🗑️</button>` : '';
  if (m.type === 'deleted')
    return `<div class="bubble deleted-bubble" data-gmid="${m.id}" ${msgData(m)}>🚫 تحذفات الرسالة<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'sticker')
    return `<div class="bubble sticker-bubble ${mine ? 'mine' : 'sender-colored'}"${mine ? '' : senderStyle} data-gmid="${m.id}" ${msgData(m)}>${who}<span class="msg-text">${esc(m.text)}</span>${starBtn('sticker', m.text, '', m.from ? m.from.name : '', 'group:' + m.id)}${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'photo')
    return `<div class="bubble ${mine ? 'mine' : 'sender-colored'}"${mine ? '' : senderStyle} data-gmid="${m.id}" ${msgData(m)}>${who}<img class="msg-photo" src="${m.photoUrl}?token=${encodeURIComponent(token)}"><span class="msg-text">${esc(m.text || '')}</span>${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  if (m.type === 'voice')
    return `<div class="bubble ${mine ? 'mine' : 'sender-colored'}"${mine ? '' : senderStyle} data-gmid="${m.id}" ${msgData(m)}>${who}<audio controls preload="none" src="${m.audioUrl}?token=${encodeURIComponent(token)}"></audio>${starBtn('voice', '', m.audioUrl, m.from ? m.from.name : '', 'group:' + m.id)}${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
  return `<div class="bubble ${mine ? 'mine' : 'sender-colored'}"${mine ? '' : senderStyle} data-gmid="${m.id}" ${msgData(m)}>${who}<span class="msg-text">${esc(m.text)}</span><button class="speak-btn" title="اسمع الرسالة" data-speak="اسمع الرسالة">🔊</button>${starBtn('text', m.text, '', m.from ? m.from.name : '', 'group:' + m.id)}${delBtn}<span class="time">${m.pinned ? '📌 ' : ''}${time}${m.editedAt ? ' · معدّلة' : ''}${ticks}</span></div>`;
}
async function refreshGroupMessages() {
  if (!currentGroup) return;
  try {
    const { group, messages } = await api(`/api/groups/${currentGroup.id}/messages`);
    currentGroup = group;
    const onlineN = group.members.filter((u) => u.online).length;
    $('#groupMembersLabel').textContent = group.members.map((u) => u.name).join('، ')
      + ` · 🟢 ${onlineN} متصل`;
    $('#groupMembersLabel').dataset.speak = `مجموعة، ${onlineN} متصل الآن`;
    refreshBadges(false);
    const box = $('#groupMessages');
    const html = messages.map(groupMsgHtml).join('') || '<p class="note">بداو المحادثة 👋</p>';
    if (box.innerHTML !== html) { box.innerHTML = html; box.scrollTop = box.scrollHeight; }
  } catch (e) { toast(e.message); }
}
async function openGroup(g) {
  currentGroup = g;
  showTab('chat', true);
  enterChatFull('group');
  guideSpeak(`مجموعة ${g.name}`);
  $('#groupChatBox').classList.remove('hidden');
  $('#groupName').textContent = g.name;
  await refreshGroupMessages();
  clearInterval(groupPoll);
  groupPoll = setInterval(() => {
    if (currentGroup && !$('#groupChatBox').classList.contains('hidden')) refreshGroupMessages();
  }, 5000);
  $('#groupChatBox').scrollIntoView({ behavior: 'smooth' });
}
$('#groupBackBtn').addEventListener('click', () => {
  exitChatFull();
  currentGroup = null; clearInterval(groupPoll);
  $('#groupChatBox').classList.add('hidden'); guideSpeak('المجموعات', true);
});
$('#groupLeaveBtn').addEventListener('click', async () => {
  if (!currentGroup || !confirm(`تبغي تخرجي من مجموعة ${currentGroup.name}؟`)) return;
  try {
    await api(`/api/groups/${currentGroup.id}/leave`, { method:'POST', body:'{}' });
    currentGroup = null; $('#groupChatBox').classList.add('hidden'); exitChatFull();
    toast('خرجتي من المجموعة'); loadGroups();
  } catch (e) { toast(e.message); }
});
async function sendGroupText() {
  const text = $('#groupMsgInput').value.trim();
  if (!text || !currentGroup) return;
  try {
    await api(`/api/groups/${currentGroup.id}/messages`, { method:'POST', body: JSON.stringify({ text }) });
    $('#groupMsgInput').value = '';
    $('#groupMsgInput').dispatchEvent(new Event('input'));
    await refreshGroupMessages();
  } catch (e) { toast(e.message); }
}
$('#groupSendBtn').addEventListener('click', sendGroupText);
$('#groupMsgInput').addEventListener('input', (e) => {
  const has = !!e.target.value.trim();
  $('#groupSendBtn').classList.toggle('hidden', !has);
  $('#groupTalkBtn').classList.toggle('hidden', has);
});
$('#groupMsgInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendGroupText(); });
setupTalkButton($('#groupTalkBtn'), () => currentGroup, async (payload) => {
  await api(`/api/groups/${currentGroup.id}/voice`, { method:'POST', body: JSON.stringify(payload) });
  await refreshGroupMessages();
});

// ---------- الصور في المحادثات 📷 ----------
async function sendPhoto(context, file) {
  if (!file) return;
  try {
    const dataUrl = await resizeImageFile(file, 1080);
    const payload = { photoBase64: dataUrl.split(',')[1], mime: 'image/jpeg', text: '' };
    if (context === 'chat') {
      if (!chatFriend) return toast('ختار صديق أولاً');
      const { message } = await api('/api/photo', { method:'POST', body: JSON.stringify({ toId: chatFriend.id, ...payload, viewOnce: !!window.viewOncePhoto }) });
      appendMessage(message);
    } else if (context === 'private') {
      await privateApi('/api/private/photo', { method:'POST', body: JSON.stringify(payload) });
      await refreshPrivateMessages();
    } else if (context === 'assistant') {
      if (!currentAssistant) return;
      await api(`/api/assistants/${currentAssistant.id}/photo`, { method:'POST', body: JSON.stringify(payload) });
      await refreshAssistantMessages();
    } else if (context === 'group') {
      if (!currentGroup) return toast('ختار مجموعة أولاً');
      await api(`/api/groups/${currentGroup.id}/photo`, { method:'POST', body: JSON.stringify(payload) });
      await refreshGroupMessages();
    }
    toast('تصيفطات الصورة 📷');
  } catch (e) { toast(e.message || 'الصورة ما تصيفطاتش'); }
}
[['#chatPhotoInput','chat'], ['#privatePhotoInput','private'],
 ['#assistantPhotoInput','assistant'], ['#groupPhotoInput','group']].forEach(([sel, ctx]) => {
  $(sel).addEventListener('change', (e) => { sendPhoto(ctx, e.target.files[0]); e.target.value = ''; });
});

// ---------- البحث في المحادثة 🔍 ----------
function wireSearch(inputSel, boxSel) {
  const input = $(inputSel), box = $(boxSel);
  if (!input || !box) return;
  input.addEventListener('input', () => {
    const q = input.value.trim();
    let found = 0;
    box.querySelectorAll('.bubble').forEach((b) => {
      const hit = !q || b.textContent.includes(q);
      b.style.display = hit ? '' : 'none';
      if (hit && q) found++;
    });
    if (q) input.title = `تلقاو ${found} رسالة`;
  });
  input.addEventListener('change', () => {
    if (input.value.trim()) guideSpeak(input.title || 'البحث سالا', true);
  });
}
wireSearch('#chatSearchInput', '#messages');
wireSearch('#privateSearchInput', '#privateMessages');
wireSearch('#assistantSearchInput', '#assistantMessages');
wireSearch('#groupSearchInput', '#groupMessages');

// ---------- تثبيت المحادثة 📌 ----------
$('#chatPinBtn').addEventListener('click', () => {
  if (!chatFriend) return;
  settings.pinned = settings.pinned || [];
  const i = settings.pinned.indexOf(chatFriend.id);
  if (i >= 0) { settings.pinned.splice(i, 1); toast('تحيد التثبيت 📌'); guideSpeak('تحيد تثبيت المحادثة', true); }
  else { settings.pinned.push(chatFriend.id); toast('تثبتات المحادثة الفوق 📌'); guideSpeak('تثبتات المحادثة الفوق', true); }
  saveSettings(); renderAll();
});

// ---------- حذف الرسالة للجميع 🗑️ ----------
document.addEventListener('click', async (e) => {
  const b = e.target.closest('.del-btn');
  if (!b) return;
  if (!confirm('تحذفي هاد الرسالة عند الجميع؟')) return;
  const { delkind, delid } = b.dataset;
  try {
    if (delkind === 'chat') { await api('/api/messages/' + delid, { method:'DELETE' }); if (chatFriend) openChat(chatFriend); }
    else if (delkind === 'private') { await privateApi('/api/private/messages/' + delid, { method:'DELETE' }); refreshPrivateMessages(); }
    else if (delkind === 'assistant') { await api('/api/assistants/messages/' + delid, { method:'DELETE' }); refreshAssistantMessages(); }
    else if (delkind === 'group') { await api('/api/groups/messages/' + delid, { method:'DELETE' }); refreshGroupMessages(); }
    toast('تحذفات الرسالة عند الجميع 🗑️');
  } catch (err) { toast(err.message); }
});

// ---------- الرسائل المجدولة ⏰ ----------
document.querySelectorAll('[data-schedule]').forEach((b) => b.addEventListener('click', () => {
  const row = $('#scheduleRow-' + b.dataset.schedule);
  row.classList.toggle('hidden');
  if (!row.classList.contains('hidden')) guideSpeak('ختاري الوقت اللي بغيتي الرسالة توصل فيه', true);
}));
document.querySelectorAll('[data-schedule-confirm]').forEach((b) => b.addEventListener('click', async () => {
  const context = b.dataset.scheduleConfirm;
  const at = $('#scheduleAt-' + context).value;
  const inputs = { chat:'#msgInput', private:'#privateMsgInput', assistant:'#assistantMsgInput', group:'#groupMsgInput' };
  const text = $(inputs[context]).value.trim();
  if (!text) return toast('كتب الرسالة أولاً');
  if (!at) return toast('ختار الوقت أولاً');
  const sendAt = new Date(at).getTime();
  if (!sendAt || sendAt <= Date.now()) return toast('الوقت خاصو يكون في المستقبل');
  const target = context === 'chat' ? { targetType:'friend', targetId: chatFriend && chatFriend.id }
    : context === 'private' ? { targetType:'private', targetId:'muse' }
    : context === 'assistant' ? { targetType:'assistant', targetId: currentAssistant && currentAssistant.id }
    : { targetType:'group', targetId: currentGroup && currentGroup.id };
  if (!target.targetId) return toast('ختار المحادثة أولاً');
  try {
    if (context === 'private')
      await privateApi('/api/scheduled', { method:'POST', body: JSON.stringify({ ...target, text, sendAt }) });
    else
      await api('/api/scheduled', { method:'POST', body: JSON.stringify({ ...target, text, sendAt }) });
    $(inputs[context]).value = '';
    $(inputs[context]).dispatchEvent(new Event('input'));
    $('#scheduleRow-' + context).classList.add('hidden');
    const when = new Date(sendAt).toLocaleString('ar-MA');
    toast(`⏰ غادي توصل الرسالة في ${when}`);
    guideSpeak('تجدولات الرسالة، غادي توصل في الوقت اللي اخترتي', true);
  } catch (err) { toast(err.message); }
}));



// ---------- المنصات 🌐 جوجل/تيك توك/فيسبوك/إنستغرام ----------
function openPlatformSearch(key, kind) {
  const input = $('#platformSearch-' + key);
  const q = input ? input.value.trim() : '';
  const plat = window.PLATFORMS && window.PLATFORMS[key];
  if (!plat) return;
  if (!q) { guideSpeak(`كتبي شنو بغيتي تقلبي عليه في ${plat.name}`, true); if (input) input.focus(); return; }
  const url = kind && plat[kind] ? plat[kind](q) : plat.search(q);
  guideSpeak(`كنقلب على ${q} في ${plat.name}، غادي يتحل في ${plat.name}`, true);
  window.open(url, '_blank', 'noopener');
}
document.querySelectorAll('[data-platform-search]').forEach((b) => b.addEventListener('click', () => openPlatformSearch(b.dataset.platformSearch)));
document.querySelectorAll('[data-google-kind]').forEach((b) => b.addEventListener('click', () => openPlatformSearch('google', b.dataset.googleKind)));
['google','youtube','tiktok','facebook','instagram'].forEach((key) => {
  const input = $('#platformSearch-' + key);
  if (input) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') openPlatformSearch(key); });
});
document.querySelectorAll('[data-platform-videos]').forEach((b) => b.addEventListener('click', () => {
  guideSpeak('الفيديوهات', true);
  showTab('videos', true);
}));

// فيديو برابط 🔗: غير تضمينات رسمية من الخادم، تحقق إضافي من المضيف
const EMBED_PREFIXES = ['https://www.youtube-nocookie.com/embed/','https://www.tiktok.com/embed/v2/',
  'https://www.instagram.com/reel/','https://www.facebook.com/plugins/video.php?'];
function embedHtml(v) {
  const e = v && v.embed;
  if (!e || !EMBED_PREFIXES.some((pre) => String(e.embedUrl || '').startsWith(pre))) return '';
  return `<iframe class="embed-frame embed-${esc(e.provider)}" src="${esc(e.embedUrl)}" title="فيديو" loading="lazy"
    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
    allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}
function videoMediaHtml(v, cls = '') {
  return v.embed ? embedHtml(v)
    : `<video class="${cls}" src="${v.fileUrl}?token=${encodeURIComponent(token)}" loop muted playsinline preload="metadata"></video>`;
}
function embedSourceBtn(v) {
  return v.embed ? `<a class="embed-source" href="${esc(v.embed.sourceUrl)}" target="_blank" rel="noopener"
    aria-label="المصدر، كيتحل برا التطبيق" title="المصدر ↗" data-speak="المصدر">↗️</a>` : '';
}

async function loadPlatformVideos(key, areaId) {
  const area = areaId ? $('#' + areaId) : $('#platformVideos-' + key);
  if (!area) return;
  try {
    const { videos } = await api((window.guestMode ? '/api/guest/videos?page=' : '/api/videos?page=') + key);
    area.innerHTML = videos.length ? videos.slice(0, 10).map((v) => `
      <article class="reel" data-vid="${v.id}">
        ${videoMediaHtml(v)}
        <div class="reel-info">
          <div class="friend-row" style="border:none;padding:0">${avatarHtml(v.user)}
            <div class="friend-info"><div>${esc(v.user.name)}</div></div></div>
          ${v.likedBy && v.likedBy.length ? `<p class="note">❤️ عجبات ${v.likedBy.map(esc).join('، ')}</p>` : ''}
          ${v.caption ? `<p class="bubble" style="max-width:100%"><span class="msg-text">${esc(v.caption)}</span><button class="speak-btn" title="اسمع العنوان" data-speak="اسمع العنوان">🔊</button></p>` : ''}
          <p class="note">قلّبي لفوق للفيديو اللي بعدو · اضغطي على الفيديو للصوت 🔊</p>
        </div>
        <div class="reel-actions">
          <button data-pvlike="${v.id}" class="${v.likedByMe ? 'liked' : ''}" title="إعجاب" data-speak="إعجاب">❤️<br>${v.likes}</button>
          <button data-pvcomment="${v.id}" title="تعليقات" data-speak="تعليقات">💬<br>${v.comments}</button>
          <button data-pvshare="${v.id}" data-caption="${esc(v.caption || '')}" title="مشاركة" data-speak="مشاركة">↗️</button>
          <button data-pvsave="${v.id}" title="حفظ" data-speak="حفظ">🔖</button>${embedSourceBtn(v)}
        </div>
      </article>`).join('')
      : '<p class="note" style="color:#fff;padding:16px">ما كاين حتى فيديو في التطبيق دابا. نشري أول فيديو من صفحة تيك توك 🎬</p>';
    area.querySelectorAll('video').forEach((vid) => vid.addEventListener('click', () => {
      if (vid.muted) { vid.muted = false; vid.play().catch(() => {}); toast('🔊 الصوت خدام'); }
      else if (vid.paused) vid.play().catch(() => {}); else vid.pause();
    }));
    // تشغيل تلقائي للريل اللي باين
    const obs = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const vid = en.target.querySelector('video'); if (!vid) continue;
        if (en.isIntersecting && en.intersectionRatio > 0.6) vid.play().catch(() => {}); else vid.pause();
      }
    }, { root: area, threshold: [0.6] });
    area.querySelectorAll('.reel').forEach((r) => obs.observe(r));
    area.querySelectorAll('[data-pvlike]').forEach((b) => b.addEventListener('click', async () => {
      try { const { video } = await api(`/api/videos/${b.dataset.pvlike}/like`, { method:'POST', body:'{}' });
        b.innerHTML = `❤️<br>${video.likes}`; b.classList.toggle('liked', video.likedByMe);
        if (video.likedByMe) speakText('❤️'); } catch (e) { toast(e.message); }
    }));
    area.querySelectorAll('[data-pvsave]').forEach((b) => b.addEventListener('click', async () => {
      try { await api(`/api/videos/${b.dataset.pvsave}/save`, { method:'POST', body:'{}' }); toast('🔖 تحفظ في المفضلة'); } catch (e) { toast(e.message); }
    }));
    area.querySelectorAll('[data-pvshare]').forEach((b) => b.addEventListener('click', async () => {
      const text = `شوف هاد الفيديو في تطبيق تواصل وفاء 🎬 ${b.dataset.caption}\n${location.origin}`;
      if (navigator.share) navigator.share({ title:'تواصل وفاء', text }).catch(() => {});
      else { await navigator.clipboard.writeText(text).catch(() => {}); toast('تنسخ الرابط 📋'); }
    }));
    area.querySelectorAll('[data-pvcomment]').forEach((b) => b.addEventListener('click', () => showPage(2)));
  } catch (e) { area.innerHTML = '<p class="note" style="color:#fff;padding:16px">ما قدرناش نجيبو الفيديوهات دابا.</p>'; }
}
function showPlatform(key, silent = false) {
  currentPlatform = key;
  document.querySelectorAll('.platform-screen').forEach((el) => el.classList.toggle('hidden', el.id !== 'platform-' + key));
  document.querySelectorAll('[data-platform-tab]').forEach((b) => b.classList.toggle('active', b.dataset.platformTab === key));
  const plat = window.PLATFORMS[key];
  if (!silent && plat) guideSpeak(key === 'google' ? 'خانة جوجل: البحث' : `خانة ${plat.name}: الفيديوهات`, true);
  if (key !== 'google') { loadPlatformVideos(key); if (window.loadPagePosts) loadPagePosts(key); }
}
document.querySelectorAll('[data-platform-tab]').forEach((b) => b.addEventListener('click', () => showPlatform(b.dataset.platformTab)));
document.querySelectorAll('[data-platform-tile]').forEach((b) => b.addEventListener('click', () => {
  const key = b.dataset.platformTile;
  showTab('platforms', true);
  showPlatform(key);
  if (key === 'google') { const input = $('#platformSearch-google'); if (input) setTimeout(() => input.focus(), 350); }
}));

// ---------- الفيديوهات 🎬 (ريلز) ----------
let videosCache = [], videoObserver = null;
let videoQuery = '', videoSource = 'all';
const VIDEO_SOURCES = {
  youtube: { name:'يوتيوب', icon:'youtube', url:(q) => 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q) },
  tiktok: { name:'تيك توك', icon:'tiktok', url:(q) => 'https://www.tiktok.com/search?q=' + encodeURIComponent(q) },
  instagram: { name:'إنستغرام', icon:'instagram', url:(q) => 'https://www.instagram.com/explore/search/keyword/?q=' + encodeURIComponent(q) },
  facebook: { name:'فيسبوك', icon:'facebook', url:(q) => 'https://www.facebook.com/search/videos/?q=' + encodeURIComponent(q) },
};
function renderExternalVideoResults() {
  const box = $('#videoExternalResults');
  if (!videoQuery || videoSource === 'app') { box.innerHTML = ''; return; }
  const keys = videoSource === 'all' ? Object.keys(VIDEO_SOURCES) : [videoSource];
  box.innerHTML = keys.map((k) => {
    const src = VIDEO_SOURCES[k];
    return `<div class="external-video-card"><svg class="app-icon huge" aria-hidden="true"><use href="#icon-${src.icon}"></use></svg>
      <div class="fav-body"><b>${src.name}</b>
      <div class="bubble" style="max-width:100%"><span class="msg-text">«${esc(videoQuery)}»</span><button class="speak-btn" title="اسمع" data-speak="اسمع">🔊</button></div></div>
      <a class="btn primary small icon-action" href="${src.url(videoQuery)}" target="_blank" rel="noopener" aria-label="بحث ${src.name}، كيتحل في ${src.name}" title="كيتحل في ${src.name} ↗"><svg class="app-icon big" aria-hidden="true"><use href="#icon-videos"></use></svg></a></div>`;
  }).join('');
}
async function runVideoSearch() {
  videoQuery = $('#videoSearchInput').value.trim();
  guideSpeak(videoQuery ? `كنقلب على ${videoQuery}` : 'الفيديوهات', true);
  renderExternalVideoResults();
  await loadVideos();
}
$('#videoSearchBtn').addEventListener('click', runVideoSearch);
$('#videoSearchInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') runVideoSearch(); });
document.querySelectorAll('#videoSourceTabs button').forEach((b) => b.addEventListener('click', () => {
  videoSource = b.dataset.vsource;
  document.querySelectorAll('#videoSourceTabs button').forEach((x) => x.classList.toggle('active', x === b));
  guideSpeak(b.textContent.trim(), true);
  renderExternalVideoResults();
  loadVideos();
}));
async function loadVideos() {
  try {
    const { videos } = await api((window.guestMode ? '/api/guest/videos?page=tiktok' : '/api/videos?page=tiktok') + (videoQuery ? '&q=' + encodeURIComponent(videoQuery) : ''));
    videosCache = videos;
    const feed = $('#videoFeed');
    feed.innerHTML = videos.length ? videos.map((v) => `
      <article class="reel" data-vid="${v.id}">
        ${videoMediaHtml(v, 'vfilter-' + (v.filter || 'none'))}
        <div class="reel-info">
          <div class="friend-row" style="border:none;padding:0">
            ${avatarHtml(v.user)}
            <div class="friend-info"><div>${esc(v.user.name)}</div>
            <div class="offline">${new Date(v.createdAt).toLocaleString('ar-MA')}</div></div>
          </div>
          ${v.likedBy && v.likedBy.length ? `<p class="note">❤️ عجبات ${v.likedBy.map(esc).join('، ')}</p>` : ''}
          ${v.caption ? `<p class="bubble" style="max-width:100%"><span class="msg-text">${esc(v.caption)}</span><button class="speak-btn" title="اسمع العنوان" data-speak="اسمع العنوان">🔊</button></p>` : ''}
          <div class="reel-actions">
            <button data-vlike="${v.id}" class="${v.likedByMe ? 'liked' : ''}">❤️ ${v.likes}</button>
            <button data-vcomments="${v.id}">💬 ${v.comments}</button>
            <button data-vshare="${v.id}" aria-label="بارطاجي" title="بارطاجي" data-speak="بارطاجي">↗️</button>
            <button data-vsave="${v.id}" aria-label="حفظ" title="حفظ" data-speak="حفظ">🔖</button>${embedSourceBtn(v)}
            <button data-vreact="${v.id}" aria-label="تفاعل" title="تفاعل" data-speak="تفاعل">😂</button>
            ${me && v.user.id !== me.id ? `<button data-vfollow="${v.user.id}" aria-label="تبعي" title="تبعي" data-speak="تبعي">${v.following ? '✅' : '➕'}</button>
            <button data-vprofile="${v.user.id}" aria-label="الملف" title="الملف" data-speak="الملف">👤</button>` : ''}
            ${me && v.user.id === me.id ? `<button data-vdel="${v.id}" aria-label="حذف" title="حذف" data-speak="حذف">🗑️</button>` : ''}
          </div>
          <div class="reel-comments hidden" id="vcomments-${v.id}"></div>
        </div>
      </article>`).join('')
      : `<div class="card"><p class="note">${videoQuery ? 'ما تلقى حتى فيديو في التطبيق بهاد الكلمة. جرّبي تفتحي البحث في يوتيوب ولا تيك توك من الفوق 🔍' : 'ما كاين حتى فيديو دابا. نشري أول فيديو 🎬'}</p></div>`;
    feed.querySelectorAll('video').forEach((vid) => {
      vid.addEventListener('click', () => {
        if (vid.muted) { vid.muted = false; vid.play().catch(() => {}); toast('🔊 الصوت خدام'); }
        else if (vid.paused) vid.play().catch(() => {});
        else vid.pause();
      });
    });
    if (videoObserver) videoObserver.disconnect();
    videoObserver = new IntersectionObserver((entries) => {
      for (const en of entries) {
        const vid = en.target.querySelector('video');
        if (!vid) continue;
        if (en.isIntersecting && en.intersectionRatio > 0.55) {
          const v = videosCache.find((x) => x.id === en.target.dataset.vid);
          if (v && en.target.dataset.announced !== '1') {
            en.target.dataset.announced = '1';
            guideSpeak(`فيديو من ${v.user.name}${v.likedBy && v.likedBy.length ? '، عجبات ' + v.likedBy.join(' و') : ''}${v.caption ? '. ' + v.caption : ''}`, true);
          }
          vid.play().catch(() => {});
        } else vid.pause();
      }
    }, { root: feed, threshold: [0.55] });
    feed.querySelectorAll('.reel').forEach((r) => videoObserver.observe(r));
    feed.querySelectorAll('[data-vlike]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const { video } = await api(`/api/videos/${b.dataset.vlike}/like`, { method:'POST', body:'{}' });
        b.textContent = `❤️ ${video.likes}`;
        b.classList.toggle('liked', video.likedByMe);
        if (video.likedByMe) speakText('❤️');
      } catch (e) { toast(e.message); }
    }));
    feed.querySelectorAll('[data-vdel]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('تحذفي هاد الفيديو؟')) return;
      try {
        await api('/api/videos/' + b.dataset.vdel, { method:'DELETE' });
        toast('تحذف الفيديو 🗑️'); loadVideos();
      } catch (e) { toast(e.message); }
    }));
    feed.querySelectorAll('[data-vshare]').forEach((b) => b.addEventListener('click', async () => {
      const v = videosCache.find((x) => x.id === b.dataset.vshare);
      const text = `شوف هاد الفيديو في تطبيق تواصل وفاء 🎬 ${v ? v.caption : ''}\n${v && v.embed ? v.embed.sourceUrl : location.origin}`;
      if (navigator.share) navigator.share({ title:'تواصل وفاء', text }).catch(() => {});
      else { await navigator.clipboard.writeText(text).catch(() => {}); toast('تنسخ الرابط 📋'); }
    }));
    feed.querySelectorAll('[data-vcomments]').forEach((b) => b.addEventListener('click', () => toggleVideoComments(b.dataset.vcomments)));
  } catch (e) { toast(e.message); }
}
async function toggleVideoComments(vid) {
  const box = $('#vcomments-' + vid);
  if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
  try {
    const { comments } = await api(window.guestMode ? `/api/guest/videos/${vid}/comments` : `/api/videos/${vid}/comments`);
    box.innerHTML = comments.map((c) => `
      <div class="fav-row"><div class="fav-body">
        <b>${esc(c.user.name)}</b>
        <span class="bubble" style="max-width:100%"><span class="msg-text">${esc(c.text)}</span><button class="speak-btn" title="اسمع التعليق" data-speak="اسمع التعليق">🔊</button></span>
      </div></div>`).join('') || '<p class="note">ما كاين حتى تعليق، كوني الأولى 💬</p>';
    box.insertAdjacentHTML('beforeend', `
      <div class="reel-comment-add">
        <input type="text" maxlength="500" placeholder="كتب تعليق..." id="vcomment-input-${vid}">
        <button class="btn primary small icon-only" id="vcomment-send-${vid}" aria-label="صيفط" title="صيفط" data-speak="صيفط">➤</button>
      </div>`);
    box.classList.remove('hidden');
    guideSpeak('التعليقات', true);
    $('#vcomment-send-' + vid).addEventListener('click', async () => {
      const input = $('#vcomment-input-' + vid);
      const text = input.value.trim();
      if (!text) return;
      try {
        await api(`/api/videos/${vid}/comments`, { method:'POST', body: JSON.stringify({ text }) });
        box.classList.add('hidden'); toggleVideoComments(vid); loadVideosSoon();
      } catch (e) { toast(e.message); }
    });
  } catch (e) { toast(e.message); }
}
let loadVideosTimer = null;
function loadVideosSoon() { clearTimeout(loadVideosTimer); loadVideosTimer = setTimeout(loadVideos, 800); }
$('#videoUploadInput').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) return toast('الفيديو كبير بزاف، أقصى حد 25 ميغا');
  toast('كنصيفط الفيديو… 🎬');
  try {
    const duration = await new Promise((resolve) => {
      const vid = document.createElement('video');
      vid.preload = 'metadata';
      vid.onloadedmetadata = () => { URL.revokeObjectURL(vid.src); resolve(vid.duration || null); };
      vid.onerror = () => resolve(null);
      vid.src = URL.createObjectURL(file);
    });
    if (duration && duration > 185) return toast('الفيديو طويل بزاف، أقصى حد 3 دقائق');
    await api('/api/videos', { method:'POST', body: JSON.stringify({
      videoBase64: await blobToBase64(file), mime: file.type || 'video/mp4',
      duration, page:'tiktok', caption: $('#videoCaptionInput').value.trim(), filter: ($('#videoFilter') || {}).value || 'none', visibility: ($('#videoVisibility') || {}).value || 'friends' }) });
    $('#videoCaptionInput').value = '';
    toast('تنشر الفيديو 🎬'); guideSpeak('تنشر الفيديو ديالك', true);
    loadVideos();
  } catch (err) { toast(err.message || 'الفيديو ما تصيفطش'); }
});

async function uploadPageVideo(file, page) {
  if (!file) return;
  if (file.size > 25 * 1024 * 1024) return toast('الفيديو كبير بزاف، أقصى حد 25 ميغا');
  toast('كنصيفط الفيديو… 🎬');
  try {
    const visEl = page === 'facebook' ? $('#fbVideoVisibility')
      : document.querySelector(`[data-page-visibility="${page}"]`);
    await api('/api/videos', { method:'POST', body: JSON.stringify({
      videoBase64: await blobToBase64(file), mime: file.type || 'video/mp4', page, caption: '',
      visibility: (visEl || {}).value || 'friends' }) });
    toast('تنشر الفيديو في الصفحة 🎬'); guideSpeak('تنشر الفيديو ديالك في الصفحة', true);
    if (page === 'facebook') loadPlatformVideos('facebook', 'fbReels');
    else loadPlatformVideos(page);
  } catch (err) { toast(err.message || 'الفيديو ما تصيفطش'); }
}
document.querySelectorAll('[data-page-video]').forEach((inp) => inp.addEventListener('change', (e) => {
  const file = e.target.files[0]; e.target.value = ''; uploadPageVideo(file, inp.dataset.pageVideo);
}));
const fbVideoUploadInput = $('#fbVideoUploadInput');
if (fbVideoUploadInput) fbVideoUploadInput.addEventListener('change', (e) => {
  const file = e.target.files[0]; e.target.value = ''; uploadPageVideo(file, 'facebook');
});


// ---------- لصقي رابط فيديو 🔗 يخدم داخل التطبيق ----------
let linkVideoPage = 'tiktok';
document.querySelectorAll('[data-link-video]').forEach((b) => b.addEventListener('click', () => {
  if (window.guestMode) return;
  linkVideoPage = b.dataset.linkVideo;
  const visEl = linkVideoPage === 'facebook' ? $('#fbVideoVisibility')
    : document.querySelector(`[data-page-visibility="${linkVideoPage}"]`);
  if (visEl) $('#linkVideoVisibility').value = visEl.value;
  $('#linkVideoBox').classList.remove('hidden');
  guideSpeak('لصقي رابط الفيديو', true);
  setTimeout(() => $('#linkVideoUrl').focus(), 60);
}));
$('#linkVideoClose').addEventListener('click', () => $('#linkVideoBox').classList.add('hidden'));
$('#linkVideoSend').addEventListener('click', async () => {
  const url = $('#linkVideoUrl').value.trim();
  if (!url) return toast('لصقي الرابط أولا 🔗');
  try {
    await api('/api/videos/link', { method:'POST', body: JSON.stringify({
      url, page: linkVideoPage, caption: $('#linkVideoCaption').value.trim(),
      visibility: $('#linkVideoVisibility').value }) });
    $('#linkVideoUrl').value = ''; $('#linkVideoCaption').value = '';
    $('#linkVideoBox').classList.add('hidden');
    toast('تنشر الفيديو داخل التطبيق 🔗🎬'); guideSpeak('تنشر الفيديو وغادي يخدم داخل التطبيق', true);
    if (linkVideoPage === 'facebook') loadPlatformVideos('facebook', 'fbReels');
    else if (linkVideoPage === 'tiktok') { loadVideos(); loadPlatformVideos('tiktok'); }
    else loadPlatformVideos(linkVideoPage);
  } catch (err) { toast(err.message || 'الرابط ما خدمش'); }
});

// ---------- تصفح كضيف 👀 ----------
window.guestMode = false;
const guestBtn = $('#guestBtn');
if (guestBtn) guestBtn.addEventListener('click', () => {
  window.guestMode = true;
  document.body.classList.add('guest');
  $('#onboarding').classList.add('hidden');
  $('#mainUi').classList.remove('hidden');
  guideSpeak('مرحبا بيك كضيف، كتشوف غير المنشورات والفيديوهات العامة', true);
  showPage(1, true);
  if (window.loadPosts) loadPosts();
});


// ---------- اختيارات الرسالة بالضغط المطول 👆 + رجوع المحادثة ----------
$('#chatBackBtn').addEventListener('click', () => {
  exitChatFull();
  chatFriend = null; $('#chatBox').classList.add('hidden');
  guideSpeak('المحادثات', true);
});
const MSG_KIND_ATTR = [['chat','data-mid'],['group','data-gmid'],
  ['private','data-pmid'],['assistant','data-amid']];
function bubbleInfo(bubble) {
  for (const [kind, attr] of MSG_KIND_ATTR)
    if (bubble.hasAttribute(attr)) {
      const audio = bubble.querySelector('audio');
      const type = bubble.classList.contains('deleted-bubble') ? 'deleted'
        : bubble.classList.contains('ring-bubble') ? 'ring'
        : bubble.classList.contains('sticker-bubble') ? 'sticker'
        : audio ? 'voice' : bubble.querySelector('.msg-photo') ? 'photo' : 'text';
      return { kind, id: bubble.getAttribute(attr), type, bubble,
        mine: bubble.classList.contains('mine') || type === 'ring',
        text: (bubble.querySelector('.msg-text') || {}).textContent || '',
        audioSrc: audio ? audio.src : '',
        createdAt: Number(bubble.dataset.created) || 0,
        deliveredAt: Number(bubble.dataset.delivered) || 0,
        readAt: Number(bubble.dataset.read) || 0,
        status: bubble.dataset.status || '',
        editedAt: Number(bubble.dataset.edited) || 0,
        pinned: !!bubble.dataset.pinned,
        readCount: bubble.dataset.readcount, memberCount: bubble.dataset.membercount };
    }
  return null;
}
const msgApi = (info, action, body) => {
  const path = { chat:`/api/messages/${info.id}/${action}`,
    group:`/api/groups/messages/${info.id}/${action}`,
    private:`/api/private/messages/${info.id}/${action}`,
    assistant:`/api/assistants/messages/${info.id}/${action}` }[info.kind];
  const opts = { method:'POST', body: JSON.stringify(body || {}) };
  return info.kind === 'private' ? privateApi(path, opts) : api(path, opts);
};
function refreshMsgContext(kind) {
  if (kind === 'chat' && chatFriend) openChat(chatFriend);
  else if (kind === 'group') refreshGroupMessages();
  else if (kind === 'private') refreshPrivateMessages();
  else if (kind === 'assistant') refreshAssistantMessages();
}
let msgMenuEl = null, msgMenuInfo = null, voiceChangeState = null;
function closeMsgMenu() {
  if (msgMenuEl) msgMenuEl.remove();
  msgMenuEl = null; msgMenuInfo = null; voiceChangeState = null;
}
function showMsgSheet(title, options) {
  closeMsgMenu();
  msgMenuEl = document.createElement('div');
  msgMenuEl.className = 'msg-menu-overlay';
  msgMenuEl.innerHTML = `<div class="msg-menu" role="dialog" aria-label="${esc(title)}">
    <div class="msg-menu-title">${esc(title)}</div>
    ${options.map((o, i) => `<button class="msg-menu-opt${o.danger ? ' danger' : ''}" data-opt="${i}" data-speak="${esc(o.label)}">${o.icon} ${esc(o.label)}</button>`).join('')}
    <button class="msg-menu-opt cancel" data-opt="-1" data-speak="إلغاء">✖️ إلغاء</button></div>`;
  document.body.appendChild(msgMenuEl);
  msgMenuEl.addEventListener('click', async (e) => {
    if (e.target === msgMenuEl) return closeMsgMenu();
    const btn = e.target.closest('[data-opt]'); if (!btn) return;
    const i = Number(btn.dataset.opt);
    if (i < 0) return closeMsgMenu();
    const opt = options[i];
    guideSpeak(opt.label, true);
    try { await opt.run(); } catch (err) { toast(err.message); }
  });
  guideSpeak(title + ': ' + options.map((o) => o.label).join('، '), true);
  vibrate(40);
}
const fmtWhen = (t) => t ? new Date(t).toLocaleString('ar-MA') : 'مازال';
function openMsgMenu(info) {
  if (!info || info.type === 'deleted') return;
  msgMenuInfo = info;
  const age = Date.now() - info.createdAt;
  const opts = [];
  const done = (msg) => { closeMsgMenu(); toast(msg); guideSpeak(msg, true); refreshMsgContext(info.kind); };
  if (info.type === 'text' || info.type === 'sticker')
    opts.push({ icon:'🔊', label:'سماع', run: () => { closeMsgMenu(); speakText(info.text); } });
  if (info.type === 'voice')
    opts.push({ icon:'🔊', label:'سماع المقطع', run: () => {
      closeMsgMenu(); const a = info.bubble.querySelector('audio');
      if (a) a.play().catch(() => toast('ما قدرتش نشغل الصوت')); } });
  opts.push({ icon:'↩️', label:'رد', run: () => {
    closeMsgMenu();
    if (info.kind === 'chat') {
      window.quoteMsgId = info.id;
      const qb = $('#quoteBar');
      qb.textContent = `↩️ كتردي على: ${info.text || 'رسالة'}`;
      qb.classList.remove('hidden'); $('#msgInput').focus();
    } else {
      const input = { group:'#groupMsgInput', private:'#privateMsgInput',
        assistant:'#assistantMsgInput' }[info.kind];
      const el = $(input);
      el.value = `↩️ «${(info.text || 'مقطع صوتي').slice(0, 60)}» `;
      el.focus(); el.dispatchEvent(new Event('input'));
    }
    guideSpeak('كتبي الرد ديالك', true);
  }});
  if (info.kind === 'chat')
    opts.push({ icon:'❤️', label:'تفاعل', run: async () => {
      await api(`/api/messages/${info.id}/react`, { method:'POST',
        body: JSON.stringify({ reaction:'❤️' }) });
      done('تفاعلتي ❤️'); } });
  opts.push({ icon:'➡️', label:'تحويل', run: async () => {
    if (info.kind === 'private' && !confirm('هادي من محادثتك الخاصة، متأكدة تحوّليها لصديق؟')) return;
    const names = state.friends.map((f, i) => `${i + 1}. ${f.user.name}`).join('\n');
    const pick = prompt(`لمن بغيتي تحوّلي الرسالة؟\n${names}\nكتبي الرقم:`);
    const target = state.friends[Number(pick) - 1]?.user;
    if (!target) return closeMsgMenu();
    await msgApi(info, 'forward', { toId: target.id });
    done(`تحوّلات الرسالة لـ ${target.name} ➡️`);
  }});
  opts.push({ icon:'⭐', label:'المفضلة', run: async () => {
    const star = info.bubble.querySelector('.star-btn');
    closeMsgMenu();
    if (star) star.click();
    else {
      await api('/api/favorites', { method:'POST', body: JSON.stringify({
        kind: info.type, text: info.text, audioUrl: '', fromName: '',
        sourceKey: info.kind + ':' + info.id }) });
      toast('تحفظات في المفضلة ⭐'); guideSpeak('تحفظات في المفضلة', true);
    }
  }});
  if (info.text)
    opts.push({ icon:'📋', label:'نسخ', run: async () => {
      try { await navigator.clipboard.writeText(info.text); }
      catch { prompt('نسخي الرسالة:', info.text); }
      done('تنسخات الرسالة 📋'); } });
  opts.push({ icon:'📌', label: info.pinned ? 'حيد التثبيت' : 'تثبيت', run: async () => {
    const r = await msgApi(info, 'pin');
    done(r.pinned ? 'تثبتات الرسالة 📌' : 'تحيد التثبيت 📌'); } });
  if (info.mine && info.type === 'text' && age <= 15 * 60e3)
    opts.push({ icon:'✏️', label:'تعديل', run: async () => {
      const text = prompt('عدّلي الرسالة:', info.text);
      if (text === null || !text.trim()) return closeMsgMenu();
      await msgApi(info, 'edit', { text: text.trim() });
      done('تعدلات الرسالة ✏️'); } });
  if (info.mine && info.type === 'voice')
    opts.push({ icon:'🎙️', label:'تغيير الصوت', run: () => openVoiceChange(info) });
  opts.push({ icon:'ℹ️', label:'معلومات', run: () => {
    const lines = [`تصيفطات: ${fmtWhen(info.createdAt)}`];
    if (info.mine) {
      lines.push(`وصلات: ${fmtWhen(info.deliveredAt)}`);
      if (info.kind === 'group' && info.memberCount)
        lines.push(`قراها ${info.readCount || 0} من ${Math.max(0, Number(info.memberCount) - 1)}`);
      else lines.push(`تقرأت: ${fmtWhen(info.readAt)}`);
    }
    if (info.editedAt) lines.push(`تعدلات: ${fmtWhen(info.editedAt)}`);
    closeMsgMenu(); alert('ℹ️ ' + lines.join('\n')); guideSpeak(lines.join('. '), true);
  }});
  if (info.mine && age <= 48 * 3600e3)
    opts.push({ icon:'🗑️', label:'حذف لدى الجميع', danger:true, run: async () => {
      if (!confirm('تحذفي هاد الرسالة عند الجميع؟')) return closeMsgMenu();
      const path = { chat:'/api/messages/', group:'/api/groups/messages/',
        private:'/api/private/messages/', assistant:'/api/assistants/messages/' }[info.kind] + info.id;
      if (info.kind === 'private') await privateApi(path, { method:'DELETE' });
      else await api(path, { method:'DELETE' });
      done('تحذفات الرسالة عند الجميع 🗑️'); } });
  opts.push({ icon:'🗑️', label:'حذف لديّ', danger:true, run: async () => {
    if (!confirm('تحذفي هاد الرسالة غير عندك؟')) return closeMsgMenu();
    await msgApi(info, 'delete-me');
    info.bubble.remove();
    done('تحذفات الرسالة لديك 🗑️'); } });
  const readSpoken = !info.mine ? 'هاد الرسالة مقروءة'
    : info.kind === 'group' && info.memberCount
      ? (Number(info.readCount || 0) >= Math.max(0, Number(info.memberCount) - 1)
          && Number(info.memberCount) > 1
          ? 'هاد الرسالة مقروءة من عند كلشي'
          : `هاد الرسالة غير مقروءة من عند كلشي، قراها ${info.readCount || 0} من ${Math.max(0, Number(info.memberCount) - 1)}`)
      : (info.status === 'read' || info.readAt) ? 'هاد الرسالة مقروءة ✓✓'
      : info.status === 'delivered' || info.deliveredAt ? 'هاد الرسالة وصلات ولكن غير مقروءة بعد'
      : 'هاد الرسالة تصيفطات وغير مقروءة بعد';
  showMsgSheet('اختيارات الرسالة، ' + readSpoken, opts);
  msgMenuInfo = info;
}
const VOICE_PRESETS = [['girl','بنت 👧'],['boy','ولد 👦'],['child','طفل صغير 🧒'],
  ['man','رجل كبير 👨'],['robot','روبوت 🤖']];
async function openVoiceChange(info) {
  voiceChangeState = { info, original: null, transformed: {}, preset: null, blob: null };
  toast('كنحضّر المقطع 🎙️');
  try {
    const res = await fetch(info.audioSrc);
    if (!res.ok) throw new Error('المقطع ما تلقاش');
    voiceChangeState.original = await res.blob();
  } catch (e) { closeMsgMenu(); return toast(e.message); }
  const opts = VOICE_PRESETS.map(([key, label]) => ({ icon:'🎙️', label, run: async () => {
    const st = voiceChangeState; if (!st) return;
    toast('كنبدل الصوت…');
    if (!st.transformed[key])
      st.transformed[key] = await transformVoiceBlob(st.original, key);
    st.preset = key; st.blob = st.transformed[key];
    new Audio(URL.createObjectURL(st.blob)).play()
      .catch(() => toast('ما قدرتش نشغل الصوت'));
    guideSpeak(`سمعتي صوت ${label}، إلا عجبك اضغطي على تأكيد`, true);
    showVoiceConfirm();
  }}));
  showMsgSheet('تغيير الصوت: ختاري وسمعي', opts);
  msgMenuInfo = info;
}
function showVoiceConfirm() {
  const st = voiceChangeState; if (!st) return;
  const label = (VOICE_PRESETS.find(([k]) => k === st.preset) || [])[1] || '';
  showMsgSheet(`الصوت الجديد: ${label}`, [
    { icon:'🔊', label:'عاود سمعي', run: () => {
      new Audio(URL.createObjectURL(st.blob)).play().catch(() => {});
      showVoiceConfirm(); } },
    { icon:'✅', label:'تأكيد تغيير الصوت', run: async () => {
      const info = st.info;
      const base64 = await blobToBase64(st.blob);
      await msgApi(info, 'voice-change',
        { audioBase64: base64, mime: st.blob.type, duration: null });
      closeMsgMenu();
      toast('تبدل صوت المقطع 🎙️✅'); guideSpeak('تبدل صوت المقطع', true);
      refreshMsgContext(info.kind); } },
    { icon:'🎙️', label:'ختاري صوت آخر', run: () => openVoiceChange(st.info) },
  ]);
  voiceChangeState = st; msgMenuInfo = st.info;
}
// ضغطة مطولة ولا كليك يمين ولا زر ⋯ كيفتحو الاختيارات، والضغطة القصيرة كتبقى للسماع
let msgPressTimer = null, msgPressFired = false, msgPressStart = null;
document.addEventListener('pointerdown', (e) => {
  const bubble = e.target.closest('.bubble');
  if (!bubble || e.target.closest('button,input,select,textarea,a')) return;
  const info = bubbleInfo(bubble); if (!info) return;
  msgPressFired = false; msgPressStart = { x: e.clientX, y: e.clientY };
  clearTimeout(msgPressTimer);
  msgPressTimer = setTimeout(() => { msgPressFired = true; openMsgMenu(info); }, 550);
});
document.addEventListener('pointermove', (e) => {
  if (msgPressStart && Math.hypot(e.clientX - msgPressStart.x, e.clientY - msgPressStart.y) > 12)
    clearTimeout(msgPressTimer);
});
['pointerup','pointercancel'].forEach((ev) =>
  document.addEventListener(ev, () => clearTimeout(msgPressTimer)));
document.addEventListener('click', (e) => {
  if (msgPressFired) { msgPressFired = false; e.preventDefault(); e.stopPropagation(); }
}, true);
document.addEventListener('contextmenu', (e) => {
  const bubble = e.target.closest('.bubble');
  if (!bubble) return;
  const info = bubbleInfo(bubble); if (!info) return;
  e.preventDefault(); openMsgMenu(info);
});
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.msg-menu-btn');
  if (!btn) return;
  const info = bubbleInfo(btn.closest('.bubble'));
  if (info) openMsgMenu(info);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMsgMenu(); });
// زر ⋯ صغير في كل رسالة باش الاختيارات تبان حتى بلا ضغطة مطولة
new MutationObserver(() => {
  document.querySelectorAll('.bubble').forEach((b) => {
    if (b.querySelector('.msg-menu-btn') || !bubbleInfo(b)) return;
    if (b.classList.contains('deleted-bubble')) return;
    const btn = document.createElement('button');
    btn.className = 'msg-menu-btn'; btn.textContent = '⋯';
    btn.title = 'اختيارات الرسالة'; btn.setAttribute('aria-label', 'اختيارات الرسالة');
    btn.dataset.speak = 'اختيارات الرسالة';
    b.appendChild(btn);
  });
}).observe(document.body, { childList: true, subtree: true });

// ---------- تعليم المحادثة مقروءة ✅ / غير مقروءة 🔴 ----------
async function markConversation(kind, targetId, name, read) {
  const path = '/api/conversations/' + (read ? 'read' : 'unread');
  const opts = { method:'POST', body: JSON.stringify({ kind, targetId }) };
  const r = kind === 'private' ? await privateApi(path, opts) : await api(path, opts);
  if (read) markedUnread.delete(convKey(kind, targetId));
  else markedUnread.add(convKey(kind, targetId));
  if (r.badges) renderBadges(r.badges, false);
  renderAll(); loadGroups(); renderAssistants();
  const msg = read ? `تعلمات محادثة ${name} كمقروءة ✅` : `تعلمات محادثة ${name} كغير مقروءة 🔴`;
  toast(msg); guideSpeak(msg, true);
}
function openConvMenu(kind, targetId, name) {
  const marked = markedUnread.has(convKey(kind, targetId));
  const readOpt = { icon:'✅', label:'تعليم كمقروءة', run: async () => {
    closeMsgMenu(); await markConversation(kind, targetId, name, true); } };
  const unreadOpt = { icon:'🔴', label:'تعليم كغير مقروءة', run: async () => {
    closeMsgMenu(); await markConversation(kind, targetId, name, false); } };
  showMsgSheet(`محادثة ${name}`, marked ? [readOpt, unreadOpt] : [unreadOpt, readOpt]);
}
let convPressTimer = null, convPressFired = false;
document.addEventListener('pointerdown', (e) => {
  const row = e.target.closest('[data-conv-kind]');
  if (!row || e.target.closest('button,input,a')) return;
  convPressFired = false;
  clearTimeout(convPressTimer);
  convPressTimer = setTimeout(() => { convPressFired = true;
    openConvMenu(row.dataset.convKind, row.dataset.convTarget, row.dataset.convName); }, 550);
});
['pointerup','pointercancel'].forEach((ev) =>
  document.addEventListener(ev, () => clearTimeout(convPressTimer)));
document.addEventListener('click', (e) => {
  if (convPressFired) { convPressFired = false; e.preventDefault(); e.stopPropagation(); }
}, true);
document.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-conv-kind]');
  if (!row || e.target.closest('.bubble')) return;
  e.preventDefault();
  openConvMenu(row.dataset.convKind, row.dataset.convTarget, row.dataset.convName);
});

// ---------- ثيمات الألوان 🎨 ----------
const COLOR_THEMES = { pages:'ألوان الصفحات', gold:'ذهبي ✨', silver:'فضي 🩶',
  rainbow:'ألوان مختلطة 🌈', pink:'وردي 🌸', red:'أحمر ❤️', blue:'أزرق 💙',
  green:'أخضر 💚', purple:'بنفسجي 💜', night:'ليلي 🌙' };
function setColorTheme(key, announce = true) {
  if (!COLOR_THEMES[key]) key = 'pages';
  settings.colorTheme = key;
  saveSettings();
  if (announce) guideSpeak('لون التطبيق: ' + COLOR_THEMES[key], true);
}
document.querySelectorAll('[data-color-theme]').forEach((b) =>
  b.addEventListener('click', () => setColorTheme(b.dataset.colorTheme)));
const setThemeEl = $('#setTheme');
if (setThemeEl) setThemeEl.addEventListener('change', () => setColorTheme(setThemeEl.value));
const FONT_FAMILIES = { default:'العادة', cairo:'القاهرة', tajawal:'تجول',
  almarai:'المراعي', amiri:'أميري', naskh:'النسخ', tahoma:'تاهوما' };
const FONT_COLORS = { default:'العادة', black:'أسود', darkred:'أحمر غامق', pink:'وردي',
  purple:'بنفسجي', blue:'أزرق', green:'أخضر', gold:'ذهبي', silver:'فضي', red:'أحمر',
  rainbow:'ألوان مختلطة', white:'أبيض' };
const APP_BGS = { default:'العادة', gold:'ذهبية', silver:'فضية', rainbow:'ألوان مختلطة',
  pink:'وردية', blue:'زرقاء', green:'خضراء', purple:'بنفسجية', beige:'بيج', night:'ليلية' };
function setPersonal(key, value, names, label) {
  if (!names[value]) value = 'default';
  settings[key] = value; saveSettings();
  guideSpeak(label + ': ' + names[value], true);
  // حماية القراءة: إلا كان لون الخط ما باينش على الخلفية، كننبهو وكنزيدو ظل خفيف
  if (key === 'fontColor' || key === 'appBg' || key === 'colorTheme') {
    const darkBg = settings.night || settings.colorTheme === 'night'
      || settings.appBg === 'night';
    const lightText = ['white','silver','rainbow'].includes(settings.fontColor);
    const darkText = ['black','darkred','purple','blue','green'].includes(settings.fontColor);
    if ((lightText && !darkBg && settings.fontColor !== 'rainbow')
        || (darkText && darkBg)) {
      toast('⚠️ هاد لون الخط ما باينش مزيان على الخلفية، جرّبي لون آخر ولا بدلي الخلفية');
      guideSpeak('انتبهي، هاد لون الخط ما باينش مزيان على الخلفية', true);
    }
  }
}
document.querySelectorAll('[data-font-family]').forEach((b) =>
  b.addEventListener('click', () => setPersonal('fontFamily', b.dataset.fontFamily, FONT_FAMILIES, 'نوع الخط')));
document.querySelectorAll('[data-font-color]').forEach((b) =>
  b.addEventListener('click', () => setPersonal('fontColor', b.dataset.fontColor, FONT_COLORS, 'لون الخط')));
document.querySelectorAll('[data-app-bg]').forEach((b) =>
  b.addEventListener('click', () => setPersonal('appBg', b.dataset.appBg, APP_BGS, 'خلفية التطبيق')));
[['#setFontFamily','fontFamily',FONT_FAMILIES,'نوع الخط'],
 ['#setFontColor','fontColor',FONT_COLORS,'لون الخط'],
 ['#setAppBg','appBg',APP_BGS,'خلفية التطبيق']].forEach(([sel, key, names, label]) => {
  const el = $(sel);
  if (el) el.addEventListener('change', () => setPersonal(key, el.value, names, label));
});
const BUBBLE_NAMES = { default:'العادة', green:'أخضر', pink:'وردي', red:'أحمر',
  blue:'أزرق', purple:'بنفسجي', gold:'ذهبي', silver:'فضي', teal:'فيروزي', orange:'برتقالي' };
document.querySelectorAll('[data-my-bubble]').forEach((b) =>
  b.addEventListener('click', () => setPersonal('myBubble', b.dataset.myBubble, BUBBLE_NAMES, 'لون رسائلي')));
document.querySelectorAll('[data-friend-bubble]').forEach((b) =>
  b.addEventListener('click', () => setPersonal('friendBubble', b.dataset.friendBubble, BUBBLE_NAMES, 'لون رسائل صديقتي')));
[['#setMyBubble','myBubble','لون رسائلي'],
 ['#setFriendBubble','friendBubble','لون رسائل صديقتي']].forEach(([sel, key, label]) => {
  const el = $(sel);
  if (el) el.addEventListener('change', () => setPersonal(key, el.value, BUBBLE_NAMES, label));
});
const fontSizeEl = $('#setFontSize');
if (fontSizeEl) fontSizeEl.addEventListener('change', () =>
  guideSpeak('حجم الخط: ' + fontSizeEl.options[fontSizeEl.selectedIndex].text, true));

// ---------- زر التحديث 🔄 والجديد ✨ ----------
const APP_VERSION = 'wafaa-v36';
const CHANGELOG = [
  { version:'wafaa-v36', title:'الجديد ✨', items:[
    'تصلّح زر العين 👁️: اضغطي عليه باش تشوفي كلمة السر، واضغطي مرة أخرى باش تخفيها 🙈',
    'تسجيل الدخول ولا أوضح 🔑: إلا كانت كلمة السر غلاطة كيبان ليك علاش، والاسم كيتعرف حتى إلا تبدلات الهمزة ولا الحركات',
  ]},
  { version:'wafaa-v35', title:'قبل', items:[
    'تصلّحات كلمة السر 🔑: كيبان ليك شحال من حرف كتبتي، وزر 👁️ باش تشوفيها، وكلمة السر بالعربية ولا طويلة كتخدم',
  ]},
  { version:'wafaa-v34', title:'قبل', items:[
    'واجهة جديدة زوينة ✨: لائحة محادثات نظيفة بلا صناديق، حالات دائرية، نقطة خضراء للمتصل، وخط ذهبي',
    'المحادثة ملء الشاشة بفقاعات واضحة، وفيسبوك وتيك توك بشكل الريلز، وكل صفحة بلونها',
    'كلمة السر 🔑: الدخول بالاسم وكلمة السر، حتى واحد ما يقدر يدخل لحساب واحد آخر غير بالاسم',
  ]},
  { version:'wafaa-v33', title:'قبل', items:[
    'واجهة جديدة زوينة ✨: لائحة محادثات نظيفة بلا صناديق، حالات دائرية، نقطة خضراء للمتصل، وخط ذهبي',
  ]},
  { version:'wafaa-v32', title:'قبل', items:[
    'حيّدنا الكتابة اللي كانت تحت الرسائل، وخلفية الرسائل ولات كتعمّر الشاشة كاملة 📱',
  ]},
  { version:'wafaa-v31', title:'قبل', items:[
    'ملي تصيفطي رسالة لـ Muse ولا للمساعدين، كيبان ليك مباشرة «كيكتب…» حتى يوصل الجواب، والجواب ولا أسرع ⚡',
  ]},
  { version:'wafaa-v30', title:'قبل', items:[
    'اضغطي مطولاً على أي محادثة في اللائحة وعلميها مقروءة ✅ ولا غير مقروءة 🔴، والبادجة الحمراء كتبدل',
    'زر ميكروفون كبير 🎙️ الفوق ديما باين: اضغطي وهضري، بحال «ذهبي»، «خط كبير»، «محادثة مع…»، «المفضلة»، «الصلاة»',
    'رسائلك بلون ورسائل صديقتك بلون آخر 💬، وفي المجموعات كل واحد بلونو، وتقدري تختاري الألوان في التخصيص',
  ]},
  { version:'wafaa-v29', title:'قبل', items:[
    'اضغطي مطولاً على أي رسالة ولا مقطع صوتي وغادي يطلعو ليك الاختيارات: حذف لدى الجميع، حذف لديّ، تغيير الصوت 🎙️، رد، تحويل، مفضلة، نسخ، تثبيت ومعلومات',
    'تقدري تعدلي رسالتك المكتوبة ✏️ في ربع ساعة، وتبدلي صوت مقطعك وتسمعيه قبل ما يتأكد',
    'المحادثة ولات بملء الشاشة 📱: غير المحادثة بوحدها، وسهم الرجوع كيرجعك للصفحات',
    'ثيمات ألوان جديدة في الإعدادات 🎨: ذهبي ✨، فضي 🩶، ألوان مختلطة 🌈 وغيرهم، ولا خلي ألوان الصفحات كيف ما هي',
    'قسم التخصيص 🎨: أنواع خط عربية، حجم ولون الخط، وخلفيات متدرجة، وكلشي كيتحفظ عندك',
  ]},
  { version:'wafaa-v28', title:'قبل', items:[
    'علامات واتساب ✓✓: ✓ تصيفطات، ✓✓ وصلات، ✓✓ زرقاء تقرأت',
    'كيبان واش الشخص متصل الآن 🟢 ولا غير متصل مع آخر ظهور',
    'بادجات حمراء 🔴 فوق الأيقونات فيها عدد الجديد، وكتمسح ملي كتفتحي الصفحة ولا كتقراي المحادثة',
    'في الإعدادات تقدري تطفي علامات القراءة الزرقاء من الخصوصية 🛡️',
  ]},
  { version:'wafaa-v27', title:'قبل', items:[
    'زر «تسجيل الدخول» 🔑 ولى مكتوب واضح وكبير في صفحة البداية',
    'إنشاء حساب وتصفح كضيف 👀 مكتوبين واضحين حتى هما',
  ]},
  { version:'wafaa-v26', title:'قبل', items:[
    'زر التحديث 🔄 الفوق وفي الإعدادات: اضغطي عليه ويطلع ليك الجديد',
    'إلا كان تحديث جديد، غادي يبان ليك «كاين جديد 🔄» واضغطي عليه باش يتحدث التطبيق',
    'التحديث ما كيمسحش الحساب ولا المحادثات، غير كيبدل ملفات التطبيق',
  ]},
  { version:'wafaa-v25', title:'قبل', items:[
    'لصقي رابط فيديو 🔗 من يوتيوب ولا تيك توك ولا إنستغرام ولا فيسبوك ويخدم داخل التطبيق',
  ]},
  { version:'wafaa-v24', title:'قبل', items:[
    'الأوامر الصوتية 🎙️، مواقيت الصلاة والأذكار 📿، راديو المغرب 📻، خانة الأطفال 🧒، استطلاعات الرأي 📊 وفلاتر الفيديو',
    'كل صفحة بالأيقونات ديالها مرتبين وباللون ديالها',
  ]},
];
window.APP_VERSION = APP_VERSION; window.CHANGELOG = CHANGELOG;
let swReg = null, updateRequested = false, updateReloaded = false;
function renderWhatsNew() {
  const panel = $('#whatsNewPanel'); if (!panel) return;
  panel.innerHTML = CHANGELOG.map((c) => `<h4>${esc(c.title)} · ${esc(c.version.replace('wafaa-', ''))}</h4>` +
    c.items.map((t) => `<span class="bubble" style="max-width:100%"><span class="msg-text">✨ ${esc(t)}</span><button class="speak-btn" title="اسمع الجديد" aria-label="اسمع الجديد" data-speak="اسمع الجديد">🔊</button></span>`).join('')).join('');
  const note = $('#appVersionNote');
  if (note) note.textContent = `النسخة ديالك: ${APP_VERSION.replace('wafaa-', '')} 💗`;
}
function showWhatsNew(speak = true) {
  renderWhatsNew();
  const panel = $('#whatsNewPanel'); if (panel) panel.classList.remove('hidden');
  if (speak) guideSpeak('الجديد: ' + CHANGELOG[0].items.join('. '), true);
}
function showUpdateBanner() {
  const b = $('#updateBanner'); if (b) b.classList.remove('hidden');
  const btn = $('#updateBtn'); if (btn) btn.classList.add('has-update');
  guideSpeak('كاين جديد، اضغطي على زر التحديث', true);
}
async function applyUpdate() {
  updateRequested = true;
  try { localStorage.setItem('wafaa_just_updated', '1'); } catch {}
  toast('كنحدث التطبيق… 🔄'); guideSpeak('كنحدث التطبيق، تسناي شوية', true);
  if (swReg && swReg.waiting) {
    swReg.waiting.postMessage({ type:'SKIP_WAITING' });
    // إلا ما تبدلش المتحكم، كنمسحو غير الكاش ونعاودو التحميل (البيانات والحساب كيبقاو)
    setTimeout(async () => {
      if (updateReloaded) return;
      try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch {}
      location.reload();
    }, 2500);
  } else {
    try { const keys = await caches.keys(); await Promise.all(keys.map((k) => caches.delete(k))); } catch {}
    location.reload();
  }
}
async function checkForUpdate(manual = true) {
  showWhatsNew(false);
  if (manual) { toast('كنقلب على الجديد… 🔄'); guideSpeak('كنقلب على الجديد', true); }
  if (!('serviceWorker' in navigator)) {
    if (manual) { toast('هاد الجهاز ما كيدعمش التحديث التلقائي، كنعاود التحميل 🔄'); applyUpdate(); }
    return;
  }
  try {
    if (!swReg) swReg = await navigator.serviceWorker.getRegistration();
    if (swReg) await swReg.update();
    await new Promise((r) => setTimeout(r, 1200));
    if (swReg && swReg.waiting) { showUpdateBanner(); if (manual) applyUpdate(); return; }
    // نقارنو نسخة السيرفر مع النسخة اللي خدامة
    const txt = await (await fetch('/sw.js?ts=' + Date.now(), { cache:'no-store' })).text();
    const m = txt.match(/wafaa-v\d+/);
    if (m && m[0] !== APP_VERSION) { showUpdateBanner(); if (manual) applyUpdate(); return; }
    if (manual) { toast('راكي في آخر نسخة ✅'); guideSpeak('راكي في آخر نسخة. ' + CHANGELOG[0].items[0], true); }
  } catch {
    if (manual) toast('ما قدرناش نقلبو على التحديث، تأكدي من الإنترنت 📶');
  }
}
window.checkForUpdate = checkForUpdate; window.applyUpdate = applyUpdate; window.showWhatsNew = showWhatsNew;
async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    swReg = await navigator.serviceWorker.register('/sw.js', { updateViaCache:'none' });
    if (swReg.waiting && navigator.serviceWorker.controller) showUpdateBanner();
    swReg.addEventListener('updatefound', () => {
      const nw = swReg.installing; if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) showUpdateBanner();
      });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (updateRequested && !updateReloaded) { updateReloaded = true; location.reload(); }
    });
    setInterval(() => { if (swReg) swReg.update().catch(()=>{}); }, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && swReg) swReg.update().catch(()=>{});
    });
  } catch {}
}
['updateBtn', 'updateBtnSettings'].forEach((id) => {
  const b = document.getElementById(id);
  if (b) b.addEventListener('click', () => checkForUpdate(true));
});
const whatsNewBtnEl = $('#whatsNewBtn');
if (whatsNewBtnEl) whatsNewBtnEl.addEventListener('click', () => {
  const panel = $('#whatsNewPanel');
  if (panel && !panel.classList.contains('hidden')) panel.classList.add('hidden');
  else showWhatsNew(true);
});
const updateBannerBtnEl = $('#updateBannerBtn');
if (updateBannerBtnEl) updateBannerBtnEl.addEventListener('click', () => applyUpdate());
const updateBannerCloseEl = $('#updateBannerClose');
if (updateBannerCloseEl) updateBannerCloseEl.addEventListener('click', () => $('#updateBanner').classList.add('hidden'));
renderWhatsNew();
try {
  if (localStorage.getItem('wafaa_just_updated')) {
    localStorage.removeItem('wafaa_just_updated');
    setTimeout(() => {
      toast('تحدث التطبيق 🎉 هادا هو الجديد ✨');
      showWhatsNew(true);
      if (!$('#mainUi').classList.contains('hidden')) showPage(7, true);
    }, 800);
  }
} catch {}


// كلمة السر: عدّاد حروف + إظهار، وتنظيف المسافات اللي كتزيدها لوحة المفاتيح
const cleanPw = (v) => String(v || '').normalize('NFC').trim();
function wirePassword(inputId, countId, toggleId) {
  const inp = document.getElementById(inputId), cnt = document.getElementById(countId), tog = document.getElementById(toggleId);
  if (!inp) return;
  const upd = () => { const n = [...cleanPw(inp.value)].length;
    if (cnt) cnt.textContent = n ? ('كتبتي ' + n + ' حروف ' + (n >= 4 ? '✅' : '— خاصك 4 ولا كثر')) : ''; };
  inp.addEventListener('input', upd); inp.addEventListener('keyup', upd); upd();
  if (tog) tog.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation();
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    tog.textContent = show ? '🙈' : '👁️';
    tog.setAttribute('aria-pressed', show ? 'true' : 'false');
    tog.setAttribute('aria-label', show ? 'خفي كلمة السر' : 'شوفي كلمة السر');
    tog.title = show ? 'خفي كلمة السر' : 'شوفي كلمة السر';
    tog.dataset.speak = show ? 'خفي كلمة السر' : 'شوفي كلمة السر';
    inp.focus();
    try { const n = inp.value.length; inp.setSelectionRange(n, n); } catch {}
  });
}
wirePassword('passwordInput','passwordCount','togglePasswordBtn');
wirePassword('newPasswordInput','newPasswordCount','toggleNewPasswordBtn');
wirePassword('currentPasswordInput',null,'toggleCurrentPasswordBtn');

// ---------- boot ----------
$('#createProfileBtn').addEventListener('click', async () => {
  const name = $('#nameInput').value.trim();
  const password = cleanPw($('#passwordInput').value);
  const errEl = $('#loginError'); if (errEl) errEl.textContent = '';
  if (!name) return toast('كتب الاسم ديالك');
  if ([...password].length < 4) { toast('كتب كلمة السر، 4 حروف ولا كثر 🔑');
    if (errEl) errEl.textContent = '⚠️ كتبي كلمة السر: 4 حروف ولا كثر. العدّاد تحت الخانة كيوريك شحال كتبتي.';
    guideSpeak('كتب كلمة السر، ربعة حروف ولا كثر'); return; }
  try {
    const r = await api('/api/profile', { method:'POST', body: JSON.stringify({ name, password }) });
    if (r.passwordSet) toast('تصايبات كلمة السر لحسابك 🔑✅');
    token = r.token; localStorage.setItem('wafaa_token', token);
    await enterApp();
  } catch (e) { toast(e.message);
    const errEl = $('#loginError'); if (errEl) errEl.textContent = '⚠️ ' + e.message;
    guideSpeak(e.message, true); }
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
  renderAssistants();
  loadStatuses(); loadFavorites(); renderAvatarPicker(); loadGroups();
  if (privateToken) refreshPrivateMessages();
  connectWs();
}
(async () => {
  applySettings();
  setupServiceWorker();
  if (token) {
    try { await enterApp(); return; }
    catch { token = ''; localStorage.removeItem('wafaa_token'); }
  }
  $('#onboarding').classList.remove('hidden');
  welcomePending = 'مرحبا بيك. كتب الاسم ديالك وكلمة السر واضغط على تسجيل الدخول، ولا تصفح كضيف';
  if (navigator.userActivation && navigator.userActivation.hasBeenActive) {
    guideSpeak(welcomePending); welcomePending = '';
  }
})();

// ضغطة مطولة على أي أيقونة كتنطق الاسم ديالها
let longPressTimer = null, longPressSpoke = false;
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-speak]');
  if (!el) return;
  longPressSpoke = false;
  longPressTimer = setTimeout(() => { longPressSpoke = true; speakText(el.dataset.speak); }, 550);
});
document.addEventListener('pointerup', () => clearTimeout(longPressTimer));
document.addEventListener('pointercancel', () => clearTimeout(longPressTimer));
document.addEventListener('click', (e) => {
  if (longPressSpoke && e.target.closest('[data-speak]')) {
    e.preventDefault(); e.stopPropagation(); longPressSpoke = false;
  }
}, true);
document.querySelectorAll('.icon-only-title').forEach((el) =>
  el.addEventListener('click', () => speakText(el.dataset.speak || el.title)));

// ---------- اقتراحات وفاء: أوامر صوتية، صلاة وأذكار، فلاتر ----------
(function extrasV24() {
  // 1) أوامر صوتية 🎙️
  const COMMANDS = [
    [/محادثتي الخاصة|ميوز/, () => { if (privateToken) openPrivateChat();
      else { showPage(7, true); toast('🔒 دخلي الكود السري في الإعدادات'); guideSpeak('دخلي الكود السري في الإعدادات', true); } }],
    [/المعلمة/, () => openAssistant(ASSISTANTS.find((x) => x.id === 'teacher'))],
    [/الحكواتية|قصة/, () => openAssistant(ASSISTANTS.find((x) => x.id === 'story'))],
    [/المترجمة|ترجم/, () => openAssistant(ASSISTANTS.find((x) => x.id === 'translator'))],
    [/الشيف|وصفة|طبخ/, () => openAssistant(ASSISTANTS.find((x) => x.id === 'chef'))],
    [/خط (كبير بزاف|كبير|صغير|عادي)/, (t) => {
      const size = t.includes('بزاف') ? 'huge' : t.includes('كبير') ? 'big'
        : t.includes('صغير') ? 'small' : 'normal';
      settings.fontSize = size; saveSettings();
      guideSpeak('حجم الخط: ' + { huge:'كبير بزاف', big:'كبير', small:'صغير', normal:'عادي' }[size], true); }],
    [/خط (القاهرة|تجول|المراعي|أميري|النسخ|نسخ|تاهوما)/, (t) => {
      const fam = t.includes('القاهرة') ? 'cairo' : t.includes('تجول') ? 'tajawal'
        : t.includes('المراعي') ? 'almarai' : t.includes('أميري') ? 'amiri'
        : t.includes('تاهوما') ? 'tahoma' : 'naskh';
      setPersonal('fontFamily', fam, FONT_FAMILIES, 'نوع الخط'); }],
    [/خط (ذهبي|فضي|أحمر|وردي|أزرق|أخضر|بنفسجي|أسود|أبيض|مختلط)/, (t) => {
      const c = t.includes('ذهبي') ? 'gold' : t.includes('فضي') ? 'silver'
        : t.includes('أحمر') ? 'red' : t.includes('وردي') ? 'pink'
        : t.includes('أزرق') ? 'blue' : t.includes('أخضر') ? 'green'
        : t.includes('بنفسجي') ? 'purple' : t.includes('أسود') ? 'black'
        : t.includes('أبيض') ? 'white' : 'rainbow';
      setPersonal('fontColor', c, FONT_COLORS, 'لون الخط'); }],
    [/خلفية (ذهبية|فضية|مختلطة|وردية|زرقاء|خضراء|بنفسجية|بيج|ليلية)/, (t) => {
      const b = t.includes('ذهبية') ? 'gold' : t.includes('فضية') ? 'silver'
        : t.includes('مختلطة') ? 'rainbow' : t.includes('وردية') ? 'pink'
        : t.includes('زرقاء') ? 'blue' : t.includes('خضراء') ? 'green'
        : t.includes('بنفسجية') ? 'purple' : t.includes('بيج') ? 'beige' : 'night';
      setPersonal('appBg', b, APP_BGS, 'خلفية التطبيق'); }],
    [/ألوان الصفحات/, () => setColorTheme('pages')],
    [/ذهبي/, () => setColorTheme('gold')],
    [/فضي/, () => setColorTheme('silver')],
    [/مختلطة|قوس قزح|ألوان كثيرة/, () => setColorTheme('rainbow')],
    [/وردي/, () => setColorTheme('pink')],
    [/بنفسجي/, () => setColorTheme('purple')],
    [/ليلي|الليل/, () => setColorTheme('night')],
    [/أحمر/, () => setColorTheme('red')],
    [/أزرق/, () => setColorTheme('blue')],
    [/أخضر/, () => setColorTheme('green')],
    [/رجوع|رجعني/, () => { exitChatFull(); showPage(0); }],
    [/واتساب|المحادثات|الأصدقاء/, () => showPage(0)],
    [/فيسبوك/, () => showPage(1)],
    [/تيك ?توك|الفيديوهات|الريلز/, () => showPage(2)],
    [/انستغرام|إنستغرام/, () => showPage(3)],
    [/يوتيوب/, () => showPage(4)],
    [/جوجل|البحث/, () => showPage(5)],
    [/المساعدون|المساعدين/, () => showPage(6)],
    [/الإعدادات|الاعدادات/, () => showPage(7)],
    [/المفضلة/, () => { showPage(1, true); setTimeout(() => shortcutScroll('favoritesList'), 80); guideSpeak('المفضلة', true); }],
    [/الحالات|الستوري/, () => { showPage(1, true); setTimeout(() => shortcutScroll('statusStrip'), 80); guideSpeak('الحالات', true); }],
    [/الصلاة|الأذكار|الاذكار/, () => { showPage(6, true); setTimeout(() => shortcutScroll('prayerCard'), 80); guideSpeak('مواقيت الصلاة والأذكار', true); }],
    [/الراديو|الإذاعة/, () => { showPage(6, true); setTimeout(() => shortcutScroll('radioCard'), 80); guideSpeak('راديو المغرب', true); }],
    [/الأطفال|الاطفال|كتاب الطفل/, () => { showPage(6, true); setTimeout(() => shortcutScroll('kidsCard'), 80); guideSpeak('الأطفال', true); }],
    [/الإشعارات|الاشعارات/, () => $('#notifBtn').click()],
    [/التحديث|الجديد|حدث/, () => { showPage(7, true); setTimeout(() => checkForUpdate(true), 80); }],
  ];
  window.voiceCommand = (text) => {
    const t = String(text || '').trim();
    const chatMatch = t.match(/(?:محادثة مع|هضري مع|هضر مع|كلمي|كلم)\s+(.+)/);
    if (chatMatch) {
      const name = chatMatch[1].trim();
      const friend = state.friends.find((f) => f.user.name.includes(name)
        || name.includes(f.user.name));
      if (friend) { openChat(friend.user); return true; }
      const asst = ASSISTANTS.find((x) => x.id !== 'muse' && name.includes(x.name));
      if (asst) { openAssistant(asst); return true; }
      toast(`ما لقيتش محادثة مع ${name}`);
      guideSpeak(`ما لقيتش محادثة مع ${name}`, true);
      return true;
    }
    for (const [re, fn] of COMMANDS) if (re.test(t)) { fn(t); return true; }
    return false;
  };
  const vcBtn = $('#voiceCmdBtn');
  if (vcBtn) vcBtn.addEventListener('click', () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('🎙️ هاد الهاتف ما كيدعمش الأوامر الصوتية'); guideSpeak('هاد الهاتف ما كيدعمش الأوامر الصوتية، قلبي الصفحات بصبعك', true); return; }
    const rec = new SR(); rec.lang = 'ar-MA'; rec.interimResults = false; rec.maxAlternatives = 3;
    vcBtn.classList.add('listening'); $('#voiceCmdHint').textContent = 'كنسمعك… هضري دابا 🎙️';
    rec.onresult = (e) => {
      const alts = [...e.results[0]].map((a) => a.transcript);
      if (!alts.some((a) => window.voiceCommand(a))) {
        toast('ما فهمتش، عاودي: واتساب، فيسبوك، المفضلة…');
        guideSpeak('ما فهمتش، عاودي: واتساب، ذهبي، محادثة مع اسم الصديقة', true);
      }
    };
    rec.onerror = () => { toast('🎙️ ما تسمعش الصوت، عاودي المحاولة'); };
    rec.onend = () => { vcBtn.classList.remove('listening'); $('#voiceCmdHint').textContent = 'اضغطي وهضري: «واتساب»، «فيسبوك»، «المفضلة»، «الحالات»…'; };
    try { rec.start(); } catch { vcBtn.classList.remove('listening'); }
  });

  // 2) مواقيت الصلاة (Aladhan) + الأذكار
  const PRAYERS = [['Fajr','الفجر 🌅'],['Sunrise','الشروق ☀️'],['Dhuhr','الظهر'],['Asr','العصر'],['Maghrib','المغرب 🌇'],['Isha','العشاء 🌙']];
  const prayerBtn = $('#prayerBtn');
  if (prayerBtn) prayerBtn.addEventListener('click', async () => {
    const city = ($('#prayerCityManual').value.trim() || $('#prayerCity').value);
    const box = $('#prayerTimes'); box.innerHTML = '<p class="note">كنجيب المواقيت… 🕌</p>';
    try {
      const r = await fetch(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=Morocco&method=21`);
      const d = await r.json();
      if (!d || !d.data || !d.data.timings) throw new Error('no data');
      const t = d.data.timings;
      box.innerHTML = `<div class="prayer-grid">${PRAYERS.map(([k,n]) =>
        `<div><span class="bubble" style="max-width:100%"><span class="msg-text">${n} ${String(t[k]||'').slice(0,5)}</span><button class="speak-btn" title="اسمع" data-speak="اسمع">🔊</button></span></div>`).join('')}</div>
        <p class="note tiny-note">المصدر: Aladhan · ${esc(city)}</p>`;
      guideSpeak(`مواقيت الصلاة في ${city}: الفجر ${String(t.Fajr).slice(0,5)}، الظهر ${String(t.Dhuhr).slice(0,5)}، العصر ${String(t.Asr).slice(0,5)}، المغرب ${String(t.Maghrib).slice(0,5)}، العشاء ${String(t.Isha).slice(0,5)}`, true);
    } catch {
      box.innerHTML = '<p class="note">⚠️ ما قدرناش نجيبو المواقيت دابا، تأكدي من الإنترنت وعاودي المحاولة.</p>';
      guideSpeak('ما قدرناش نجيبو المواقيت، تأكدي من الإنترنت', true);
    }
  });
  const ADHKAR = {
    morning: ['أصبحنا وأصبح الملك لله، والحمد لله، لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير',
      'اللهم بك أصبحنا، وبك أمسينا، وبك نحيا، وبك نموت، وإليك النشور',
      'رضيت بالله رباً، وبالإسلام ديناً، وبمحمد صلى الله عليه وسلم نبياً',
      'سبحان الله وبحمده، عدد خلقه، ورضا نفسه، وزنة عرشه، ومداد كلماته',
      'بسم الله الذي لا يضر مع اسمه شيء في الأرض ولا في السماء وهو السميع العليم',
      'اللهم إني أسألك علماً نافعاً، ورزقاً طيباً، وعملاً متقبلاً'],
    evening: ['أمسينا وأمسى الملك لله، والحمد لله، لا إله إلا الله وحده لا شريك له، له الملك وله الحمد وهو على كل شيء قدير',
      'اللهم بك أمسينا، وبك أصبحنا، وبك نحيا، وبك نموت، وإليك المصير',
      'رضيت بالله رباً، وبالإسلام ديناً، وبمحمد صلى الله عليه وسلم نبياً',
      'أعوذ بكلمات الله التامات من شر ما خلق',
      'بسم الله الذي لا يضر مع اسمه شيء في الأرض ولا في السماء وهو السميع العليم',
      'سبحان الله وبحمده، مائة مرة'],
  };
  document.querySelectorAll('[data-adhkar]').forEach((b) => b.addEventListener('click', () => {
    const list = ADHKAR[b.dataset.adhkar] || [];
    $('#adhkarList').innerHTML = list.map((t) =>
      `<span class="bubble" style="max-width:100%"><span class="msg-text">📿 ${esc(t)}</span><button class="speak-btn" title="اسمع الذكر" data-speak="اسمع الذكر">🔊</button></span>`).join('');
    guideSpeak(b.dataset.adhkar === 'morning' ? 'أذكار الصباح' : 'أذكار المساء', true);
  }));

  // 6) معاينة فلتر الفيديو قبل النشر
  const vf = $('#videoFilter'), vp = $('#videoPreview'), vu = $('#videoUploadInput');
  if (vf && vp) vf.addEventListener('change', () => { vp.className = 'vfilter-' + vf.value; });
  if (vu && vp) vu.addEventListener('change', () => {
    const file = vu.files[0];
    if (file) { vp.src = URL.createObjectURL(file); vp.classList.remove('hidden'); vp.className = 'vfilter-' + (vf ? vf.value : 'none'); vp.play().catch(()=>{}); }
  }, true);
})();

// v33: بحث سريع في لائحة المحادثات 🔍
(function(){ const inp=document.querySelector('#chatSearchList'); if(!inp) return;
  inp.addEventListener('input',()=>{ const q=inp.value.trim();
    document.querySelectorAll('#chatFriendsList .friend-row, #groupsList .friend-row').forEach(r=>{
      r.style.display=(!q || (r.dataset.convName||r.textContent).includes(q))?'':'none'; }); }); })();
