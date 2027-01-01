// الدخول بالاسم فقط v37: بلا كلمة سر، ونفس الاسم في جهاز آخر = حساب منفصل خاوي
import fs from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:3456';
const CODE = process.env.TEST_PRIVATE_CODE || 'TEST-CODE-1234-ABCD';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, token, body, privateToken) {
  const res = await fetch(BASE + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(privateToken ? { 'x-private-token': privateToken } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const login = (name) => api('/api/profile', null, { name });

// حساب وفاء الأصلي + صديقة + محادثة بيناتهم
const wafaa = (await login('وفاء')).data;
check('دخول بالاسم فقط كيتصايب حساب', !!wafaa.token && wafaa.created === true);
const friend = (await login('مريم')).data;
await api('/api/friends/request', wafaa.token, { code: friend.user.code });
const fState = (await api('/api/state', friend.token)).data;
await api(`/api/friends/${fState.incoming[0].friendshipId}/accept`, friend.token, {});
await api('/api/messages', wafaa.token, { toId: friend.user.id, text: 'رسالة سرية ديال وفاء' });
check('وفاء عندها صديقة', (await api('/api/state', wafaa.token)).data.friends.length === 1);

// المحادثة الخاصة: وفاء كتفتح بالكود
const unlock = await api('/api/private/unlock', wafaa.token, { code: CODE });
check('فتح المحادثة الخاصة بالكود', unlock.status === 200 && !!unlock.data.privateToken);
await api('/api/private/messages', wafaa.token, { text: 'خاص بوفاء' }, unlock.data.privateToken);

// واحد آخر كيدخل بنفس الاسم «وفاء» من جهاز آخر: حساب منفصل خاوي
const dupRes = await login('وفاء');
const dup = dupRes.data;
check('نفس الاسم = حساب جديد منفصل', dupRes.status === 201 && dup.created === true
  && dup.user.id !== wafaa.user.id && dup.user.code !== wafaa.user.code && dup.user.name === 'وفاء');
const dupState = (await api('/api/state', dup.token)).data;
check('الحساب الجديد بلا أصدقاء', dupState.friends.length === 0 && dupState.incoming.length === 0);
const dupHist = await api('/api/messages/' + friend.user.id, dup.token);
check('ما كيشوفش محادثة وفاء مع صديقتها',
  !(dupHist.data.messages || []).some((m) => (m.text || '').includes('سرية')));
check('ما يقدرش يصيفط لصديقة وفاء', (await api('/api/messages', dup.token,
  { toId: friend.user.id, text: 'أنا وفاء؟' })).status === 403);
// المحادثة الخاصة: بلا كود ما كاين والو، وجلسة وفاء ما خداماش عندو
check('خاص بلا كود = 401 بلا بيانات', (await api('/api/private/messages', dup.token)).status === 401);
check('جلسة وفاء الخاصة ما خداماش في الحساب الآخر',
  (await api('/api/private/messages', dup.token, undefined, unlock.data.privateToken)).status === 401);
check('كود غلط = 403', (await api('/api/private/unlock', dup.token, { code: 'WRONG-CODE-0000' })).status === 403);
// حساب وفاء الأصلي باقي خدام بتوكن جهازها
check('حساب وفاء الأصلي باقي بتوكنها', (await api('/api/me', wafaa.token)).data.user.id === wafaa.user.id);
check('محادثتها الخاصة باقية عندها',
  (await api('/api/private/messages', wafaa.token, undefined, unlock.data.privateToken))
    .data.messages.some((m) => m.text === 'خاص بوفاء'));

// بلا اسم مرفوض، والضيف/المساعدون ما تبدلوش
check('بلا اسم = 400', (await login('  ')).status === 400);
check('ضيف عام خدام', (await api('/api/guest/posts')).status === 200);
check('خاص بلا توكن = 401', (await api('/api/private/messages')).status === 401);
check('مساعدون بلا توكن = 401', (await api('/api/assistants/teacher/messages')).status === 401);

// الصورة الشخصية: وفاء كتدير صورة وكتبان عند صديقتها
const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
check('حفظ الصورة الشخصية', (await api('/api/me/avatar', wafaa.token, { avatar: tinyPng })).status === 200);
const friendView = (await api('/api/state', friend.token)).data;
check('الصورة كتبان عند الصديقة', friendView.friends[0].user.avatar === tinyPng);

// الواجهة: بلا خانة كلمة سر/عين/عدّاد/إعدادات كلمة السر + v37
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
check('بلا خانة كلمة سر في الدخول', !html.includes('passwordInput') && !html.includes('togglePasswordBtn')
  && !html.includes('passwordCount'));
check('بلا كلمة سر في الإعدادات', !html.includes('savePasswordBtn') && !html.includes('newPasswordInput')
  && !app.includes('/api/me/password') && !app.includes('wirePassword'));
check('أفاتار ملون مميز لكل حساب', app.includes('AVATAR_COLORS') && app.includes('avatarColor(u)')
  && app.includes("avatarHtml(f.user)") && app.includes('chatAvatar') && app.includes('member-avatars'));
check('زر بدلي صورتك واضح في الإعدادات', html.includes('📷 بدلي صورتك') && html.includes('myAvatarPreview'));
check('تسجيل الدخول مكتوب واضح + ضيف', html.includes('🔑 تسجيل الدخول') && html.includes('تصفح كضيف 👀'));
check('sw + changelog v37', sw.includes('wafaa-v37') && app.includes("APP_VERSION = 'wafaa-v37'")
  && app.includes('حيّدنا كلمة السر'));

console.log(failures ? `\n❌ ${failures} فشلو` : '\n✅ كاملين نجحو');
process.exit(failures ? 1 : 0);
