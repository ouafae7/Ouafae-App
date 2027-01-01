// اختبار سريع: جوج مستعملين، صداقة، رسالة، صوت، تصوينة، حظر
import WebSocket from 'ws';
const BASE = process.env.BASE || 'http://localhost:3456';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, token, body) {
  const res = await fetch(BASE + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const health = await api('/api/health');
check('health', health.data.ok === true);

const a = (await api('/api/profile', null, { name: 'وفاء', password: 'test1234' })).data;
const b = (await api('/api/profile', null, { name: 'مريم', password: 'test1234' })).data;
check('إنشاء جوج بروفايلات', !!a.token && !!b.token);
check('كود من 10 حروف', a.user.code.length === 10 && b.user.code.length === 10);

const qr = await api('/api/me/qr', a.token);
check('QR كيتولد', typeof qr.data.qr === 'string' && qr.data.qr.startsWith('data:image/png'));

// قبل الصداقة: الرسالة ممنوعة
const early = await api('/api/messages', a.token, { toId: b.user.id, text: 'سلام' });
check('الرسالة قبل الصداقة ممنوعة', early.status === 403);

const req = await api('/api/friends/request', a.token, { code: b.user.code });
check('طلب صداقة بالكود', req.status === 201);
const bState = (await api('/api/state', b.token)).data;
check('الطلب وصل للمستقبِل', bState.incoming.length === 1);
const accept = await api(`/api/friends/${bState.incoming[0].friendshipId}/accept`, b.token, {});
check('قبول الصداقة', accept.data.ok === true);

// WebSocket ديال مريم باش نتحققو من الأحداث المباشرة
const events = [];
const wsB = new WebSocket(BASE.replace('http', 'ws') + '/ws?token=' + b.token);
wsB.on('message', (raw) => events.push(JSON.parse(raw)));
await new Promise((r) => wsB.on('open', r));
await wait(200);

const msg = await api('/api/messages', a.token, { toId: b.user.id, text: 'سلام مريم 🌸' });
check('إرسال رسالة نصية', msg.status === 201);
await wait(300);
check('الرسالة وصلات مباشرة بـ WebSocket', events.some((e) => e.type === 'message' && e.message.text.includes('سلام')));

const tinyAudio = Buffer.alloc(2000, 7).toString('base64');
const voice = await api('/api/voice', a.token, { toId: b.user.id, audioBase64: tinyAudio, mime: 'audio/webm', duration: 2 });
check('إرسال مقطع صوتي', voice.status === 201 && !!voice.data.message.audioUrl);
await wait(300);
check('حدث الصوت وصل مباشرة (للتشغيل التلقائي)', events.some((e) => e.type === 'voice'));
const audioRes = await fetch(BASE + voice.data.message.audioUrl + '?token=' + b.token);
check('تحميل المقطع الصوتي', audioRes.status === 200 && (await audioRes.arrayBuffer()).byteLength === 2000);

// تصوينة
const wsA = new WebSocket(BASE.replace('http', 'ws') + '/ws?token=' + a.token);
await new Promise((r) => wsA.on('open', r));
wsA.send(JSON.stringify({ type: 'ring', toId: b.user.id }));
await wait(300);
check('التصوينة وصلات مباشرة', events.some((e) => e.type === 'ring' && e.from.name === 'وفاء'));
wsB.send(JSON.stringify({ type: 'ring-answer', toId: a.user.id }));
await wait(300);

// الإعدادات والحظر
const set = await api('/api/me', a.token, { settings: { theme: 'purple', autoplay: false } });
check('حفظ الإعدادات', set.data.settings.theme === 'purple');
await api('/api/block', b.token, { userId: a.user.id });
const afterBlock = await api('/api/messages', a.token, { toId: b.user.id, text: 'سلام' });
check('بعد الحظر الرسالة ممنوعة', afterBlock.status === 403);
await api('/api/unblock', b.token, { userId: a.user.id });
const bState2 = (await api('/api/state', b.token)).data;
check('فك الحظر', bState2.blocked.length === 0);

wsA.close(); wsB.close();
console.log(failures ? `\n❌ ${failures} اختبارات فشلو` : '\n🎉 كلشي نجح');
process.exit(failures ? 1 : 0);
