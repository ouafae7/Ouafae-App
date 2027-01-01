// اختبار المساعدين: عزل الخيوط بين المستخدمين، وسم pending، جواب الإدارة، حد الإفراط
const BASE = process.env.BASE || 'http://localhost:3457';
const ADMIN = process.env.TEST_ADMIN_TOKEN || 'test-admin-token';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, { token, admin, body } = {}) {
  const res = await fetch(BASE + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json',
      ...(admin ? { Authorization: 'Bearer ' + admin } : token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
async function raw(path, headers = {}) {
  const res = await fetch(BASE + path, { headers });
  return { status: res.status, bytes: (await res.arrayBuffer()).byteLength };
}

const wafaa = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
check('profiles', !!wafaa.token && !!friend.token);

// لائحة المساعدين: بلا Muse (هي بالكود السري بوحدها)
const list = await api('/api/assistants', { token: wafaa.token });
check('assistants list without muse', list.status === 200 && list.data.assistants.length === 8
  && !list.data.assistants.some((a) => a.id === 'muse'));
check('assistants list anon 401', (await api('/api/assistants', {})).status === 401);
check('unknown assistant 404',
  (await api('/api/assistants/muse/messages', { token: wafaa.token })).status === 404);

// ترحيب عند أول فتح + رسالة نصية
const t1 = await api('/api/assistants/teacher/messages', { token: wafaa.token });
check('welcome seeded', t1.status === 200 && t1.data.messages.length === 1
  && t1.data.messages[0].sender === 'assistant');
const sent = await api('/api/assistants/teacher/messages',
  { token: wafaa.token, body: { text: 'شرحي ليا الكسور' } });
check('user sends to teacher', sent.status === 201);

// عزل: الصديقة ما كتشوفش خيط وفاء، عندها خيطها بوحدها
const friendThread = await api('/api/assistants/teacher/messages', { token: friend.token });
check('friend thread isolated (only own welcome)', friendThread.data.messages.length === 1
  && !friendThread.data.messages.some((m) => m.text === 'شرحي ليا الكسور'));
check('anon thread 401', (await api('/api/assistants/teacher/messages', {})).status === 401);
check('anon send 401',
  (await api('/api/assistants/teacher/messages', { body: { text: 'سلام' } })).status === 401);

// صوت + رنين
const fakeAudio = Buffer.from('fake-voice-bytes-for-test').toString('base64');
const voiceUp = await api('/api/assistants/chef/voice',
  { token: wafaa.token, body: { audioBase64: fakeAudio, mime: 'audio/wav', duration: 3 } });
check('voice upload wav accepted', voiceUp.status === 201 && voiceUp.data.message.type === 'voice');
const voiceId = voiceUp.data.message.id;
check('own voice playback', (await raw(`/api/assistants/audio/${voiceId}`,
  { Authorization: 'Bearer ' + wafaa.token })).status === 200);
check('friend cannot play others voice', (await raw(`/api/assistants/audio/${voiceId}`,
  { Authorization: 'Bearer ' + friend.token })).status === 404);
check('anon voice playback 401', (await raw(`/api/assistants/audio/${voiceId}`)).status === 401);
const ring = await api('/api/assistants/story/ring', { token: wafaa.token, body: {} });
check('ring created', ring.status === 201 && ring.data.message.type === 'ring');
const ring2 = await api('/api/assistants/story/ring', { token: wafaa.token, body: {} });
check('rapid re-ring deduped', ring2.status === 200 && ring2.data.already === true);

// pending موسوم بالمساعد والمستخدم؛ بلا توكن إداري محجوب
check('admin assistants pending no token 401',
  (await api('/api/admin/assistants/pending', {})).status === 401);
check('admin assistants pending wrong token 401',
  (await api('/api/admin/assistants/pending', { admin: 'nope' })).status === 401);
const pending = await api('/api/admin/assistants/pending', { admin: ADMIN });
check('pending tagged assistant+user', pending.status === 200 && pending.data.pending.length === 3
  && pending.data.pending.every((m) => m.assistantId && m.userId === wafaa.user.id && m.userName === 'وفاء')
  && pending.data.pending.some((m) => m.assistantId === 'teacher' && m.type === 'text')
  && pending.data.pending.some((m) => m.assistantId === 'chef' && m.type === 'voice' && m.audioUrl)
  && pending.data.pending.some((m) => m.assistantId === 'story' && m.type === 'ring'));
check('admin downloads assistant voice',
  (await raw(`/api/admin/assistants/audio/${voiceId}`, { Authorization: 'Bearer ' + ADMIN })).status === 200);
check('admin assistant audio no token 401',
  (await raw(`/api/admin/assistants/audio/${voiceId}`)).status === 401);

// جواب نصي + صوتي من الإدارة كيرجع لنفس الخيط وكيخوى pending
const teacherPending = pending.data.pending.filter((m) => m.assistantId === 'teacher');
const reply = await api('/api/admin/assistants/reply', { admin: ADMIN,
  body: { userId: wafaa.user.id, assistantId: 'teacher', text: 'الكسور ساهلين 🌸',
    answerIds: teacherPending.map((m) => m.id) } });
check('admin text reply', reply.status === 201 && reply.data.message.sender === 'assistant');
const restPending = pending.data.pending.filter((m) => m.assistantId !== 'teacher');
for (const aid of ['chef', 'story']) {
  const ids = restPending.filter((m) => m.assistantId === aid).map((m) => m.id);
  const vr = await api('/api/admin/assistants/reply-voice', { admin: ADMIN,
    body: { userId: wafaa.user.id, assistantId: aid, audioBase64: fakeAudio,
      mime: 'audio/mpeg', duration: 4, text: 'جواب صوتي', answerIds: ids } });
  check(`admin voice reply ${aid}`, vr.status === 201 && vr.data.message.type === 'voice');
}
check('admin reply wrong token 401', (await api('/api/admin/assistants/reply',
  { admin: 'nope', body: { userId: wafaa.user.id, assistantId: 'teacher', text: 'x' } })).status === 401);
const pending2 = await api('/api/admin/assistants/pending', { admin: ADMIN });
check('pending cleared after replies', pending2.data.pending.length === 0);
const history = await api('/api/assistants/teacher/messages', { token: wafaa.token });
check('thread history has reply', history.data.messages.length === 3
  && history.data.messages[2].sender === 'assistant');
const friendHistory = await api('/api/assistants/teacher/messages', { token: friend.token });
check('friend still isolated after reply', friendHistory.data.messages.length === 1);

// حد الإفراط: 10 رسائل بلا جواب ثم 429
const spammer = (await api('/api/profile', { body: { name: 'مزعج', password: 'test1234' } })).data;
let last;
for (let i = 0; i < 11; i++)
  last = await api('/api/assistants/chef/messages', { token: spammer.token, body: { text: 'رسالة ' + i } });
check('pending rate limit 429', last.status === 429);

console.log(failures ? `\n❌ ${failures} اختبارات فشلو` : '\n🎉 اختبارات المساعدين نجحو');
process.exit(failures ? 1 : 0);
