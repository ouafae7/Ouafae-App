// اختبار محتوى كل صفحة: فيديوهات ومنشورات كل تطبيق بوحدها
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
const friend = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
await api('/api/friends/request', { token: wafaa.token, body: { code: friend.user.code } });
const st = await api('/api/state', { token: friend.token });
await api(`/api/friends/${st.data.incoming[0].friendshipId}/accept`, { token: friend.token, body: {} });

for (const page of ['facebook','tiktok','instagram','youtube']) {
  const post = await api('/api/posts', { token: wafaa.token, body: { text: 'منشور ' + page, page } });
  check(`post tagged ${page}`, post.status === 201 && post.data.post.page === page);
  const vid = await api('/api/videos', { token: wafaa.token, body: {
    videoBase64: Buffer.from('fake-' + page).toString('base64'), mime: 'video/mp4', duration: 5,
    caption: 'فيديو ' + page, page } });
  check(`video tagged ${page}`, vid.status === 201 && vid.data.video.page === page);
}
// بلا وسم: منشور -> فيسبوك، فيديو -> تيك توك
const untaggedPost = await api('/api/posts', { token: wafaa.token, body: { text: 'منشور بلا وسم' } });
check('untagged post defaults facebook', untaggedPost.data.post.page === 'facebook');
const untaggedVid = await api('/api/videos', { token: wafaa.token, body: {
  videoBase64: Buffer.from('fake-untagged').toString('base64'), mime: 'video/mp4', duration: 5, caption: 'فيديو بلا وسم' } });
check('untagged video defaults tiktok', untaggedVid.data.video.page === 'tiktok');
// وسم غلط كيرجع للعادة
const badPost = await api('/api/posts', { token: wafaa.token, body: { text: 'وسم غلط', page: 'hacker' } });
check('bad page tag defaults', badPost.data.post.page === 'facebook');

for (const page of ['facebook','tiktok','instagram','youtube']) {
  const posts = (await api('/api/posts?page=' + page, { token: friend.token })).data.posts;
  check(`friend sees only ${page} posts`, posts.length >= 1 && posts.every((p) => p.page === page)
    && posts.some((p) => p.text === 'منشور ' + page));
  const vids = (await api('/api/videos?page=' + page, { token: friend.token })).data.videos;
  check(`friend sees only ${page} videos`, vids.length >= 1 && vids.every((v) => v.page === page)
    && vids.some((v) => v.caption === 'فيديو ' + page));
}
check('untagged post in facebook page',
  (await api('/api/posts?page=facebook', { token: friend.token })).data.posts.some((p) => p.text === 'منشور بلا وسم'));
check('untagged video in tiktok page',
  (await api('/api/videos?page=tiktok', { token: friend.token })).data.videos.some((v) => v.caption === 'فيديو بلا وسم'));
check('anon posts 401', (await api('/api/posts?page=facebook')).status === 401);
check('anon videos 401', (await api('/api/videos?page=tiktok')).status === 401);
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
