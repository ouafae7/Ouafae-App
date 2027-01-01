'use strict';
/* ميزات إضافية: منشورات، إشعارات، ملف، ذكريات، مناسبات، مكالمات، تفاعلات */
const REACTIONS = ['❤️','😂','😮','😢','😡','👍'];
const when = (ts) => new Date(ts).toLocaleString('ar-MA');
let closeFriendIds = new Set();

async function loadNotifications() {
  try {
    const { notifications, unread } = await api('/api/notifications');
    const badge = $('#notifBadge');
    badge.textContent = unread; badge.classList.toggle('hidden', !unread);
    $('#notificationsList').innerHTML = notifications.length ? notifications.map((n) => `
      <div class="fav-row ${n.read ? '' : 'unread'}">${n.from ? avatarHtml(n.from, false, 'avatar-sm') : ''}<div class="fav-body">
        <span class="bubble" style="max-width:100%"><span class="msg-text">${esc(n.text)}</span><button class="speak-btn" title="اسمع الإشعار" data-speak="اسمع الإشعار">🔊</button></span>
        <div class="offline">${when(n.createdAt)}</div></div></div>`).join('')
      : '<p class="note">ما كاين حتى إشعار.</p>';
    return unread;
  } catch { return 0; }
}
$('#notifBtn').addEventListener('click', async () => {
  showTab('notifications', true); guideSpeak('الإشعارات');
  const unread = await loadNotifications();
  if (unread) guideSpeak(`عندك ${unread} إشعارات جداد`, true);
});
$('#notifReadBtn').addEventListener('click', async () => {
  await api('/api/notifications/read', { method:'POST', body:'{}' }).catch(()=>{});
  loadNotifications(); toast('تعلّمو كمقروئين ✅');
});
document.querySelectorAll('[data-back-home]').forEach((b) =>
  b.addEventListener('click', () => showTab('chat')));

async function openProfile(userId) {
  showTab('profile', true);
  $('#profileBox').innerHTML = '<p class="note">كنحمّل الملف…</p>';
  try {
    const p = await api('/api/profile/' + userId);
    guideSpeak(userId === me.id ? 'الملف ديالك' : `ملف ${p.user.name}`);
    $('#profileBox').innerHTML = `
      <div class="profile-head">${avatarHtml(p.user)}
        <div><h2>${esc(p.user.name)}</h2>
        <p class="note">${p.user.online ? '🟢 متصل الآن' : (p.user.lastSeen ? 'آخر ظهور ' + when(p.user.lastSeen) : 'غير متصل')}
        · الأصدقاء: ${p.friendsCount} · المنشورات: ${p.posts.length} · الفيديوهات: ${p.videos.length}</p>
        ${userId === me.id ? '<button class="btn primary" id="changePicBtn" data-speak="بدلي صورتك">📷 بدلي صورتك</button>' : ''}</div></div>
      ${p.highlights.length ? `<h3>أبرز الحالات ⭐</h3>` + p.highlights.map((h) => `
        <div class="fav-row"><div class="fav-body">
        ${h.text ? `<span class="bubble" style="max-width:100%"><span class="msg-text">${esc(h.text)}</span><button class="speak-btn">🔊</button></span>` : ''}
        ${h.photoUrl ? `<img class="post-photo" src="${h.photoUrl}?token=${encodeURIComponent(token)}">` : ''}
        ${h.audioUrl ? `<audio controls src="${h.audioUrl}?token=${encodeURIComponent(token)}"></audio>` : ''}
        </div></div>`).join('') : ''}
      <h3>المنشورات 📝</h3>
      ${p.posts.length ? p.posts.map(postHtml).join('') : '<p class="note">ما كاين حتى منشور.</p>'}
      <h3>الفيديوهات 🎬</h3>
      ${p.videos.length ? p.videos.map((v) => `<div class="fav-row"><div class="fav-body">
        <span class="bubble" style="max-width:100%"><span class="msg-text">${esc(v.caption || 'فيديو')}</span><button class="speak-btn">🔊</button></span>
        <div class="offline">${when(v.createdAt)} · ❤️ ${v.likes}</div></div></div>`).join('')
        : '<p class="note">ما كاين حتى فيديو.</p>'}`;
  } catch (e) { $('#profileBox').innerHTML = `<p class="note">${esc(e.message)}</p>`; }
}
$('#myProfileBtn').addEventListener('click', () => me && openProfile(me.id));
document.addEventListener('click', (e) => {
  if (e.target.id === 'changePicBtn') { showPage(1, true);
    setTimeout(() => { const el = $('#avatarPhotoInput');
      if (el) el.closest('.avatar-picker').scrollIntoView({ behavior:'smooth' }); }, 150); }
});

async function loadCloseFriends() {
  try {
    const { closeFriends } = await api('/api/close-friends');
    closeFriendIds = new Set(closeFriends);
    $('#closeFriendsList').innerHTML = state.friends.length ? state.friends.map((f) => `
      <label class="switch-row pick-row">${avatarHtml(f.user, f.online, 'avatar-sm')} ${esc(f.user.name)} ${closeFriendIds.has(f.user.id) ? '💚' : ''}
        <input type="checkbox" class="close-friend-toggle" value="${f.user.id}" ${closeFriendIds.has(f.user.id) ? 'checked' : ''}></label>`).join('')
      : '<p class="note">ما عندك أصدقاء دابا.</p>';
    document.querySelectorAll('.close-friend-toggle').forEach((c) =>
      c.addEventListener('change', async () => {
        await api('/api/close-friends', { method:'POST', body: JSON.stringify({ friendId: c.value }) }).catch(()=>{});
        toast(c.checked ? 'تزاد للمقربين 💚' : 'تحيد من المقربين');
        guideSpeak(c.checked ? 'تزاد للأصدقاء المقربين' : 'تحيد من الأصدقاء المقربين', true);
        loadCloseFriends();
      }));
  } catch {}
}
function loadExtras() {
  if (!me) return;
  loadNotifications(); loadCloseFriends();
}
setInterval(loadExtras, 60000);
const extrasBoot = setInterval(() => { if (me) { loadExtras(); clearInterval(extrasBoot); } }, 1000);

/* ---------- تفاعلات وأزرار عامة ---------- */
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  try {
    if (b.dataset.statushl) {
      await api(`/api/statuses/${b.dataset.statushl}/highlight`, { method:'POST', body:'{}' });
      toast('تزادات لأبرز الحالات ⭐'); guideSpeak('تزادات الحالة لأبرز الحالات في الملف ديالك', true);
    } else if (b.dataset.profile) openProfile(b.dataset.profile);
    else if (b.dataset.msgreact) {
      await api(`/api/messages/${b.dataset.msgreact}/react`, { method:'POST', body: JSON.stringify({ reaction:'❤️' }) });
      speakText('❤️'); if (chatFriend) openChat(chatFriend);
    } else if (b.dataset.msgquote) {
      window.quoteMsgId = b.dataset.msgquote;
      const qb = $('#quoteBar');
      qb.textContent = `↩️ كتردي على: ${b.dataset.quotetext || 'رسالة'}`;
      qb.classList.remove('hidden'); $('#msgInput').focus();
      guideSpeak('كتبي الرد ديالك', true);
    } else if (b.dataset.msgforward) {
      const names = state.friends.map((f, i) => `${i + 1}. ${f.user.name}`).join('\n');
      const pick = prompt(`لمن بغيتي تحوّلي الرسالة؟\n${names}\nكتبي الرقم:`);
      const idx = Number(pick) - 1;
      const target = state.friends[idx] && state.friends[idx].user;
      if (!target) return;
      await api('/api/messages', { method:'POST', body: JSON.stringify({
        toId: target.id, text: b.dataset.forwardtext,
        type: b.dataset.forwardtype === 'sticker' ? 'sticker' : 'text' }) });
      toast(`تحوّلات الرسالة لـ ${target.name} ↗️`);
      guideSpeak(`تحوّلات الرسالة لـ ${target.name}`, true);
    }
  } catch (err) { toast(err.message); }
});

/* ---------- المحادثة: كتابة الآن، اختفاء، مرة وحدة ---------- */
let typingTimer = null;
$('#msgInput').addEventListener('input', () => {
  if (!chatFriend || !ws || ws.readyState !== 1) return;
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() =>
    ws.send(JSON.stringify({ type:'typing', toId: chatFriend.id })), 300);
});
$('#chatDisappear').addEventListener('change', async (e) => {
  if (!chatFriend) return toast('ختار محادثة أولاً');
  try {
    await api('/api/chat-settings/' + chatFriend.id, { method:'POST',
      body: JSON.stringify({ disappearMs: Number(e.target.value) }) });
    toast('تبدل وقت اختفاء الرسائل ⏳');
    guideSpeak(Number(e.target.value) ? 'الرسائل الجديدة غادي تختفي بعد الوقت اللي اخترتي' : 'الرسائل ما غاديش تختفي', true);
  } catch (err) { toast(err.message); }
});
$('#viewOnceBtn').addEventListener('click', () => {
  window.viewOncePhoto = !window.viewOncePhoto;
  $('#viewOnceBtn').textContent = window.viewOncePhoto ? '👁️✅' : '👁️'; $('#viewOnceBtn').dataset.speak = window.viewOncePhoto ? 'صورة تتشاف مرة وحدة: نعم' : 'صورة تتشاف مرة وحدة: لا';
  guideSpeak(window.viewOncePhoto ? 'الصورة الجاية غادي تتشاف مرة وحدة' : 'الصورة غادي تبقى عادية', true);
});

/* ---------- مكالمات صوت/فيديو مباشرة WebRTC ---------- */
let pc = null, localStream = null, callPeer = null, pendingOffer = null;
const RTC_CFG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
function wsSend(obj) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj)); }
async function setupPc(peer, video) {
  pc = new RTCPeerConnection(RTC_CFG);
  localStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: !!video });
  localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
  $('#localVideo').srcObject = video ? localStream : null;
  pc.ontrack = (ev) => {
    $('#remoteVideo').srcObject = ev.streams[0];
    $('#remoteAudio').srcObject = ev.streams[0];
  };
  pc.onicecandidate = (ev) => {
    if (ev.candidate) wsSend({ type:'call-ice', toId: peer.id, candidate: ev.candidate });
  };
  pc.onconnectionstatechange = () => {
    if (pc && ['failed','disconnected','closed'].includes(pc.connectionState))
      toast('المكالمة تقطعات، يمكن الشبكة ما ساعداتش 📴');
  };
}
function showCall(title, incoming) {
  $('#callTitle').textContent = title;
  $('#callAcceptBtn').classList.toggle('hidden', !incoming);
  $('#callOverlay').classList.remove('hidden');
}
function endCall(sendMsg = true) {
  if (sendMsg && callPeer) wsSend({ type:'call-end', toId: callPeer.id });
  if (pc) { pc.close(); pc = null; }
  if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
  callPeer = null; pendingOffer = null;
  $('#callOverlay').classList.add('hidden');
  $('#remoteVideo').srcObject = null; $('#localVideo').srcObject = null;
}
async function startCall(video) {
  if (!chatFriend) return toast('ختار صديق أولاً');
  callPeer = chatFriend;
  try {
    await setupPc(callPeer, video);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    wsSend({ type:'call-offer', toId: callPeer.id, sdp: offer, video });
    showCall(`كنعيّط لـ ${callPeer.name} ${video ? '📹' : '📞'}…`, false);
    guideSpeak(`كنعيّط لـ ${callPeer.name}`, true);
  } catch { toast('خاصك تعطي إذن الميكروفون والكاميرا 🎙️'); endCall(false); }
}
$('#chatCallBtn').addEventListener('click', () => startCall(false));
$('#chatVideoCallBtn').addEventListener('click', () => startCall(true));
$('#callEndBtn').addEventListener('click', () => { endCall(); toast('سالات المكالمة 📴'); });
$('#callAcceptBtn').addEventListener('click', async () => {
  if (!pendingOffer) return;
  try {
    callPeer = pendingOffer.from;
    await setupPc(callPeer, pendingOffer.video);
    await pc.setRemoteDescription(pendingOffer.sdp);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    wsSend({ type:'call-answer', toId: callPeer.id, sdp: answer });
    showCall(`مكالمة مع ${callPeer.name} 📞`, false);
    pendingOffer = null;
  } catch { toast('المكالمة ما بداتش، جرّبي مرة أخرى'); endCall(); }
});

window.onExtraWs = async (m) => {
  if (m.type === 'notification') {
    guideSpeak(m.notification.text, true); toast('🔔 ' + m.notification.text);
    notify('تواصل وفاء', m.notification.text); loadNotifications(); if (window.refreshBadges) refreshBadges(true);
  } else if (m.type === 'typing') {
    if (chatFriend && m.from.id === chatFriend.id) {
      $('#chatPresence').textContent = `✍️ ${m.from.name} كتكتب دابا…`;
      clearTimeout(window._typingHide);
      window._typingHide = setTimeout(() => { if (window.updateChatPresence) window.updateChatPresence(); }, 3000);
    }
  } else if (m.type === 'message-reaction') {
    toast(`${m.from.name} تفاعلات ${m.reaction} مع رسالتك`);
    if (chatFriend) openChat(chatFriend);
  } else if (m.type === 'call-offer') {
    pendingOffer = m; callPeer = m.from;
    showCall(`${m.from.name} كيعيّط ليك ${m.video ? '📹 فيديو' : '📞 صوت'}`, true);
    guideSpeak(`${m.from.name} كيعيّط ليك`, true); vibrate([400, 200, 400]);
    setTimeout(() => { if (pendingOffer) { toast('فاتاتك المكالمة 📴'); endCall(false); } }, 45000);
  } else if (m.type === 'call-answer') {
    if (pc && m.sdp) { await pc.setRemoteDescription(m.sdp).catch(()=>{}); toast('بدات المكالمة 🎉'); }
  } else if (m.type === 'call-ice') {
    if (pc && m.candidate) pc.addIceCandidate(m.candidate).catch(()=>{});
  } else if (m.type === 'call-end' || m.type === 'call-reject') {
    toast('سالات المكالمة 📴'); endCall(false);
  }
};
