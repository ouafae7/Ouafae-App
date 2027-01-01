// اختبار v24: استطلاعات، فلاتر، أوامر صوتية/صلاة/راديو/أطفال في الواجهة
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
const a = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const b = (await api('/api/profile', { body: { name: 'صديقة', password: 'test1234' } })).data;
// صداقة
await api('/api/friends/request', { token: b.token, body: { code: a.user.code } });
const st = (await api('/api/state', { token: a.token })).data;
if (st.incoming?.length) await api(`/api/friends/${st.incoming[0].friendshipId}/accept`, { token: a.token, body: {} });

const poll = await api('/api/posts', { token: a.token, body: { text: 'شنو أحسن؟', page: 'tiktok', visibility: 'public', poll: { options: ['أحمر', 'أزرق', 'أخضر'] } } });
check('poll created per-page', poll.status === 201 && poll.data.post.page === 'tiktok' && poll.data.post.poll.options.length === 3);
const pid = poll.data.post.id;
const bad = await api('/api/posts', { token: a.token, body: { text: 'سؤال', poll: { options: ['وحدة'] } } });
check('poll needs 2+ options', bad.status === 400);
const vote = await api(`/api/posts/${pid}/vote`, { token: b.token, body: { option: 1 } });
check('friend votes, pct', vote.status === 200 && vote.data.post.poll.total === 1 && vote.data.post.poll.options[1].pct === 100 && vote.data.post.poll.myVote === 1);
const again = await api(`/api/posts/${pid}/vote`, { token: b.token, body: { option: 0 } });
check('vote once only', again.status === 409);
check('anon cannot vote', (await api(`/api/posts/${pid}/vote`, { body: { option: 0 } })).status === 401);
const guest = await api('/api/guest/posts?page=tiktok');
const gp = guest.data.posts.find((p) => p.id === pid);
check('guest sees public poll results, no myVote', !!gp && gp.poll.total === 1 && gp.poll.myVote === null);
const vid = await api('/api/videos', { token: a.token, body: { videoBase64: Buffer.from('fake').toString('base64'), mime: 'video/mp4', duration: 5, caption: 'فلتر', filter: 'sunset' } });
check('new filter sunset', vid.status === 201 && vid.data.video.filter === 'sunset');

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
check('sw v33', sw.includes('wafaa-v34'));
check('voice command button', html.includes('voiceCmdBtn') && app.includes('SpeechRecognition') && app.includes('ar-MA'));
check('prayer+adhkar', html.includes('prayerCity') && app.includes('api.aladhan.com') && app.includes('ADHKAR'));
check('radio verified links', html.includes('https://snrtlive.ma') && html.includes('https://www.hitradio.ma'));
check('kids links exact', html.includes('ktb-ltfl-xkxz76qxp4xg2xwxm') && html.includes('mshf-l-tfl-uc76s6xvxpxv6xm'));
check('poll composer+filters UI', html.includes('pollToggleBtn') && html.includes('videoPreview') && html.includes('value="vintage"'));
check('no unapproved extras', !html.includes('الطقس') && !html.includes('بيع وشراء'));
console.log(failures ? `\n${failures} FAIL` : '\nALL PASS');
process.exit(failures ? 1 : 0);
