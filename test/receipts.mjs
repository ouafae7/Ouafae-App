// اختبار v28: علامات ✓✓ (تصيفطات/وصلات/تقرأت)، متصل/آخر ظهور، بادجات حمراء 🔴
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
const BASE = process.env.BASE || 'http://localhost:3457';
const ADMIN = process.env.TEST_ADMIN_TOKEN || 'test-admin-token';
const CODE = process.env.TEST_PRIVATE_CODE || 'TEST-CODE-1234-ABCD';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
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
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
check('sw v33', sw.includes("const CACHE = 'wafaa-v34'"));
check('ticks html/css/speak', app.includes('ticksHtml') && app.includes('تقرأت ✓✓ زرقاء')
  && css.includes('.ticks-read') && css.includes('#34b7f1'));
check('presence text + online dot', app.includes('متصل الآن') && app.includes('آخر ظهور')
  && app.includes('online-dot') && css.includes('.online-dot'));
check('red badges on all page icons', ['whatsapp','facebook','tiktok','instagram','youtube','google','assistants','settings']
  .every((k) => html.includes(`data-badge="${k}"`)) && css.includes('.tab-badge') && css.includes('#e53935'));
check('badge voice announce + clear on open', app.includes('عندك ${n} جديد') && app.includes('/api/badges/seen'));
check('read receipts setting', html.includes('id="setReadReceipts"') && html.includes('علامات القراءة'));
check('changelog v30 ticks+badges', app.includes("APP_VERSION = 'wafaa-v34'")
  && app.includes('بادجات حمراء') && app.includes('علامات واتساب'));

const A = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const B = (await api('/api/profile', { body: { name: 'مريم', password: 'test1234' } })).data;
const C = (await api('/api/profile', { body: { name: 'خديجة', password: 'test1234' } })).data;
async function befriend(x, y) {
  await api('/api/friends/request', { token: x.token, body: { code: y.user.code } });
  const st = (await api('/api/state', { token: y.token })).data;
  await api(`/api/friends/${st.incoming[0].friendshipId}/accept`, { token: y.token, body: {} });
}
await befriend(A, B); await befriend(A, C);
await api('/api/state', { token: B.token }); // تهيئة البادجات بحال فتح التطبيق

// ✓ تصيفطات (مريم غير متصلة) + بادجة واتساب عندها
const m1 = await api('/api/messages', { token: A.token, body: { toId: B.user.id, text: 'سلام مريم' } });
check('sent tick ✓ offline', m1.status === 201 && m1.data.message.status === 'sent');
let badges = (await api('/api/badges', { token: B.token })).data.badges;
check('whatsapp badge unread', badges.whatsapp >= 1);

// مريم كتتصل: ✓✓ وصلات + متصل الآن عند وفاء
const eventsA = [];
const wsA = new WebSocket(BASE.replace('http', 'ws') + '/ws?token=' + A.token);
wsA.on('message', (raw) => eventsA.push(JSON.parse(raw)));
await new Promise((r) => wsA.on('open', r));
const wsB = new WebSocket(BASE.replace('http', 'ws') + '/ws?token=' + B.token);
await new Promise((r) => wsB.on('open', r));
await wait(400);
check('delivered event ✓✓', eventsA.some((e) => e.type === 'delivered' && e.userId === B.user.id));
let hist = (await api('/api/messages/' + B.user.id, { token: A.token })).data.messages;
check('delivered status', hist.find((m) => m.id === m1.data.message.id).status === 'delivered');
let stA = (await api('/api/state', { token: A.token })).data;
check('online presence', stA.friends.find((f) => f.user.id === B.user.id).online === true);

// مريم كتفتح المحادثة: ✓✓ زرقاء تقرأت + البادجة كتمسح
await api('/api/messages/' + A.user.id, { token: B.token });
await wait(200);
check('read event', eventsA.some((e) => e.type === 'read' && e.userId === B.user.id));
hist = (await api('/api/messages/' + B.user.id, { token: A.token })).data.messages;
check('read status blue', hist.find((m) => m.id === m1.data.message.id).status === 'read');
badges = (await api('/api/badges', { token: B.token })).data.badges;
check('whatsapp badge cleared after read', badges.whatsapp === 0);

// قطع الاتصال: غير متصل + آخر ظهور
wsB.close(); await wait(400);
stA = (await api('/api/state', { token: A.token })).data;
const fb = stA.friends.find((f) => f.user.id === B.user.id);
check('offline + lastSeen', fb.online === false && !!fb.user.lastSeen);

// خصوصية: مريم طفات علامات القراءة، الزرقاء ما كتبانش
await api('/api/me', { token: B.token, body: { settings: { readReceipts: false } } });
const m2 = await api('/api/messages', { token: A.token, body: { toId: B.user.id, text: 'ثانية' } });
await api('/api/messages/' + A.user.id, { token: B.token });
hist = (await api('/api/messages/' + B.user.id, { token: A.token })).data.messages;
check('hidden receipts cap at delivered',
  hist.find((m) => m.id === m2.data.message.id).status === 'delivered');
await api('/api/me', { token: B.token, body: { settings: { readReceipts: true } } });

// مجموعة: قراها واحد من جوج، من بعد كلشي
const grp = await api('/api/groups', { token: A.token, body: { name: 'العائلة', memberIds: [B.user.id, C.user.id] } });
const gid = grp.data.group.id;
const gm = await api(`/api/groups/${gid}/messages`, { token: A.token, body: { text: 'سلام المجموعة' } });
check('group sent tick', gm.data.message.status === 'sent' && gm.data.message.readCount === 0);
badges = (await api('/api/badges', { token: B.token })).data.badges;
check('group unread in whatsapp badge', badges.whatsapp >= 1);
await api(`/api/groups/${gid}/messages`, { token: B.token });
let ghist = (await api(`/api/groups/${gid}/messages`, { token: A.token })).data.messages;
let gmsg = ghist.find((m) => m.id === gm.data.message.id);
check('group partial read count', gmsg.readCount === 1 && gmsg.status !== 'read');
await api(`/api/groups/${gid}/messages`, { token: C.token });
ghist = (await api(`/api/groups/${gid}/messages`, { token: A.token })).data.messages;
gmsg = ghist.find((m) => m.id === gm.data.message.id);
check('group read by all blue', gmsg.readCount === 2 && gmsg.status === 'read');

// بادجات الصفحات: منشور فيسبوك وتيك توك، كتمسح بفتح الصفحة
await api('/api/badges', { token: B.token });
await api('/api/posts', { token: A.token, body: { text: 'منشور فيسبوك', page: 'facebook' } });
badges = (await api('/api/badges', { token: B.token })).data.badges;
check('facebook badge new post', badges.facebook >= 1);
badges = (await api('/api/badges/seen', { token: B.token, body: { page: 'facebook' } })).data.badges;
check('facebook badge cleared on open', badges.facebook === 0);
await api('/api/posts', { token: A.token, body: { text: 'منشور تيك توك', page: 'tiktok' } });
badges = (await api('/api/badges', { token: B.token })).data.badges;
check('tiktok badge new post', badges.tiktok >= 1);
badges = (await api('/api/badges/seen', { token: B.token, body: { page: 'tiktok' } })).data.badges;
check('tiktok badge cleared on open', badges.tiktok === 0);

// المساعدون: رسالة المستخدم وصلات ✓✓، وتقرأت ملي كيتجاوب؛ جواب المساعد كيزيد البادجة
const asst = await api('/api/assistants/teacher/messages', { token: B.token, body: { text: 'شرحي ليا الجمع' } });
check('assistant delivered tick', asst.data.message.status === 'delivered');
const pend = await api('/api/admin/assistants/pending', { admin: ADMIN });
const mine = pend.data.pending.filter((m) => m.userId === B.user.id || m.text === 'شرحي ليا الجمع');
await api('/api/admin/assistants/reply', { admin: ADMIN,
  body: { userId: B.user.id, assistantId: 'teacher', text: 'الجمع هو الزيادة', answerIds: mine.map((m) => m.id) } });
let ahist = (await api('/api/assistants/teacher/messages', { token: B.token })).data.messages;
check('assistant read tick after reply',
  ahist.find((m) => m.id === asst.data.message.id).status === 'read');
badges = (await api('/api/badges', { token: B.token })).data.badges;
check('assistants badge cleared after opening chat', badges.assistants === 0);

// المحادثة الخاصة: ✓✓ وصلات، زرقاء ملي Muse كيشوفها/يجاوب، والصديقة بلا كود 401
check('private anon 401', (await api('/api/private/messages', {})).status === 401);
check('private friend no-code 401', (await api('/api/private/messages', { token: B.token })).status === 401);
const unlock = await api('/api/private/unlock', { token: A.token, body: { code: CODE } });
const pt = unlock.data.privateToken;
const pm = await api('/api/private/messages', { token: A.token, privateToken: pt, body: { text: 'سلام Muse' } });
check('private delivered tick', pm.data.message.status === 'delivered');
const ppend = await api('/api/admin/private/pending', { admin: ADMIN });
await api('/api/admin/private/reply', { admin: ADMIN,
  body: { text: 'سلام وفاء 💗', answerIds: ppend.data.pending.map((m) => m.id) } });
const phist = (await api('/api/private/messages', { token: A.token, privateToken: pt })).data.messages;
check('private read tick after reply',
  phist.find((m) => m.id === pm.data.message.id).status === 'read');

wsA.close();
console.log(failures ? `\n${failures} FAIL` : '\nALL PASS');
process.exit(failures ? 1 : 0);
