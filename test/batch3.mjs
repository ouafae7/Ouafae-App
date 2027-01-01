// اختبار الدفعة 3+4: منشورات، إشعارات، ملف، ذكريات، مناسبات، تفاعلات، مقربين، مساعدون جداد
const BASE = process.env.BASE || 'http://localhost:3457';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, { token, body, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function befriend(a, b) {
  await api('/api/friends/request', { token: a.token, body: { code: b.user.code } });
  const st = await api('/api/state', { token: b.token });
  const inc = st.data.incoming.find((f) => f.user.id === a.user.id);
  await api(`/api/friends/${inc.friendshipId}/accept`, { token: b.token, body: {} });
}
const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const fakeVideo = Buffer.from('fake-video-bytes-0123456789').toString('base64');
const wafaa = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
const stranger = (await api('/api/profile', { body: { name: 'غريبة', password: 'test1234' } })).data;
await befriend(wafaa, friend);

// منشورات + خصوصية + تفاعل + تعليق + حفظ + مشاركة
const post = await api('/api/posts', { token: wafaa.token, body: { text: 'أول منشور #وفاء', photoBase64: tinyPngB64, mime: 'image/png' } });
check('post created', post.status === 201 && post.data.post.photoUrl);
const pid = post.data.post.id;
check('friend sees post', (await api('/api/posts', { token: friend.token })).data.posts.some((p) => p.id === pid));
check('stranger no post', !(await api('/api/posts', { token: stranger.token })).data.posts.some((p) => p.id === pid));
check('anon posts 401', (await api('/api/posts')).status === 401);
check('stranger react 404', (await api(`/api/posts/${pid}/react`, { token: stranger.token, body: { reaction: '😂' } })).status === 404);
const react = await api(`/api/posts/${pid}/react`, { token: friend.token, body: { reaction: '😂' } });
check('friend reacts', react.data.post.myReaction === '😂');
await api(`/api/posts/${pid}/comments`, { token: friend.token, body: { text: 'زوين بزاف' } });
check('post comment counted', (await api('/api/posts', { token: wafaa.token })).data.posts[0].comments === 1);
await api(`/api/posts/${pid}/save`, { token: friend.token, body: {} });
check('post saved', (await api('/api/posts', { token: friend.token })).data.posts[0].saved === true);
const shared = await api(`/api/posts/${pid}/share`, { token: friend.token, body: {} });
check('post shared with attribution', shared.status === 201 && shared.data.post.sharedFrom === 'وفاء');
check('non-owner delete post 404', (await api('/api/posts/' + pid, { token: friend.token, method: 'DELETE' })).status === 404);

// إشعارات: تفاعل + تعليق وصلو لوفاء، والغريبة ما عندهاش
const notifs = await api('/api/notifications', { token: wafaa.token });
check('notifications received', notifs.data.unread >= 2);
check('stranger notifications empty', (await api('/api/notifications', { token: stranger.token })).data.notifications.length === 0);
await api('/api/notifications/read', { token: wafaa.token, body: {} });
check('notifications marked read', (await api('/api/notifications', { token: wafaa.token })).data.unread === 0);

// ملف شخصي
const prof = await api('/api/profile/' + wafaa.user.id, { token: friend.token });
check('profile for friend', prof.status === 200 && prof.data.friendsCount === 1 && prof.data.posts.length >= 1);
check('profile stranger 404', (await api('/api/profile/' + wafaa.user.id, { token: stranger.token })).status === 404);

// فيديو: حفظ + تفاعل + هاشتاغ + فلتر
const vid = await api('/api/videos', { token: wafaa.token, body: { videoBase64: fakeVideo, mime: 'video/mp4', duration: 10, caption: 'طبخ #وفاء', filter: 'warm' } });
check('video with filter', vid.status === 201 && vid.data.video.filter === 'warm');
const vidId = vid.data.video.id;
await api(`/api/videos/${vidId}/save`, { token: friend.token, body: {} });
check('saved video listed', (await api('/api/saved-videos', { token: friend.token })).data.videos.some((v) => v.id === vidId));
check('saved video not for stranger', (await api('/api/saved-videos', { token: stranger.token })).data.videos.length === 0);
const vreact = await api(`/api/videos/${vidId}/like`, { token: friend.token, body: { reaction: '😮' } });
check('video reaction', vreact.data.video.reactions.some((r) => r.reaction === '😮'));
check('hashtags trending', (await api('/api/hashtags', { token: friend.token })).data.tags.some((t) => t.tag === '#وفاء'));
check('hashtags stranger empty', (await api('/api/hashtags', { token: stranger.token })).data.tags.length === 0);
const follow = await api('/api/follow/' + wafaa.user.id, { token: friend.token, body: {} });
check('follow friend', follow.data.following === true);
check('follow stranger 403', (await api('/api/follow/' + wafaa.user.id, { token: stranger.token, body: {} })).status === 403);

// ذكريات: منشور اليوم ماشي ذكرى (خاص قديم) — exact false وبلا عناصر اليوم
const mem = await api('/api/memories', { token: wafaa.token });
check('memories honest empty today', mem.data.exact === false && mem.data.posts.length === 0);

// مناسبات + RSVP + خصوصية
const ev = await api('/api/events', { token: wafaa.token, body: { title: 'عيد ميلاد 🎂', at: Date.now() + 86400e3, inviteIds: [friend.user.id, stranger.user.id] } });
check('event created, stranger not invited', ev.status === 201);
const evList = await api('/api/events', { token: friend.token });
check('friend sees event', evList.data.events.some((e) => e.id === ev.data.event.id));
check('stranger no event', (await api('/api/events', { token: stranger.token })).data.events.length === 0);
check('rsvp yes', (await api(`/api/events/${ev.data.event.id}/rsvp`, { token: friend.token, body: { rsvp: 'yes' } })).data.rsvp === 'yes');
check('rsvp stranger 404', (await api(`/api/events/${ev.data.event.id}/rsvp`, { token: stranger.token, body: { rsvp: 'yes' } })).status === 404);

// أصدقاء مقربين + حالة للمقربين
const st1 = await api('/api/statuses', { token: wafaa.token, body: { type: 'text', text: 'للمقربين', audience: 'close' } });
check('close status posted', st1.status === 201);
check('friend not close yet cannot see', !(await api('/api/statuses', { token: friend.token })).data.statuses.some((s) => s.id === st1.data.status.id));
await api('/api/close-friends', { token: wafaa.token, body: { friendId: friend.user.id } });
check('close friend sees status', (await api('/api/statuses', { token: friend.token })).data.statuses.some((s) => s.id === st1.data.status.id));
check('close stranger 403', (await api('/api/close-friends', { token: wafaa.token, body: { friendId: stranger.user.id } })).status === 403);
const hl = await api(`/api/statuses/${st1.data.status.id}/highlight`, { token: wafaa.token, body: {} });
check('highlight added', hl.status === 201);
check('highlight on profile', (await api('/api/profile/' + wafaa.user.id, { token: friend.token })).data.highlights.length === 1);
check('highlight non-owner 404', (await api(`/api/statuses/${st1.data.status.id}/highlight`, { token: friend.token, body: {} })).status === 404);

// رسائل: رد/اقتباس + تفاعل + اختفاء + مرة وحدة
const msg = await api('/api/messages', { token: wafaa.token, body: { toId: friend.user.id, text: 'سلام' } });
const reply = await api('/api/messages', { token: friend.token, body: { toId: wafaa.user.id, text: 'وعليكم السلام', replyTo: msg.data.message.id } });
check('reply quote stored', reply.data.message.replyTo === msg.data.message.id);
const mreact = await api(`/api/messages/${msg.data.message.id}/react`, { token: friend.token, body: { reaction: '❤️' } });
check('message reaction', mreact.data.message.reactions.length === 1);
check('message react stranger 404', (await api(`/api/messages/${msg.data.message.id}/react`, { token: stranger.token, body: { reaction: '❤️' } })).status === 404);
await api('/api/chat-settings/' + friend.user.id, { token: wafaa.token, body: { disappearMs: 3600000 } });
const dmsg = await api('/api/messages', { token: wafaa.token, body: { toId: friend.user.id, text: 'غادي تختفي' } });
check('disappearing message sent', dmsg.status === 201);
check('chat settings stranger 403', (await api('/api/chat-settings/' + stranger.user.id, { token: wafaa.token, body: { disappearMs: 0 } })).status === 403);
await api('/api/chat-settings/' + friend.user.id, { token: wafaa.token, body: { disappearMs: 0 } });
const once = await api('/api/photo', { token: wafaa.token, body: { toId: friend.user.id, photoBase64: tinyPngB64, mime: 'image/png', viewOnce: true } });
check('view-once photo sent', once.data.message.viewOnce === true);
const onceUrl = once.data.message.photoUrl;
const firstView = await fetch(BASE + onceUrl, { headers: { Authorization: 'Bearer ' + friend.token } });
check('view-once first view 200', firstView.status === 200);
const secondView = await fetch(BASE + onceUrl, { headers: { Authorization: 'Bearer ' + friend.token } });
check('view-once second view 404', secondView.status === 404);

// مساعدون جداد
const assistants = await api('/api/assistants', { token: wafaa.token });
const ids = assistants.data.assistants.map((a) => a.id);
check('new assistants listed', ['news', 'quran', 'writer'].every((i) => ids.includes(i)));
const newsMsgs = await api('/api/assistants/news/messages', { token: wafaa.token });
check('news welcome seeded', newsMsgs.data.messages.length >= 1 && newsMsgs.data.messages[0].text.includes('الأخبار'));
const quranSend = await api('/api/assistants/quran/messages', { token: wafaa.token, body: { text: 'بغيت أذكار الصباح' } });
check('quran assistant accepts message', quranSend.status === 201);

console.log(failures ? `\n❌ ${failures} failures` : '\n✅ all batch3 tests passed');
process.exit(failures ? 1 : 0);
