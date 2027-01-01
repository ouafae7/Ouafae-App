// اختبار فيديو برابط 🔗: تضمين رسمي، قائمة مضيفين، ضيف عام فقط
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:3457';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, { token, body, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
const me = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
// صداقة
await api('/api/friends/request', { token: me.token, body: { code: friend.user.code } });
const st = await api('/api/state', { token: friend.token });
const inc = st.data.incoming.find((f) => f.user.id === me.user.id);
await api(`/api/friends/${inc.friendshipId}/accept`, { token: friend.token, body: {} });

const cases = [
  ['youtube watch', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3', 'youtube', 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'],
  ['youtube shorts', 'https://youtube.com/shorts/abcDEF123_-', 'youtube', 'youtube-nocookie.com/embed/abcDEF123_-'],
  ['youtu.be', 'شوفي https://youtu.be/dQw4w9WgXcQ?si=x', 'youtube', 'youtube-nocookie.com/embed/dQw4w9WgXcQ'],
  ['tiktok', 'https://www.tiktok.com/@user/video/7234567890123456789', 'tiktok', 'https://www.tiktok.com/embed/v2/7234567890123456789'],
  ['instagram reel', 'https://www.instagram.com/reel/CabcDEF123_/', 'instagram', 'https://www.instagram.com/reel/CabcDEF123_/embed/'],
  ['instagram p', 'https://instagram.com/p/CabcDEF123_/', 'instagram', 'instagram.com/reel/CabcDEF123_/embed/'],
  ['facebook watch', 'https://www.facebook.com/watch/?v=123456789012345', 'facebook', 'facebook.com/plugins/video.php?href='],
  ['facebook reel', 'https://www.facebook.com/reel/123456789012345', 'facebook', 'plugins/video.php'],
  ['fb.watch', 'https://fb.watch/abcDEF123_/', 'facebook', 'plugins/video.php'],
];
for (const [name, url, provider, embedPart] of cases) {
  const r = await api('/api/videos/link', { token: me.token, body: { url, page: provider, visibility: 'public', caption: name } });
  check(name + ' accepted+embed', r.status === 201 && r.data.video.embed.provider === provider
    && r.data.video.embed.embedUrl.includes(embedPart) && r.data.video.fileUrl === null);
}
const evil = [
  'https://evil.com/watch?v=dQw4w9WgXcQ',
  'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
  'https://www.youtube.com@evil.com/watch?v=dQw4w9WgXcQ',
  'javascript:alert(1)',
  'https://www.youtube.com/watch?v="><script>alert(1)</script>',
  'https://vm.tiktok.com/ZMabc123/',
  'https://www.tiktok.com/@user/video/abc',
  'https://www.instagram.com/explore/',
  'not a url',
];
for (const url of evil) {
  const r = await api('/api/videos/link', { token: me.token, body: { url } });
  check('reject ' + url.slice(0, 42), r.status === 400);
}
check('anon cannot link', (await api('/api/videos/link', { body: { url: cases[0][1] } })).status === 401);

const priv = await api('/api/videos/link', { token: me.token,
  body: { url: 'https://youtu.be/priv12345_-', page: 'youtube', caption: 'رابط الأصدقاء' } });
check('friends-only default', priv.status === 201 && priv.data.video.visibility === 'friends');
const g = await api('/api/guest/videos?page=youtube');
check('guest sees public embed', g.data.videos.some((v) => v.caption === 'youtube watch' && v.embed));
check('guest not friends embed', !g.data.videos.some((v) => v.caption === 'رابط الأصدقاء'));
check('guest embed hides code', g.data.videos.every((v) => !v.user.code));
const gf = await fetch(BASE + '/api/guest/videos/' + priv.data.video.id + '/file');
check('guest embed no file leak', gf.status === 404);

// like/comment/save/delete on embed like other videos
const vid = priv.data.video.id;
check('like embed', (await api(`/api/videos/${vid}/like`, { token: friend.token, body: {} })).data.video.likes === 1);
check('comment embed', (await api(`/api/videos/${vid}/comments`, { token: friend.token, body: { text: 'زوين' } })).status === 201);
check('save embed', (await api(`/api/videos/${vid}/save`, { token: friend.token, body: {} })).data.video.saved === true);
check('delete embed', (await api('/api/videos/' + vid, { token: me.token, method: 'DELETE' })).status === 200);

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
check('link buttons all pages', ['facebook','tiktok','instagram','youtube'].every((k) => html.includes(`data-link-video="${k}"`)));
check('link dialog + guest hide', html.includes('id="linkVideoBox"') && html.includes('data-guest-hide>🔗'));
check('client embed allowlist', app.includes('EMBED_PREFIXES') && app.includes('youtube-nocookie.com/embed/'));
check('sw v33', sw.includes('wafaa-v34'));
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
