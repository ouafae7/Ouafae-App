// كلمة السر v34: الاسم بوحدو ما يدخّلكش لحساب واحد آخر
import fs from 'node:fs';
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
const login = (name, password) => api('/api/profile', null, { name, password });

// إنشاء حساب جديد بالاسم + كلمة السر
const nora = await login('نورة', 'sirr1234');
check('حساب جديد يتصايب', nora.status === 201 && !!nora.data.token && nora.data.created === true);
// الاسم بوحدو / كلمة سر قصيرة مرفوضة
check('بلا كلمة سر مرفوض', (await api('/api/profile', null, { name: 'نورة' })).status === 400);
check('كلمة سر قصيرة مرفوضة', (await login('نورة', 'abc')).status === 400);
// واحد آخر كيكتب اسم نورة بكلمة سر غلاطة: ما يدخلش وما يتصايبش حساب جديد
const thief = await login('نورة', 'ghalat999');
check('كلمة سر غلاطة = 401 بلا توكن', thief.status === 401 && !thief.data.token);
check('نفس الاسم بمسافات زايدة + غلاطة = 401', (await login('  نورة  ', 'ghalat999')).status === 401);
// الدخول الصحيح كيرجع نفس الحساب
const again = await login('نورة', 'sirr1234');
check('دخول صحيح = نفس الحساب', again.status === 200 && again.data.user.id === nora.data.user.id
  && again.data.user.code === nora.data.user.code && !!again.data.token);
check('الجلسة القديمة باقية خدامة', (await api('/api/me', nora.data.token)).status === 200);
check('hasPassword صحيح', (await api('/api/state', again.data.token)).data.hasPassword === true);

// حساب قديم بلا كلمة سر (تصايب قبل v34 في قاعدة الاختبار): أول دخول كيدير كلمة السر
const legacy = await login('قديمة', 'jdida1234');
check('حساب قديم: أول دخول كيدير كلمة السر', legacy.status === 200 && legacy.data.passwordSet === true
  && legacy.data.user.code === 'LEGACY0001');
check('حساب قديم: من بعد الغلاطة مرفوضة', (await login('قديمة', 'ghalat999')).status === 401);
check('حساب قديم: الصحيحة كتدخل', (await login('قديمة', 'jdida1234')).status === 200);

// تبديل كلمة السر من الإعدادات
check('تبديل بلا الحالية مرفوض', (await api('/api/me/password', again.data.token,
  { password: 'jdida5678' })).status === 401);
check('تبديل بالحالية الغلاطة مرفوض', (await api('/api/me/password', again.data.token,
  { password: 'jdida5678', currentPassword: 'ghalat999' })).status === 401);
check('تبديل صحيح', (await api('/api/me/password', again.data.token,
  { password: 'jdida5678', currentPassword: 'sirr1234' })).status === 200);
check('كلمة السر القديمة ما بقاتش خدامة', (await login('نورة', 'sirr1234')).status === 401);
check('كلمة السر الجديدة خدامة', (await login('نورة', 'jdida5678')).status === 200);
check('الجلسة الأخرى تسدات بعد التبديل', (await api('/api/me', nora.data.token)).status === 401);
check('هاد الجلسة باقية خدامة', (await api('/api/me', again.data.token)).status === 200);

// تبديل الاسم لاسم مستعمل مرفوض
check('تبديل الاسم لاسم مستعمل = 409', (await api('/api/me', again.data.token,
  { name: 'قديمة' })).status === 409);

// الضيف والمحادثة الخاصة ما تبدلوش
check('ضيف عام خدام', (await api('/api/guest/posts')).status === 200);
check('خاص بلا توكن = 401', (await api('/api/private/messages')).status === 401);
check('مساعدون بلا توكن = 401', (await api('/api/assistants/teacher/messages')).status === 401);

// الواجهة: خانة كلمة السر في الدخول والإعدادات + v34
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
check('خانة كلمة السر في تسجيل الدخول', html.includes('id="passwordInput"') && html.includes('كلمة السر 🔑'));
check('كلمة السر في الإعدادات', html.includes('id="savePasswordBtn"') && app.includes('/api/me/password'));
check('sw + changelog v36', sw.includes('wafaa-v36') && app.includes("APP_VERSION = 'wafaa-v36'"));
check('عدّاد حروف + زر إظهار', html.includes('id="passwordCount"') && html.includes('id="togglePasswordBtn"')
  && app.includes('كتبتي') && app.includes('cleanPw'));
// كلمة سر عربية طويلة + مسافات لوحة المفاتيح (شكوى وفاء: أكثر من 4 وترفض)
const ar = await login('عربية', '  كلمةسرطويلة١٢٣  ');
check('كلمة سر عربية طويلة كتخدم', ar.status === 201 && !!ar.data.token);
check('نفس العربية بلا مسافات كتدخل', (await login('عربية', 'كلمةسرطويلة١٢٣')).status === 200);
check('عربية غلاطة مرفوضة', (await login('عربية', 'كلمةسرأخرى٩٩٩')).status === 401);
const long = await login('طويلة', 'a'.repeat(60));
check('كلمة سر طويلة 60 حرف كتخدم', long.status === 201);

// زر العين 👁️: ضغطة كتبيّن، ضغطة أخرى كتخفي (الدخول + الإعدادات) — v36
check('العين خارج label (سبب العطل)', !/<label[^>]*>(?:(?!<\/label>)[\s\S])*togglePasswordBtn/.test(html)
  && !/<label[^>]*>(?:(?!<\/label>)[\s\S])*toggleNewPasswordBtn/.test(html)
  && html.includes('id="toggleCurrentPasswordBtn"'));
{
  const src = app.match(/const cleanPw[\s\S]*?wirePassword\('currentPasswordInput'[^;]*;/)[0];
  const els = {};
  const mk = (id) => els[id] = { id, type:'password', value:'سر12345', textContent:'👁️', title:'', dataset:{},
    _h:{}, addEventListener(t,f){ this._h[t]=f; }, setAttribute(k,v){ this[k]=v; }, focus(){}, setSelectionRange(){} };
  ['passwordInput','passwordCount','togglePasswordBtn','newPasswordInput','newPasswordCount','toggleNewPasswordBtn','currentPasswordInput','toggleCurrentPasswordBtn'].forEach(mk);
  new Function('document', src)({ getElementById:(id)=>els[id]||null });
  const ev = { preventDefault(){}, stopPropagation(){} };
  for (const [inp,tog] of [['passwordInput','togglePasswordBtn'],['newPasswordInput','toggleNewPasswordBtn'],['currentPasswordInput','toggleCurrentPasswordBtn']]) {
    els[tog]._h.click(ev);
    check('👁️ كتبيّن ' + inp, els[inp].type==='text' && els[tog].textContent==='🙈' && els[tog]['aria-pressed']==='true');
    els[tog]._h.click(ev);
    check('🙈 كتخفي ' + inp, els[inp].type==='password' && els[tog].textContent==='👁️' && els[tog]['aria-pressed']==='false');
  }
}

console.log(failures ? `\n❌ ${failures} فشلو` : '\n✅ كاملين نجحو');
process.exit(failures ? 1 : 0);
