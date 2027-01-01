// اختبار الدفعة الثانية + الفيديوهات: مجموعات، صور، حذف للجميع، جدولة، ريلز
const BASE = process.env.BASE || 'http://localhost:3457';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(path, { token, body, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function raw(path, token, headers = {}) {
  const res = await fetch(BASE + path, { headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...headers } });
  return { status: res.status, bytes: (await res.arrayBuffer()).byteLength, headers: res.headers };
}
async function befriend(a, b) {
  await api('/api/friends/request', { token: a.token, body: { code: b.user.code } });
  const st = await api('/api/state', { token: b.token });
  const inc = st.data.incoming.find((f) => f.user.id === a.user.id);
  await api(`/api/friends/${inc.friendshipId}/accept`, { token: b.token, body: {} });
}
const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const fakeAudio = Buffer.from('fake-voice-bytes').toString('base64');
const fakeVideo = Buffer.from('fake-video-bytes-0123456789').toString('base64');

const wafaa = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
const stranger = (await api('/api/profile', { body: { name: 'غريبة', password: 'test1234' } })).data;
await befriend(wafaa, friend);

// صورة في محادثة صديقة + خصوصية
const photo = await api('/api/photo', { token: wafaa.token, body: { toId: friend.user.id, photoBase64: tinyPngB64, mime: 'image/png', text: 'وردة' } });
check('friend photo sent', photo.status === 201 && photo.data.message.type === 'photo' && photo.data.message.photoUrl);
check('friend views photo', (await raw(photo.data.message.photoUrl, friend.token)).status === 200);
check('stranger photo 404', (await raw(photo.data.message.photoUrl, stranger.token)).status === 404);
check('anon photo 401', (await raw(photo.data.message.photoUrl)).status === 401);
check('photo to non-friend 403', (await api('/api/photo', { token: wafaa.token, body: { toId: stranger.user.id, photoBase64: tinyPngB64, mime: 'image/png' } })).status === 403);

// حذف للجميع
const msg = await api('/api/messages', { token: wafaa.token, body: { toId: friend.user.id, text: 'غادي تتحذف' } });
check('non-owner delete 404', (await api('/api/messages/' + msg.data.message.id, { token: friend.token, method: 'DELETE' })).status === 404);
check('owner deletes for everyone', (await api('/api/messages/' + msg.data.message.id, { token: wafaa.token, method: 'DELETE' })).status === 200);
const hist = await api('/api/messages/' + wafaa.user.id, { token: friend.token });
check('deleted seen by friend', hist.data.messages.some((m) => m.id === msg.data.message.id && m.type === 'deleted' && !m.text));

// تثبيت المحادثة (إعدادات محفوظة)
await api('/api/me', { token: wafaa.token, body: { settings: { pinned: [friend.user.id], fontSize: 'small' } } });
check('pin persisted', (await api('/api/me', { token: wafaa.token })).data.settings.pinned.includes(friend.user.id));

// المجموعات: إنشاء بأصدقاء فقط، عزل، نص/صوت/ملصق/صورة، حذف، خروج
check('group with stranger only 400', (await api('/api/groups', { token: wafaa.token, body: { name: 'خايبة', memberIds: [stranger.user.id] } })).status === 400);
const grp = await api('/api/groups', { token: wafaa.token, body: { name: 'العائلة', memberIds: [friend.user.id, stranger.user.id] } });
check('group created, stranger filtered', grp.status === 201 && grp.data.group.members.length === 2);
const gid = grp.data.group.id;
check('member lists group', (await api('/api/groups', { token: friend.token })).data.groups.some((g) => g.id === gid));
check('stranger no groups', (await api('/api/groups', { token: stranger.token })).data.groups.length === 0);
check('stranger group messages 404', (await api(`/api/groups/${gid}/messages`, { token: stranger.token })).status === 404);
const gText = await api(`/api/groups/${gid}/messages`, { token: wafaa.token, body: { text: 'سلام المجموعة' } });
check('group text', gText.status === 201);
const gSticker = await api(`/api/groups/${gid}/messages`, { token: friend.token, body: { text: '🎉', type: 'sticker' } });
check('group sticker', gSticker.status === 201 && gSticker.data.message.type === 'sticker');
const gVoice = await api(`/api/groups/${gid}/voice`, { token: wafaa.token, body: { audioBase64: fakeAudio, mime: 'audio/wav', duration: 2 } });
check('group voice', gVoice.status === 201);
check('member plays group voice', (await raw(gVoice.data.message.audioUrl, friend.token)).status === 200);
check('stranger group voice 404', (await raw(gVoice.data.message.audioUrl, stranger.token)).status === 404);
const gPhoto = await api(`/api/groups/${gid}/photo`, { token: friend.token, body: { photoBase64: tinyPngB64, mime: 'image/png' } });
check('group photo', gPhoto.status === 201);
check('member views group photo', (await raw(gPhoto.data.message.photoUrl, wafaa.token)).status === 200);
check('group history for member', (await api(`/api/groups/${gid}/messages`, { token: friend.token })).data.messages.length === 4);
check('group delete own', (await api('/api/groups/messages/' + gText.data.message.id, { token: wafaa.token, method: 'DELETE' })).status === 200);

// الرسائل المجدولة: لصديقة ولمجموعة ولمساعدة، وتوصل في الوقت
const sched = await api('/api/scheduled', { token: wafaa.token, body: {
  targetType: 'friend', targetId: friend.user.id, text: 'رسالة مجدولة ⏰', sendAt: Date.now() + 1500 } });
check('scheduled created', sched.status === 201);
check('scheduled listed', (await api('/api/scheduled', { token: wafaa.token })).data.scheduled.length === 1);
check('scheduled to stranger 403', (await api('/api/scheduled', { token: wafaa.token, body: {
  targetType: 'friend', targetId: stranger.user.id, text: 'x', sendAt: Date.now() + 5000 } })).status === 403);
check('scheduled past 400', (await api('/api/scheduled', { token: wafaa.token, body: {
  targetType: 'friend', targetId: friend.user.id, text: 'x', sendAt: Date.now() - 1000 } })).status === 400);
const schedGroup = await api('/api/scheduled', { token: wafaa.token, body: {
  targetType: 'group', targetId: gid, text: 'مجدولة للمجموعة', sendAt: Date.now() + 1500 } });
check('group scheduled created', schedGroup.status === 201);
await wait(12000); // دورة التسليم كل 10 ثواني
const hist2 = await api('/api/messages/' + wafaa.user.id, { token: friend.token });
check('scheduled delivered to friend', hist2.data.messages.some((m) => m.text === 'رسالة مجدولة ⏰'));
const gHist = await api(`/api/groups/${gid}/messages`, { token: friend.token });
check('scheduled delivered to group', gHist.data.messages.some((m) => m.text === 'مجدولة للمجموعة'));
check('scheduled cleared after send', (await api('/api/scheduled', { token: wafaa.token })).data.scheduled.length === 0);

// الفيديوهات 🎬: نشر، لائحة، إعجاب، تعليق، خصوصية، حذف، range
const vid = await api('/api/videos', { token: wafaa.token, body: {
  videoBase64: fakeVideo, mime: 'video/mp4', duration: 30, caption: 'أول فيديو 🎬' } });
check('video posted', vid.status === 201 && vid.data.video.fileUrl);
const vidId = vid.data.video.id;
check('friend sees video', (await api('/api/videos', { token: friend.token })).data.videos.some((v) => v.id === vidId));
check('stranger sees no videos', (await api('/api/videos', { token: stranger.token })).data.videos.length === 0);
check('anon videos 401', (await api('/api/videos', {})).status === 401);
check('friend streams video', (await raw(vid.data.video.fileUrl, friend.token)).status === 200);
const ranged = await raw(vid.data.video.fileUrl, friend.token, { Range: 'bytes=0-4' });
check('range request 206', ranged.status === 206 && ranged.bytes === 5);
check('stranger video file 404', (await raw(vid.data.video.fileUrl, stranger.token)).status === 404);
const like = await api(`/api/videos/${vidId}/like`, { token: friend.token, body: {} });
check('like toggles on', like.status === 200 && like.data.video.likes === 1 && like.data.video.likedByMe);
const feedLiked = await api('/api/videos', { token: wafaa.token });
check('liked-by friend labeled in feed', feedLiked.data.videos.find((v) => v.id === vidId).likedBy.includes('صديقة'));
await api('/api/me', { token: friend.token, body: { settings: { showLikes: false } } });
const feedHidden = await api('/api/videos', { token: wafaa.token });
check('showLikes off hides liked-by', feedHidden.data.videos.find((v) => v.id === vidId).likedBy.length === 0);
await api('/api/me', { token: friend.token, body: { settings: { showLikes: true } } });
const unlike = await api(`/api/videos/${vidId}/like`, { token: friend.token, body: {} });
check('like toggles off', unlike.data.video.likes === 0);
check('stranger like 404', (await api(`/api/videos/${vidId}/like`, { token: stranger.token, body: {} })).status === 404);
const comment = await api(`/api/videos/${vidId}/comments`, { token: friend.token, body: { text: 'زوين بزاف ❤️' } });
check('comment posted', comment.status === 201);
check('comments listed', (await api(`/api/videos/${vidId}/comments`, { token: wafaa.token })).data.comments.length === 1);
check('stranger comments 404', (await api(`/api/videos/${vidId}/comments`, { token: stranger.token })).status === 404);
check('in-app video search by caption', (await api('/api/videos?q=' + encodeURIComponent('أول'), { token: friend.token })).data.videos.length === 1);
check('in-app video search by author', (await api('/api/videos?q=' + encodeURIComponent('وفاء'), { token: friend.token })).data.videos.length === 1);
check('in-app video search no match', (await api('/api/videos?q=zzzz', { token: friend.token })).data.videos.length === 0);
check('non-owner delete video 404', (await api('/api/videos/' + vidId, { token: friend.token, method: 'DELETE' })).status === 404);
check('owner deletes video', (await api('/api/videos/' + vidId, { token: wafaa.token, method: 'DELETE' })).status === 200);
check('video gone', (await api('/api/videos', { token: friend.token })).data.videos.length === 0);

console.log(failures ? `\n❌ ${failures} failures` : '\n✅ all batch2+videos tests passed');
process.exit(failures ? 1 : 0);
