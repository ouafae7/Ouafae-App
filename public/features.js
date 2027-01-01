'use strict';
/* ميزات إضافية: منشورات، إشعارات، ملف، ذكريات، مناسبات، مكالمات، تفاعلات */
const REACTIONS = ['❤️','😂','😮','😢','😡','👍'];
const when = (ts) => new Date(ts).toLocaleString('ar-MA');
let closeFriendIds = new Set();

async function loadPosts() {
  try {
    const { posts } = await api(window.guestMode ? '/api/guest/posts?page=facebook' : '/api/posts?page=facebook');
    $('#postsFeed').innerHTML = posts.length ? posts.map(postHtml).join('')
      : '<p class="note">ما كاين حتى منشور دابا. كتبي أول منشور 📝</p>';
  } catch {}
}
function postHtml(post) {
  const reacts = (post.reactions || []).map((r) => `${r.reaction} ${r.n}`).join(' ');
  return `<article class="post" data-post="${post.id}">
    <div class="friend-row" style="border:none;padding:0">${avatarHtml(post.user)}
      <div class="friend-info"><div>${esc(post.user.name)}${post.sharedFrom ? ` <span class="offline">(بارطاجات من ${esc(post.sharedFrom)})</span>` : ''}</div>
      <div class="offline">${when(post.createdAt)}</div></div>
      <button class="btn small icon-only" data-profile="${post.user.id}" aria-label="الملف" title="الملف" data-speak="الملف">👤</button></div>
    ${post.text ? `<p class="bubble" style="max-width:100%"><span class="msg-text">${esc(post.text)}</span><button class="speak-btn" title="اسمع المنشور" data-speak="اسمع المنشور">🔊</button></p>` : ''}
    ${post.photoUrl ? `<img class="post-photo" src="${post.photoUrl}?token=${encodeURIComponent(token)}" alt="صورة المنشور">` : ''}
    ${post.poll ? `<div class="poll-box">${post.poll.options.map((o,i)=>`<button class="poll-opt ${post.poll.myVote===i?'mine':''}" data-pollvote="${post.id}:${i}" ${window.guestMode?'disabled':''} aria-label="${esc(o.text)}"><span class="poll-bar" style="width:${o.pct}%"></span><span>${post.poll.myVote===i?'✅ ':''}${esc(o.text)} · ${o.pct}% (${o.votes})</span></button>`).join('')}<p class="note">📊 ${post.poll.total} صوت${window.guestMode?' · دخلي بحسابك باش تصوتي':post.poll.myVote!==null?' · صوتي صافي':''}</p></div>` : ''}
    <div class="reel-actions">
      <button data-postreact="${post.id}">${post.myReaction || '❤️'} ${reacts}</button>
      <button data-postcomments="${post.id}">💬 ${post.comments}</button>
      <button data-postsave="${post.id}">🔖</button>
      <button data-postshare="${post.id}" aria-label="بارطاجي" title="بارطاجي" data-speak="بارطاجي">↗️</button>
      ${me && post.user.id === me.id ? `<button data-postdel="${post.id}" aria-label="حذف" title="حذف" data-speak="حذف">🗑️</button>` : ''}
    </div>
    <div class="reel-comments hidden" id="pcomments-${post.id}"></div>
  </article>`;
}
async function publishPost(payload) {
  try {
    await api('/api/posts', { method:'POST', body: JSON.stringify({ page:'facebook', visibility: ($('#postVisibility') || {}).value || 'friends', ...payload }) });
    toast('تنشر المنشور 📝'); guideSpeak('تنشر المنشور ديالك', true); loadPosts();
  } catch (e) { toast(e.message); }
}
const pollToggleBtn = $('#pollToggleBtn');
if (pollToggleBtn) pollToggleBtn.addEventListener('click', () => {
  $('#pollInputs').classList.toggle('hidden'); guideSpeak('استطلاع رأي: كتبي السؤال والاختيارات', true);
});
$('#postTextBtn').addEventListener('click', () => {
  const text = $('#postTextInput').value.trim();
  if (!text) return toast('كتب المنشور أولاً');
  const payload = { text };
  if (!$('#pollInputs').classList.contains('hidden')) {
    const options = [...document.querySelectorAll('#pollInputs input')].map((i)=>i.value.trim()).filter(Boolean);
    if (options.length < 2) return toast('الاستطلاع خاصو جوج اختيارات على الأقل 📊');
    payload.poll = { options };
    document.querySelectorAll('#pollInputs input').forEach((i)=>i.value='');
    $('#pollInputs').classList.add('hidden');
  }
  $('#postTextInput').value = ''; publishPost(payload);
});
$('#postPhotoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0]; e.target.value = '';
  if (!file) return;
  try {
    const dataUrl = await resizeImageFile(file, 1080);
    await publishPost({ text: $('#postTextInput').value.trim(),
      photoBase64: dataUrl.split(',')[1], mime: 'image/jpeg' });
    $('#postTextInput').value = '';
  } catch { toast('الصورة ما تقراتش'); }
});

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
  b.addEventListener('click', () => showTab('home')));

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
  if (e.target.id === 'changePicBtn') { showPage(7, true);
    setTimeout(() => { const el = $('#avatarPhotoInput');
      if (el) el.closest('.avatar-picker').scrollIntoView({ behavior:'smooth' }); }, 150); }
});

async function loadEvents() {
  try {
    const { events } = await api('/api/events');
    $('#eventsList').innerHTML = events.length ? events.map((e) => `
      <div class="fav-row">${avatarHtml(e.owner, false, 'avatar-sm')}<div class="fav-body">
        <span class="bubble" style="max-width:100%"><span class="msg-text">🎉 ${esc(e.title)} — ${when(e.at)}، من عند ${esc(e.owner.name)}</span><button class="speak-btn">🔊</button></span>
        <div class="offline">${e.invites.map((i) => `${esc(i.user.name)}: ${i.rsvp === 'yes' ? 'غادي يجي ✅' : i.rsvp === 'no' ? 'ما غاديش يجي ❌' : 'مازال ما جاوب'}`).join('، ')}</div>
      </div>
      ${e.owner.id !== me.id ? `<button class="btn small primary icon-only" data-rsvp="${e.id}:yes" aria-label="غادي نجي" title="غادي نجي" data-speak="غادي نجي">✅</button>
      <button class="btn small danger icon-only" data-rsvp="${e.id}:no" aria-label="ما نقدرش" title="ما نقدرش" data-speak="ما نقدرش">❌</button>` : ''}</div>`).join('')
      : '<p class="note">ما كاينة حتى مناسبة.</p>';
    $('#eventInvitePick').innerHTML = state.friends.length
      ? '<p class="note">عيّطي لصحابك:</p>' + state.friends.map((f) => `
        <label class="switch-row pick-row">${avatarHtml(f.user, f.online, 'avatar-sm')} ${esc(f.user.name)}<input type="checkbox" class="event-invite" value="${f.user.id}"></label>`).join('')
      : '<p class="note">زيدي أصدقاء باش تعيطي ليهم.</p>';
  } catch {}
}
$('#createEventBtn').addEventListener('click', async () => {
  const title = $('#eventTitleInput').value.trim();
  const at = new Date($('#eventAtInput').value).getTime();
  if (!title || !at) return toast('كتب اسم المناسبة وختار الوقت');
  const inviteIds = [...document.querySelectorAll('.event-invite:checked')].map((c) => c.value);
  try {
    await api('/api/events', { method:'POST', body: JSON.stringify({ title, at, inviteIds }) });
    toast('تصايبات المناسبة 🎉'); guideSpeak('تصايبات المناسبة وتعّيط لصحابك', true);
    $('#eventTitleInput').value = ''; loadEvents();
  } catch (e) { toast(e.message); }
});

async function loadMemories() {
  try {
    const m = await api('/api/memories');
    const items = [...m.posts.map((p) => ({ kind:'منشور 📝', text:p.text, at:p.createdAt })),
      ...m.videos.map((v) => ({ kind:'فيديو 🎬', text:v.caption, at:v.createdAt }))];
    $('#memoriesBox').innerHTML = items.length
      ? `<p class="note">${m.exact ? 'ذكرياتك في نفس هاد النهار من قبل 🕰️' : 'من ذكرياتك القديمة 🕰️'}</p>` +
        items.map((i) => `<div class="fav-row"><div class="fav-body">
          <span class="bubble" style="max-width:100%"><span class="msg-text">${i.kind} ${esc(i.text || '')}</span><button class="speak-btn">🔊</button></span>
          <div class="offline">${when(i.at)}</div></div></div>`).join('')
      : '<p class="note">مازال ما عندك ذكريات قديمة. نشري منشورات وفيديوهات وغادي يرجعو ليك هنا 🕰️</p>';
  } catch {}
}
async function loadSavedVideos() {
  try {
    const { videos } = await api('/api/saved-videos');
    $('#savedVideosList').innerHTML = videos.length ? videos.map((v) => `
      <div class="fav-row"><div class="fav-body">
        <span class="bubble" style="max-width:100%"><span class="msg-text">🎬 ${esc(v.caption || 'فيديو')} — من ${esc(v.user.name)}</span><button class="speak-btn">🔊</button></span>
        ${v.embed ? embedHtml(v) + embedSourceBtn(v) : `<video class="vfilter-${v.filter || 'none'}" src="${v.fileUrl}?token=${encodeURIComponent(token)}" controls preload="metadata" style="width:100%;border-radius:12px"></video>`}
      </div></div>`).join('')
      : '<p class="note">اضغطي 🔖 على أي فيديو باش ترجعي ليه من بعد.</p>';
  } catch {}
}
async function loadHashtags() {
  try {
    const { tags } = await api('/api/hashtags');
    $('#hashtagsRow').innerHTML = tags.length
      ? '<span class="note">الهاشتاغات الرائجة 🔥</span> ' + tags.map((t) =>
        `<button class="btn small" data-hashtag="${esc(t.tag)}">${esc(t.tag)} (${t.n})</button>`).join(' ')
      : '';
  } catch {}
}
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
  loadPosts(); loadNotifications(); loadEvents(); loadMemories();
  loadSavedVideos(); loadHashtags(); loadCloseFriends();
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
    else if (b.dataset.postreact) {
      const cur = REACTIONS.indexOf((b.textContent || '').trim().slice(0, 2));
      const reaction = REACTIONS[(cur + 1) % REACTIONS.length] || '❤️';
      await api(`/api/posts/${b.dataset.postreact}/react`, { method:'POST', body: JSON.stringify({ reaction }) });
      speakText(reaction); loadPosts();
    } else if (b.dataset.postsave) {
      await api(`/api/posts/${b.dataset.postsave}/save`, { method:'POST', body:'{}' });
      toast('🔖 تبدل الحفظ'); loadPosts();
    } else if (b.dataset.postshare) {
      await api(`/api/posts/${b.dataset.postshare}/share`, { method:'POST', body:'{}' });
      toast('تبارطاجا المنشور ↗️'); guideSpeak('تبارطاجا المنشور في صفحتك', true); loadPosts();
    } else if (b.dataset.postdel) {
      if (!confirm('تحذفي هاد المنشور؟')) return;
      await api('/api/posts/' + b.dataset.postdel, { method:'DELETE' });
      toast('تحذف المنشور'); loadPosts();
    } else if (b.dataset.postcomments) {
      const box = $('#pcomments-' + b.dataset.postcomments);
      if (!box.classList.contains('hidden')) { box.classList.add('hidden'); return; }
      const { comments } = await api(window.guestMode ? `/api/guest/posts/${b.dataset.postcomments}/comments` : `/api/posts/${b.dataset.postcomments}/comments`);
      box.innerHTML = comments.map((c) => `<div class="fav-row">${avatarHtml(c.user, false, 'avatar-sm')}<div class="fav-body"><b>${esc(c.user.name)}</b>
        <span class="bubble" style="max-width:100%"><span class="msg-text">${esc(c.text)}</span><button class="speak-btn">🔊</button></span></div></div>`).join('')
        || '<p class="note">ما كاين حتى تعليق 💬</p>';
      box.insertAdjacentHTML('beforeend', `<div class="reel-comment-add">
        <input type="text" maxlength="500" placeholder="كتب تعليق..." id="pcomment-input-${b.dataset.postcomments}">
        <button class="btn primary small icon-only" data-postcomment-send="${b.dataset.postcomments}" aria-label="صيفط" title="صيفط" data-speak="صيفط">➤</button></div>`);
      box.classList.remove('hidden'); guideSpeak('التعليقات', true);
    } else if (b.dataset.postcommentSend) {
      const input = $('#pcomment-input-' + b.dataset.postcommentSend);
      const text = input.value.trim(); if (!text) return;
      await api(`/api/posts/${b.dataset.postcommentSend}/comments`, { method:'POST', body: JSON.stringify({ text }) });
      loadPosts();
    } else if (b.dataset.pollvote) {
      if (window.guestMode) return toast('دخلي بحسابك باش تصوتي 📊');
      const [pid, idx] = b.dataset.pollvote.split(':');
      try { await api(`/api/posts/${pid}/vote`, { method:'POST', body: JSON.stringify({ option:Number(idx) }) });
        toast('تصوّت 📊'); guideSpeak('تسجل الصوت ديالك', true);
      } catch (err) { toast(err.message); }
      loadPosts(); if (window.loadPagePosts) ['tiktok','instagram','youtube','facebook'].forEach((p)=>loadPagePosts(p));
    } else if (b.dataset.rsvp) {
      const [id, rsvp] = b.dataset.rsvp.split(':');
      await api(`/api/events/${id}/rsvp`, { method:'POST', body: JSON.stringify({ rsvp }) });
      toast(rsvp === 'yes' ? 'غادي تجي ✅' : 'جاوبتي ما تقدرش ❌'); loadEvents();
    } else if (b.dataset.vsave) {
      const { video } = await api(`/api/videos/${b.dataset.vsave}/save`, { method:'POST', body:'{}' });
      b.textContent = '🔖'; b.classList.toggle('saved', !!video.saved);
      toast(video.saved ? 'تحفظ الفيديو 🔖' : 'تحيد من المحفوظة');
      guideSpeak(video.saved ? 'تحفظ الفيديو في المفضلة' : 'تحيد الفيديو من المحفوظة', true);
      loadSavedVideos();
    } else if (b.dataset.vreact) {
      const reaction = REACTIONS[Math.floor(Math.random() * REACTIONS.length)];
      await api(`/api/videos/${b.dataset.vreact}/like`, { method:'POST', body: JSON.stringify({ reaction }) });
      speakText(reaction); toast(`تفاعلتي ${reaction}`);
    } else if (b.dataset.vfollow) {
      const r = await api('/api/follow/' + b.dataset.vfollow, { method:'POST', body:'{}' });
      b.textContent = r.following ? '✅' : '➕';
      guideSpeak(r.following ? 'وليتي كتتبعيه' : 'حيدتي التتبع', true);
    } else if (b.dataset.vprofile) openProfile(b.dataset.vprofile);
    else if (b.dataset.hashtag) {
      $('#videoSearchInput').value = b.dataset.hashtag;
      guideSpeak(`كنقلب على ${b.dataset.hashtag}`, true);
      if (typeof runVideoSearch === 'function') runVideoSearch();
    } else if (b.dataset.msgreact) {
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
  } else if (m.type === 'post-new') {
    guideSpeak(`منشور جديد من ${m.from.name}`, true); toast(`📝 منشور جديد من ${m.from.name}`); loadPosts(); if (window.refreshBadges) refreshBadges(true);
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

// منشورات كل صفحة بوحدها
async function loadPagePosts(page) {
  try {
    const { posts } = await api((window.guestMode ? '/api/guest/posts?page=' : '/api/posts?page=') + page);
    document.querySelectorAll('.page-posts-' + page).forEach((box) => {
      box.innerHTML = posts.length ? posts.map(postHtml).join('')
        : '<p class="note">ما كاين حتى منشور في هاد الصفحة دابا 📝</p>';
    });
  } catch {}
}
window.loadPagePosts = loadPagePosts;
document.querySelectorAll('[data-page-post]').forEach((b) => b.addEventListener('click', async () => {
  const page = b.dataset.pagePost;
  const input = b.parentElement.querySelector('input[type="text"]');
  const text = input ? input.value.trim() : '';
  if (!text) return toast('كتب المنشور أولاً');
  try {
    const visEl = document.querySelector(`[data-page-visibility="${page}"]`);
    await api('/api/posts', { method:'POST', body: JSON.stringify({ text, page, visibility: (visEl || {}).value || 'friends' }) });
    if (input) input.value = '';
    toast('تنشر المنشور في الصفحة 📝'); guideSpeak('تنشر المنشور ديالك في الصفحة', true);
    loadPagePosts(page); if (page === 'facebook') loadPosts();
  } catch (e) { toast(e.message); }
}));

// استطلاع في منشورات كل صفحة 📊
document.querySelectorAll('[data-page-post]').forEach((b) => {
  const pb = document.createElement('button');
  pb.className = 'btn primary small icon-only'; pb.textContent = '📊';
  pb.title = 'استطلاع رأي'; pb.setAttribute('aria-label','استطلاع رأي'); pb.dataset.speak = 'استطلاع رأي';
  b.after(pb);
  pb.addEventListener('click', async () => {
    const page = b.dataset.pagePost;
    const input = b.parentElement.querySelector('input[type="text"]');
    const text = input ? input.value.trim() : '';
    if (!text) return toast('كتبي سؤال الاستطلاع أولاً 📊');
    const raw = prompt('كتبي الاختيارات مفصولة بفاصلة، من جوج حتى لربعة:');
    if (!raw) return;
    const options = raw.split(/[,،]/).map((x)=>x.trim()).filter(Boolean).slice(0,4);
    if (options.length < 2) return toast('خاص جوج اختيارات على الأقل 📊');
    try {
      const visEl = document.querySelector(`[data-page-visibility="${page}"]`);
      await api('/api/posts', { method:'POST', body: JSON.stringify({ text, page, poll:{options}, visibility:(visEl||{}).value||'friends' }) });
      if (input) input.value=''; toast('تنشر الاستطلاع 📊'); guideSpeak('تنشر الاستطلاع ديالك', true);
      loadPagePosts(page); if (page==='facebook') loadPosts();
    } catch (e) { toast(e.message); }
  });
});
