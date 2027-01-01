// اختبار تصفح كضيف: غير العام 🌍، قراءة فقط، بلا حساب
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:3457';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, { token, body, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const wafaa = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const stranger = (await api('/api/profile', { body: { name: 'غريبة', password: 'test1234' } })).data;

const pubPost = await api('/api/posts', { token: wafaa.token,
  body: { text: 'منشور عام', page: 'facebook', visibility: 'public' } });
check('public post created', pubPost.status === 201 && pubPost.data.post.visibility === 'public');
const privPost = await api('/api/posts', { token: wafaa.token,
  body: { text: 'منشور الأصدقاء', page: 'facebook' } });
check('default post friends-only', privPost.data.post.visibility === 'friends');
const pubVid = await api('/api/videos', { token: wafaa.token, body: {
  videoBase64: Buffer.from('fake-public').toString('base64'), mime: 'video/mp4',
  duration: 5, caption: 'فيديو عام', page: 'tiktok', visibility: 'public' } });
check('public video created', pubVid.status === 201 && pubVid.data.video.visibility === 'public');
const privVid = await api('/api/videos', { token: wafaa.token, body: {
  videoBase64: Buffer.from('fake-private').toString('base64'), mime: 'video/mp4',
  duration: 5, caption: 'فيديو الأصدقاء', page: 'tiktok' } });
check('default video friends-only', privVid.data.video.visibility === 'friends');

const gPosts = await api('/api/guest/posts?page=facebook');
check('guest sees public post', gPosts.status === 200
  && gPosts.data.posts.some((p) => p.text === 'منشور عام'));
check('guest does not see friends-only post',
  !gPosts.data.posts.some((p) => p.text === 'منشور الأصدقاء'));
check('guest post hides user code', gPosts.data.posts.every((p) => !p.user.code));
const gVids = await api('/api/guest/videos?page=tiktok');
check('guest sees public video', gVids.status === 200
  && gVids.data.videos.some((v) => v.caption === 'فيديو عام'));
check('guest does not see friends-only video',
  !gVids.data.videos.some((v) => v.caption === 'فيديو الأصدقاء'));
check('guest video file url', gVids.data.videos[0].fileUrl.startsWith('/api/guest/videos/'));
const fileRes = await fetch(BASE + gVids.data.videos.find((v) => v.caption === 'فيديو عام').fileUrl);
check('guest can play public video file', fileRes.status === 200);
const privFile = await fetch(BASE + '/api/guest/videos/' + privVid.data.video.id + '/file');
check('guest cannot play friends-only video', privFile.status === 404);

// الضيف ما يقدرش ينشر ولا يهضر ولا يدخل للخاص/المساعدين/الحالات
check('guest cannot post', (await api('/api/guest/posts', { body: { text: 'x' } })).status === 401);
check('anon cannot post', (await api('/api/posts', { body: { text: 'x' } })).status === 401);
check('anon cannot chat', (await api('/api/messages/' + wafaa.user.id)).status === 401);
check('anon private 401', (await api('/api/private/messages')).status === 401);
check('anon assistants 401', (await api('/api/assistants')).status === 401);
check('anon statuses 401', (await api('/api/statuses')).status === 401);
check('anon favorites 401', (await api('/api/favorites')).status === 401);

// مستخدم مسجل ماشي صديق كيشوف العام غير
const sPosts = (await api('/api/posts?page=facebook', { token: stranger.token })).data.posts;
check('non-friend sees public only', sPosts.some((p) => p.text === 'منشور عام')
  && !sPosts.some((p) => p.text === 'منشور الأصدقاء'));

// الواجهة
const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
check('guest button', html.includes('تصفح كضيف 👀') && html.includes('id="guestBtn"'));
check('public visibility option', html.includes('عام 🌍') && html.includes('id="postVisibility"')
  && html.includes('id="videoVisibility"'));
check('guest mode in app', app.includes('window.guestMode') && app.includes('/api/guest/videos'));
check('login-may-be-required label', html.includes('قد يطلب تسجيل الدخول'));
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
