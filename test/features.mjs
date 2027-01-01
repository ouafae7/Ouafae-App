// اختبار الاقتراحات: صورة شخصية، حالات (خصوصية/انتهاء)، مفضلة (عزل)، ملصقات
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
async function raw(path, token) {
  const res = await fetch(BASE + path, { headers: token ? { Authorization: 'Bearer ' + token } : {} });
  return { status: res.status, bytes: (await res.arrayBuffer()).byteLength };
}
async function befriend(a, b) {
  await api('/api/friends/request', { token: a.token, body: { code: b.user.code } });
  const st = await api('/api/state', { token: b.token });
  await api(`/api/friends/${st.data.incoming[0].friendshipId}/accept`, { token: b.token, body: {} });
}

const wafaa = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
const stranger = (await api('/api/profile', { body: { name: 'غريبة', password: 'test1234' } })).data;
await befriend(wafaa, friend);

// الصورة الشخصية: إيموجي وصورة، وكتبان للأصدقاء
const av = await api('/api/me/avatar', { token: wafaa.token, body: { avatar: 'emoji:🌸' } });
check('avatar emoji saved', av.status === 200 && av.data.user.avatar === 'emoji:🌸');
const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
check('avatar photo saved', (await api('/api/me/avatar', { token: wafaa.token, body: { avatar: tinyPng } })).status === 200);
check('avatar bad rejected', (await api('/api/me/avatar', { token: wafaa.token, body: { avatar: 'http://evil' } })).status === 400);
const fstate = await api('/api/state', { token: friend.token });
check('friend sees avatar', fstate.data.friends[0].user.avatar === tinyPng);

// خلفية + ليلي كيتحفظو في الإعدادات
await api('/api/me', { token: wafaa.token, body: { settings: { chatBg: 'hearts', night: true, fontSize: 'small' } } });
const meBack = await api('/api/me', { token: wafaa.token });
check('chatbg+night persisted', meBack.data.settings.chatBg === 'hearts' && meBack.data.settings.night === true);

// الحالات: نص/صوت/صورة، صديقة تشوف، غريبة لا، حذف من المالكة فقط
const stText = await api('/api/statuses', { token: wafaa.token, body: { type: 'text', text: 'صباح الخير 🌸' } });
check('status text posted', stText.status === 201);
const fakeAudio = Buffer.from('fake-status-voice').toString('base64');
const stVoice = await api('/api/statuses', { token: wafaa.token, body: { type: 'voice', audioBase64: fakeAudio, mime: 'audio/wav', duration: 2 } });
check('status voice posted', stVoice.status === 201);
const stPhoto = await api('/api/statuses', { token: wafaa.token, body: { type: 'photo', photoBase64: tinyPng.split(',')[1], mime: 'image/png', text: 'وردة' } });
check('status photo posted', stPhoto.status === 201);
const friendSees = await api('/api/statuses', { token: friend.token });
check('friend sees statuses', friendSees.data.statuses.length === 3);
const strangerSees = await api('/api/statuses', { token: stranger.token });
check('stranger sees none', strangerSees.data.statuses.length === 0);
check('anon statuses 401', (await api('/api/statuses', {})).status === 401);
check('friend plays status voice', (await raw(stVoice.data.status.audioUrl, friend.token)).status === 200);
check('stranger status voice 404', (await raw(stVoice.data.status.audioUrl, stranger.token)).status === 404);
check('friend views status photo', (await raw(stPhoto.data.status.photoUrl, friend.token)).status === 200);
check('stranger status photo 404', (await raw(stPhoto.data.status.photoUrl, stranger.token)).status === 404);
check('non-owner delete status 404',
  (await api('/api/statuses/' + stText.data.status.id, { token: friend.token, method: 'DELETE' })).status === 404);
check('owner deletes status',
  (await api('/api/statuses/' + stText.data.status.id, { token: wafaa.token, method: 'DELETE' })).status === 200);
check('deleted status gone', (await api('/api/statuses', { token: friend.token })).data.statuses.length === 2);

// ملصق في محادثة صديقة
const sticker = await api('/api/messages', { token: wafaa.token, body: { toId: friend.user.id, text: '❤️', type: 'sticker' } });
check('sticker message', sticker.status === 201 && sticker.data.message.type === 'sticker');

// المفضلة: حفظ، عزل، حذف
const fav = await api('/api/favorites', { token: wafaa.token, body: {
  kind: 'sticker', text: '❤️', fromName: 'أنا', sourceKey: 'msg:' + sticker.data.message.id } });
check('favorite saved', fav.status === 201);
const favDup = await api('/api/favorites', { token: wafaa.token, body: {
  kind: 'sticker', text: '❤️', fromName: 'أنا', sourceKey: 'msg:' + sticker.data.message.id } });
check('favorite deduped', favDup.data.favorite.id === fav.data.favorite.id);
check('own favorites listed', (await api('/api/favorites', { token: wafaa.token })).data.favorites.length === 1);
check('friend favorites isolated', (await api('/api/favorites', { token: friend.token })).data.favorites.length === 0);
check('anon favorites 401', (await api('/api/favorites', {})).status === 401);
check('bad audio url rejected', (await api('/api/favorites', { token: wafaa.token, body: {
  kind: 'voice', audioUrl: 'http://evil/x', sourceKey: 'x1' } })).status === 400);
check('friend cannot delete others favorite',
  (await api('/api/favorites/' + fav.data.favorite.id, { token: friend.token, method: 'DELETE' })).status === 404);
check('owner deletes favorite',
  (await api('/api/favorites/' + fav.data.favorite.id, { token: wafaa.token, method: 'DELETE' })).status === 200);

console.log(failures ? `\n❌ ${failures} failures` : '\n✅ all features tests passed');
process.exit(failures ? 1 : 0);
