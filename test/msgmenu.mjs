// اختبار v29: اختيارات الضغط المطول (حذف لديّ/للجميع، تعديل، تثبيت، تحويل، تغيير الصوت)
// + محادثة بملء الشاشة + ثيمات الألوان
import { readFileSync } from 'node:fs';
const BASE = process.env.BASE || 'http://localhost:3457';
const CODE = process.env.TEST_PRIVATE_CODE || 'TEST-CODE-1234-ABCD';
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
async function api(path, { token, privateToken, body, method } = {}) {
  const res = await fetch(BASE + path, {
    method: method || (body !== undefined ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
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
check('v33 new UI approved preview', css.includes('v33: الواجهة الجديدة') && css.includes('--gold')
  && css.includes('.chat-list-search') && html.includes('id="chatSearchList"')
  && html.includes('🔑 تسجيل الدخول') && html.includes('id="updateBtn"')
  && app.includes('واجهة جديدة زوينة') && !html.includes('تطبيق المحادثة ديالك'));
check('no instruction text under composer + messages fill screen', !html.includes('wa-note')
  && !html.includes('اضغط مطولاً على الميكروفون باش تصيفط')
  && css.includes('height:100dvh') && css.includes('body.chat-full .wa-messages'));
check('typing indicator instant', app.includes('typingBubbleHtml') && app.includes('كيكتب') && css.includes('typing-dots'));
check('long-press + contextmenu + menu button', app.includes('openMsgMenu')
  && app.includes('contextmenu') && app.includes('msg-menu-btn') && app.includes('550'));
check('menu options labels', ['حذف لدى الجميع','حذف لديّ','تغيير الصوت','رد','تحويل',
  'المفضلة','نسخ','تثبيت','معلومات','تعديل','سماع'].every((t) => app.includes(t)));
check('voice change presets + preview + confirm', app.includes('VOICE_PRESETS')
  && app.includes('عاود سمعي') && app.includes('تأكيد تغيير الصوت')
  && app.includes('transformVoiceBlob(st.original'));
check('fullscreen chat css+js', css.includes('body.chat-full .topbar')
  && css.includes('position:fixed;inset:0') && app.includes('enterChatFull')
  && ['chat','group','private','assistant'].every((k) => app.includes(`enterChatFull('${k}')`))
  && html.includes('id="chatBackBtn"') && app.includes('popstate'));
check('color themes ui', ['gold','silver','rainbow','pink','red','blue','green','purple','night','pages']
  .every((k) => html.includes(`data-color-theme="${k}"`) && html.includes(`value="${k}"`))
  && html.includes('ذهبي ✨') && html.includes('فضي 🩶') && html.includes('ألوان مختلطة 🌈'));
check('color themes css + saved + spoken', css.includes('body.color-theme-gold')
  && css.includes('body.color-theme-silver') && css.includes('body.color-theme-rainbow')
  && app.includes('settings.colorTheme') && app.includes('لون التطبيق: '));
check('unread mark ui+spoken read status', app.includes('تعليم كمقروءة')
  && app.includes('تعليم كغير مقروءة') && app.includes('openConvMenu')
  && app.includes('هاد الرسالة مقروءة') && app.includes('غير مقروءة بعد')
  && css.includes('unread-marked'));
check('top mic voice commands', html.includes('id="voiceCmdBtn" class="top-mic"')
  && css.includes('#voiceCmdBtn.top-mic') && app.includes('محادثة مع')
  && app.includes("setColorTheme('gold')") && app.includes('ما كيدعمش الأوامر الصوتية'));
check('bubble colors mine vs friend + group sender', html.includes('id="setMyBubble"')
  && html.includes('id="setFriendBubble"') && html.includes('data-my-bubble="gold"')
  && html.includes('data-friend-bubble="silver"') && css.includes('--mine-bg')
  && css.includes('--friend-bg') && css.includes('sender-colored')
  && app.includes('SENDER_COLORS') && app.includes('لون رسائلي'));
check('changelog v30', app.includes("APP_VERSION = 'wafaa-v34'")
  && app.includes('اضغطي مطولاً') && app.includes('بملء الشاشة') && app.includes('ثيمات ألوان'));
check('personalization ui', html.includes('التخصيص') && html.includes('id="setFontFamily"')
  && html.includes('id="setFontColor"') && html.includes('id="setAppBg"')
  && html.includes('id="setFontSize"')
  && ['cairo','tajawal','almarai','amiri','naskh','tahoma'].every((k) => html.includes(`data-font-family="${k}"`))
  && ['gold','silver','rainbow','beige','night'].every((k) => html.includes(`data-app-bg="${k}"`)));
check('personalization css+js+spoken', css.includes('body.fontfam-cairo')
  && css.includes('body.fontfam-amiri') && css.includes('body.fontcolor-gold')
  && css.includes('body.appbg-rainbow') && app.includes('setPersonal')
  && ['silver','red','rainbow','white','black'].every((k) => html.includes(`data-font-color="${k}"`))
  && css.includes('body.fontcolor-rainbow') && css.includes('background-clip:text')
  && app.includes('حماية القراءة')
  && app.includes('نوع الخط') && app.includes('خلفية التطبيق'));

const A = (await api('/api/profile', { body: { name: 'وفاء', password: 'test1234' } })).data;
const B = (await api('/api/profile', { body: { name: 'مريم', password: 'test1234' } })).data;
const C = (await api('/api/profile', { body: { name: 'خديجة', password: 'test1234' } })).data;
async function befriend(x, y) {
  await api('/api/friends/request', { token: x.token, body: { code: y.user.code } });
  const st = (await api('/api/state', { token: y.token })).data;
  await api(`/api/friends/${st.incoming[0].friendshipId}/accept`, { token: y.token, body: {} });
}
await befriend(A, B); await befriend(A, C); await befriend(B, C);
const hist = async (x, y) => (await api('/api/messages/' + y.user.id, { token: x.token })).data.messages;

// تعديل رسالتي + معدّلة كتبان عند الصديقة
const m1 = (await api('/api/messages', { token: A.token, body: { toId: B.user.id, text: 'سلام' } })).data.message;
let r = await api(`/api/messages/${m1.id}/edit`, { token: B.token, body: { text: 'بدلتها' } });
check('edit others forbidden', r.status === 403);
r = await api(`/api/messages/${m1.id}/edit`, { token: A.token, body: { text: 'سلام مريم 🌸' } });
check('edit own ok', r.status === 200 && !!r.data.editedAt);
let h = await hist(B, A);
check('edited text+flag at friend', h.find((m) => m.id === m1.id).text === 'سلام مريم 🌸'
  && !!h.find((m) => m.id === m1.id).editedAt);

// حذف لديّ: كيختفي عندي وكيبقى عندها
const m2 = (await api('/api/messages', { token: B.token, body: { toId: A.user.id, text: 'سر صغير' } })).data.message;
r = await api(`/api/messages/${m2.id}/delete-me`, { token: A.token, body: {} });
check('delete-me ok', r.status === 200);
h = await hist(A, B);
check('hidden for me', !h.some((m) => m.id === m2.id));
h = await hist(B, A);
check('still there for sender', h.some((m) => m.id === m2.id));

// تثبيت/حيد التثبيت عندي بوحدي
r = await api(`/api/messages/${m1.id}/pin`, { token: A.token, body: {} });
check('pin on', r.data.pinned === true);
h = await hist(A, B);
check('pinned flag mine', h.find((m) => m.id === m1.id).pinned === true);
h = await hist(B, A);
check('not pinned for friend', h.find((m) => m.id === m1.id).pinned === false);
r = await api(`/api/messages/${m1.id}/pin`, { token: A.token, body: {} });
check('pin off', r.data.pinned === false);

// تحويل نص لصديقة أخرى، والغريب ما يقدرش
r = await api(`/api/messages/${m1.id}/forward`, { token: C.token, body: { toId: B.user.id } });
check('forward by outsider 404', r.status === 404);
r = await api(`/api/messages/${m1.id}/forward`, { token: A.token, body: { toId: C.user.id } });
check('forward text ok', r.status === 201 && r.data.message.text === 'سلام مريم 🌸');

// مقطع صوتي: تغيير الصوت عند المالكة، وتحويل الصوت
const wav = Buffer.alloc(2000, 7).toString('base64');
const v1 = (await api('/api/voice', { token: A.token,
  body: { toId: B.user.id, audioBase64: wav, mime: 'audio/wav', duration: 2 } })).data.message;
r = await api(`/api/messages/${v1.id}/voice-change`, { token: B.token,
  body: { audioBase64: wav, mime: 'audio/wav', duration: 2 } });
check('voice-change others forbidden', r.status === 403);
const wav2 = Buffer.alloc(3000, 9).toString('base64');
r = await api(`/api/messages/${v1.id}/voice-change`, { token: A.token,
  body: { audioBase64: wav2, mime: 'audio/wav', duration: 2 } });
check('voice-change own ok', r.status === 200 && !!r.data.editedAt);
const audioRes = await fetch(`${BASE}/api/audio/${v1.id}?token=${B.token}`);
check('new audio served to friend', audioRes.status === 200
  && (await audioRes.arrayBuffer()).byteLength === 3000);
r = await api(`/api/messages/${v1.id}/forward`, { token: B.token, body: { toId: C.user.id } });
check('forward voice ok', r.status === 201 && r.data.message.type === 'voice');
r = await api(`/api/messages/${m1.id}/voice-change`, { token: A.token,
  body: { audioBase64: wav, mime: 'audio/wav' } });
check('voice-change on text rejected', r.status === 400);

// حذف لدى الجميع مازال خدام
const m3 = (await api('/api/messages', { token: A.token, body: { toId: B.user.id, text: 'غلطة' } })).data.message;
r = await api(`/api/messages/${m3.id}`, { token: A.token, method: 'DELETE' });
check('delete-everyone ok', r.status === 200);
h = await hist(B, A);
check('deleted placeholder at friend', h.find((m) => m.id === m3.id).type === 'deleted');

// مجموعة: حذف لديّ + تعديل + تثبيت
const grp = (await api('/api/groups', { token: A.token,
  body: { name: 'العائلة', memberIds: [B.user.id, C.user.id] } })).data.group;
const gm = (await api(`/api/groups/${grp.id}/messages`, { token: A.token, body: { text: 'سلام كاملين' } })).data.message;
await api(`/api/groups/messages/${gm.id}/edit`, { token: A.token, body: { text: 'سلام العائلة' } });
await api(`/api/groups/messages/${gm.id}/pin`, { token: B.token, body: {} });
await api(`/api/groups/messages/${gm.id}/delete-me`, { token: C.token, body: {} });
let gh = (await api(`/api/groups/${grp.id}/messages`, { token: B.token })).data.messages;
check('group edited+pinned', gh.find((m) => m.id === gm.id).text === 'سلام العائلة'
  && gh.find((m) => m.id === gm.id).pinned === true);
gh = (await api(`/api/groups/${grp.id}/messages`, { token: C.token })).data.messages;
check('group hidden for C only', !gh.some((m) => m.id === gm.id));
r = await api(`/api/groups/messages/${gm.id}/delete-me`, { token: A.token, body: {} });
check('group delete-me own ok', r.status === 200);

// المساعدون: تعديل/حذف لديّ/تثبيت، وما يقدرش مستخدم آخر
const am = (await api('/api/assistants/teacher/messages', { token: A.token, body: { text: 'شرحي ليا' } })).data.message;
r = await api(`/api/assistants/messages/${am.id}/edit`, { token: B.token, body: { text: 'x' } });
check('assistant edit by other 404', r.status === 404);
r = await api(`/api/assistants/messages/${am.id}/edit`, { token: A.token, body: { text: 'شرحي ليا الكسور' } });
check('assistant edit own ok', r.status === 200);
await api(`/api/assistants/messages/${am.id}/delete-me`, { token: A.token, body: {} });
const ah = (await api('/api/assistants/teacher/messages', { token: A.token })).data.messages;
check('assistant hidden for me', !ah.some((m) => m.id === am.id));

// الخاصة: بالكود فقط، تعديل/حذف لديّ/تثبيت
r = await api('/api/private/messages', { token: B.token });
check('private anon-code 401', r.status === 401);
const unlock = await api('/api/private/unlock', { token: A.token, body: { code: CODE } });
check('private unlock', unlock.status === 200);
const pt = unlock.data.privateToken;
const pm = (await api('/api/private/messages', { token: A.token, privateToken: pt, body: { text: 'سلام ميوز' } })).data.message;
r = await api(`/api/private/messages/${pm.id}/edit`, { token: A.token, privateToken: pt, body: { text: 'سلام ميوز 💗' } });
check('private edit ok', r.status === 200);
r = await api(`/api/private/messages/${pm.id}/pin`, { token: A.token, privateToken: pt, body: {} });
check('private pin ok', r.data.pinned === true);
r = await api(`/api/private/messages/${pm.id}/delete-me`, { token: A.token, body: {} });
check('private action without code 401', r.status === 401);
await api(`/api/private/messages/${pm.id}/delete-me`, { token: A.token, privateToken: pt, body: {} });
const ph = (await api('/api/private/messages', { token: A.token, privateToken: pt })).data.messages;
check('private hidden for me', !ph.some((m) => m.id === pm.id));

// ثيم محفوظ عند المستخدم
await api('/api/me', { token: A.token, body: { settings: { colorTheme: 'gold',
  fontFamily: 'amiri', fontColor: 'darkred', appBg: 'rainbow', fontSize: 'big',
  myBubble: 'green', friendBubble: 'blue' } } });
const st = (await api('/api/state', { token: A.token })).data;
check('color theme saved per user', st.settings.colorTheme === 'gold');
check('personalization saved per user', st.settings.fontFamily === 'amiri'
  && st.settings.fontColor === 'darkred' && st.settings.appBg === 'rainbow'
  && st.settings.fontSize === 'big' && st.settings.myBubble === 'green'
  && st.settings.friendBubble === 'blue');

// تعليم مقروءة/غير مقروءة + البادجة
{
  const before = (await api('/api/badges', { token: A.token })).data.badges.whatsapp;
  let r = await api('/api/conversations/unread', { token: A.token,
    body: { kind: 'chat', targetId: B.user.id } });
  check('mark chat unread + badge+1', r.status === 200
    && r.data.badges.whatsapp === before + 1);
  const stA = (await api('/api/state', { token: A.token })).data;
  check('state unreadMarked', stA.friends.find((f) => f.user.id === B.user.id).unreadMarked === true);
  const list = (await api('/api/conversations/unread', { token: A.token })).data.unread;
  check('unread list', list.some((x) => x.kind === 'chat' && x.targetId === B.user.id));
  r = await api('/api/conversations/read', { token: A.token,
    body: { kind: 'chat', targetId: B.user.id } });
  check('mark chat read + badge back', r.status === 200 && r.data.badges.whatsapp === before);
  // رسالة جديدة غير مقروءة: التعليم ما كيضاعفش البادجة، والمقروءة كتمسحها
  await api('/api/messages', { token: B.token, body: { toId: A.user.id, text: 'جديدة' } });
  const withNew = (await api('/api/badges', { token: A.token })).data.badges.whatsapp;
  r = await api('/api/conversations/unread', { token: A.token,
    body: { kind: 'chat', targetId: B.user.id } });
  check('mark unread no double badge', r.data.badges.whatsapp === withNew);
  r = await api('/api/conversations/read', { token: A.token,
    body: { kind: 'chat', targetId: B.user.id } });
  check('mark read clears actual unread', r.data.badges.whatsapp === withNew - 1);
  // مجموعة ومساعد وغريب
  r = await api('/api/conversations/unread', { token: A.token,
    body: { kind: 'group', targetId: grp.id } });
  check('mark group unread', r.status === 200);
  const gl = (await api('/api/groups', { token: A.token })).data.groups;
  check('group unreadMarked', gl.find((g) => g.id === grp.id).unreadMarked === true);
  await api('/api/conversations/read', { token: A.token, body: { kind: 'group', targetId: grp.id } });
  r = await api('/api/conversations/unread', { token: A.token,
    body: { kind: 'assistant', targetId: 'teacher' } });
  check('mark assistant unread badge', r.status === 200 && r.data.badges.assistants >= 1);
  await api('/api/conversations/read', { token: A.token, body: { kind: 'assistant', targetId: 'teacher' } });
  r = await api('/api/conversations/unread', { token: C.token,
    body: { kind: 'group', targetId: 'nope' } });
  check('mark unknown conversation 404', r.status === 404);
  r = await api('/api/conversations/unread', { body: { kind: 'chat', targetId: B.user.id } });
  check('mark anon 401', r.status === 401);
}

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
