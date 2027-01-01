// اختبار خصوصية المحادثة الخاصة: صديق بلا كود، كود غلط، فتح صحيح، ربط الجلسة، جهة Muse
const BASE = process.env.BASE || 'http://localhost:3457';
const CODE = process.env.TEST_PRIVATE_CODE || 'TEST-CODE-1234-ABCD';
const ADMIN = process.env.TEST_ADMIN_TOKEN || 'test-admin-token';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, { token, privateToken, admin, body } = {}) {
  const res = await fetch(BASE + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json',
      ...(admin ? { Authorization: 'Bearer ' + admin } : token ? { Authorization: 'Bearer ' + token } : {}),
      ...(privateToken ? { 'x-private-token': privateToken } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const wafaa = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
check('profiles', !!wafaa.token && !!friend.token);

// بلا جلسة خاصة: لا قراءة لا كتابة، لا تسريب
const noCodeRead = await api('/api/private/messages', { token: friend.token });
check('friend no-code read 401, no data', noCodeRead.status === 401 && !noCodeRead.data.messages);
const noCodeWrite = await api('/api/private/messages', { token: friend.token, body: { text: 'سلام' } });
check('friend no-code write 401', noCodeWrite.status === 401);
const anonRead = await api('/api/private/messages', {});
check('anon read 401', anonRead.status === 401);

// كود غلط
const wrong = await api('/api/private/unlock', { token: friend.token, body: { code: 'WRONG-CODE-0000' } });
check('wrong code 403', wrong.status === 403 && !wrong.data.privateToken);

// جهة Muse بلا توكن إداري / بتوكن غلط
check('admin pending no token 401', (await api('/api/admin/private/pending', {})).status === 401);
check('admin pending wrong token 401', (await api('/api/admin/private/pending', { admin: 'nope' })).status === 401);
check('admin reply wrong token 401',
  (await api('/api/admin/private/reply', { admin: 'nope', body: { text: 'x' } })).status === 401);

// فتح صحيح (الكود بلا شرطات وبأحرف صغيرة خاصو يخدم)
const unlock = await api('/api/private/unlock',
  { token: wafaa.token, body: { code: CODE.replace(/-/g, '').toLowerCase() } });
check('unlock with correct code', unlock.status === 200 && !!unlock.data.privateToken);
const pt = unlock.data.privateToken;

// الجلسة مربوطة بحساب وفاء: الصديقة ما تقدرش تستعملها
const stolen = await api('/api/private/messages', { token: friend.token, privateToken: pt });
check('session bound to owner account', stolen.status === 401 && !stolen.data.messages);

// وفاء تصيفط، Muse كيشوف pending ويجاوب، pending كيخوى
const sent = await api('/api/private/messages', { token: wafaa.token, privateToken: pt, body: { text: 'سلام Muse' } });
check('wafaa sends private message', sent.status === 201);
const pending = await api('/api/admin/private/pending', { admin: ADMIN });
check('admin sees pending', pending.status === 200 && pending.data.pending.length === 1
  && pending.data.pending[0].text === 'سلام Muse');
const reply = await api('/api/admin/private/reply',
  { admin: ADMIN, body: { text: 'سلام وفاء 💗', answerIds: [pending.data.pending[0].id] } });
check('admin replies', reply.status === 201);
const pending2 = await api('/api/admin/private/pending', { admin: ADMIN });
check('pending cleared after reply (no loop)', pending2.data.pending.length === 0);
const history = await api('/api/private/messages', { token: wafaa.token, privateToken: pt });
check('history has both messages', history.data.messages.length === 2
  && history.data.messages[1].sender === 'muse');

// صوت خاص: رفع، تشغيل بالجلسة فقط، الصديقة محجوبة
const fakeAudio = Buffer.from('fake-voice-bytes-for-test').toString('base64');
const voiceUp = await api('/api/private/voice',
  { token: wafaa.token, privateToken: pt, body: { audioBase64: fakeAudio, mime: 'audio/webm', duration: 3 } });
check('wafaa uploads private voice', voiceUp.status === 201 && voiceUp.data.message.type === 'voice'
  && !!voiceUp.data.message.audioUrl);
const voiceId = voiceUp.data.message.id;
check('friend private voice upload 401',
  (await api('/api/private/voice', { token: friend.token, body: { audioBase64: fakeAudio, mime: 'audio/webm' } })).status === 401);
async function raw(path, headers = {}) {
  const res = await fetch(BASE + path, { headers });
  return { status: res.status, bytes: (await res.arrayBuffer()).byteLength };
}
const playOwn = await raw(`/api/private/audio/${voiceId}`,
  { Authorization: 'Bearer ' + wafaa.token, 'x-private-token': pt });
check('voice playback with private session', playOwn.status === 200 && playOwn.bytes > 0);
const playFriend = await raw(`/api/private/audio/${voiceId}`, { Authorization: 'Bearer ' + friend.token });
check('friend voice playback blocked, no audio', playFriend.status === 401);
const playAnon = await raw(`/api/private/audio/${voiceId}`);
check('anon voice playback blocked', playAnon.status === 401);
const playStolen = await raw(`/api/private/audio/${voiceId}`,
  { Authorization: 'Bearer ' + friend.token, 'x-private-token': pt });
check('stolen session voice playback blocked', playStolen.status === 401);
const adminDl = await raw(`/api/admin/private/audio/${voiceId}`, { Authorization: 'Bearer ' + ADMIN });
check('admin downloads voice for transcription', adminDl.status === 200 && adminDl.bytes > 0);
check('admin audio no token 401', (await raw(`/api/admin/private/audio/${voiceId}`)).status === 401);

// رنين: كيوصل pending، التكرار السريع ما كيضاعفش، الصديقة محجوبة
const ring = await api('/api/private/ring', { token: wafaa.token, privateToken: pt, body: {} });
check('ring created', ring.status === 201 && ring.data.message.type === 'ring');
const ring2 = await api('/api/private/ring', { token: wafaa.token, privateToken: pt, body: {} });
check('rapid re-ring deduped', ring2.status === 200 && ring2.data.already === true);
check('friend ring 401',
  (await api('/api/private/ring', { token: friend.token, body: {} })).status === 401);
const pending3 = await api('/api/admin/private/pending', { admin: ADMIN });
check('pending has voice + ring with types', pending3.data.pending.length === 2
  && pending3.data.pending.some((m) => m.type === 'voice' && m.audioUrl)
  && pending3.data.pending.some((m) => m.type === 'ring'));

// جواب صوتي من Muse
const voiceReply = await api('/api/admin/private/reply-voice',
  { admin: ADMIN, body: { audioBase64: fakeAudio, mime: 'audio/mpeg', duration: 4,
      text: 'سلام وفاء', answerIds: pending3.data.pending.map((m) => m.id) } });
check('admin voice reply', voiceReply.status === 201 && voiceReply.data.message.sender === 'muse'
  && voiceReply.data.message.type === 'voice');
check('admin voice reply wrong token 401',
  (await api('/api/admin/private/reply-voice', { admin: 'nope', body: { audioBase64: fakeAudio, mime: 'audio/mpeg' } })).status === 401);
const pending4 = await api('/api/admin/private/pending', { admin: ADMIN });
check('pending cleared after voice reply', pending4.data.pending.length === 0);
const history2 = await api('/api/private/messages', { token: wafaa.token, privateToken: pt });
check('history includes voice/ring/muse-voice', history2.data.messages.some((m) => m.type === 'ring')
  && history2.data.messages.filter((m) => m.type === 'voice').length === 2);

// القفل كيحيد الجلسة
await api('/api/private/lock', { token: wafaa.token, privateToken: pt, body: {} });
const afterLock = await api('/api/private/messages', { token: wafaa.token, privateToken: pt });
check('locked session rejected', afterLock.status === 401);

// حد المحاولات: 8 غلطات ثم 429
const brute = (await api('/api/profile', { body: { name: 'محاول', password: 'test1234' } })).data;
let last;
for (let i = 0; i < 9; i++)
  last = await api('/api/private/unlock', { token: brute.token, body: { code: 'BAD' + i } });
check('rate limited after repeated wrong codes', last.status === 429);

console.log(failures ? `\n❌ ${failures} اختبارات فشلو` : '\n🎉 اختبارات الخصوصية نجحو');
process.exit(failures ? 1 : 0);
