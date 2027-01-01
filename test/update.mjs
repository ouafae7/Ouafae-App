// اختبار v27: زر التحديث 🔄 ولوحة الجديد ✨
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:3457';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

check('sw v33', sw.includes("const CACHE = 'wafaa-v37'"));
check('sw skipWaiting via message only', sw.includes("e.data.type === 'SKIP_WAITING'") && !/install[\s\S]{0,300}self\.skipWaiting\(\)/.test(sw.split('message')[0]));
check('sw activate clears old caches + claim', sw.includes('caches.delete') && sw.includes('clients.claim()'));
check('update button header+settings icon-only data-speak', html.includes('id="updateBtn"') && html.includes('id="updateBtnSettings"') && html.includes('data-speak="تحديث"'));
check('whats-new button+panel', html.includes('id="whatsNewBtn"') && html.includes('id="whatsNewPanel"') && html.includes('id="appVersionNote"'));
check('update banner كاين جديد', html.includes('id="updateBanner"') && html.includes('كاين جديد 🔄'));
check('changelog v30 Darija', app.includes("APP_VERSION = 'wafaa-v37'") && app.includes('CHANGELOG') && app.includes('زر التحديث'));
check('check flow: reg.update + waiting + server version compare', app.includes('swReg.update()') && app.includes('swReg.waiting') && app.includes("fetch('/sw.js?ts='"));
check('apply flow: SKIP_WAITING + cache clear + reload', app.includes("postMessage({ type:'SKIP_WAITING' })") && app.includes('caches.delete') && app.includes('location.reload()'));
check('auto banner on updatefound/installed', app.includes('updatefound') && app.includes('showUpdateBanner()'));
check('controllerchange reload only when requested', app.includes('controllerchange') && app.includes('updateRequested && !updateReloaded'));
check('no data loss: localStorage only flag, never cleared', app.includes("localStorage.setItem('wafaa_just_updated'") && !app.includes('localStorage.clear'));
check('voice guide + voice command update', app.includes("guideSpeak('كاين جديد") && app.includes('/التحديث|الجديد|حدث/'));
check('login button labeled تسجيل الدخول big', html.includes('login-btn') && html.includes('🔑 تسجيل الدخول') && html.includes('data-speak="تسجيل الدخول"'));
check('create account + guest labels clear', html.includes('حساب جديد خاوي') && html.includes('تصفح كضيف 👀'));
check('voice guide announces login', app.includes('اضغط على تسجيل الدخول'));
check('login css big', css.includes('.btn.login-btn'));
check('banner css', css.includes('.update-banner') && css.includes('.whats-new'));

// السيرفر كيقدم النسخة الجديدة وsw بلا كاش
const swRes = await fetch(BASE + '/sw.js');
check('live sw v33 + no-cache', swRes.status === 200 && (await swRes.text()).includes('wafaa-v37') && /no-cache/.test(swRes.headers.get('cache-control') || ''));
const idx = await (await fetch(BASE + '/')).text();
check('live index has update button', idx.includes('id="updateBtn"') && idx.includes('كاين جديد'));
check('anon private 401', (await fetch(BASE + '/api/private/messages')).status === 401);
check('health ok', (await fetch(BASE + '/api/health')).status === 200);

console.log(failures ? `\n${failures} FAIL` : '\nALL PASS');
process.exit(failures ? 1 : 0);
