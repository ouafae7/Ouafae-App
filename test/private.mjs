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

const wafaa = (await api('/api/profile', { body: { name: 'وفاء' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة' } })).data;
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

// القفل كيحيد الجلسة
await api('/api/private/lock', { token: wafaa.token, privateToken: pt, body: {} });
const afterLock = await api('/api/private/messages', { token: wafaa.token, privateToken: pt });
check('locked session rejected', afterLock.status === 401);

// حد المحاولات: 8 غلطات ثم 429
const brute = (await api('/api/profile', { body: { name: 'محاول' } })).data;
let last;
for (let i = 0; i < 9; i++)
  last = await api('/api/private/unlock', { token: brute.token, body: { code: 'BAD' + i } });
check('rate limited after repeated wrong codes', last.status === 429);

console.log(failures ? `\n❌ ${failures} اختبارات فشلو` : '\n🎉 اختبارات الخصوصية نجحو');
process.exit(failures ? 1 : 0);
