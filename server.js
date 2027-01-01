// تطبيق التواصل ديال وفاء — خادم واحد مشترك (Node + SQLite + WebSocket)
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');

const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
fs.mkdirSync(path.join(DATA_DIR, 'audio'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'photos'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'videos'), { recursive: true });
const normName = (n) => String(n || '').normalize('NFC')
  .replace(/[\u0640\u064B-\u0652\u0670]/g, '')
  .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي')
  .trim().replace(/\s+/g, ' ').toLowerCase();
const db = new DatabaseSync(path.join(DATA_DIR, 'app.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL,
  token_hash TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS friendships(
  id TEXT PRIMARY KEY, requester_id TEXT NOT NULL, addressee_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL,
  UNIQUE(requester_id, addressee_id));
CREATE TABLE IF NOT EXISTS blocks(
  blocker_id TEXT NOT NULL, blocked_id TEXT NOT NULL,
  PRIMARY KEY(blocker_id, blocked_id));
CREATE TABLE IF NOT EXISTS messages(
  id TEXT PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL,
  type TEXT NOT NULL, text TEXT, audio_file TEXT, mime TEXT, duration REAL,
  created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(from_id,to_id,created_at);
CREATE TABLE IF NOT EXISTS private_messages(
  id TEXT PRIMARY KEY, sender TEXT NOT NULL CHECK(sender IN ('wafaa','muse')),
  text TEXT NOT NULL, answered INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS private_sessions(
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS assistant_messages(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, assistant_id TEXT NOT NULL,
  sender TEXT NOT NULL CHECK(sender IN ('user','assistant')),
  type TEXT NOT NULL DEFAULT 'text', text TEXT NOT NULL DEFAULT '',
  audio_file TEXT, mime TEXT, duration REAL,
  answered INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_asst_thread ON assistant_messages(user_id,assistant_id,created_at);
CREATE INDEX IF NOT EXISTS idx_asst_pending ON assistant_messages(answered,created_at);
CREATE TABLE IF NOT EXISTS statuses(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL,
  text TEXT NOT NULL DEFAULT '', audio_file TEXT, photo_file TEXT,
  mime TEXT, duration REAL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_status_user ON statuses(user_id,created_at);
CREATE TABLE IF NOT EXISTS favorites(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, source_key TEXT NOT NULL,
  kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT '', audio_url TEXT,
  from_name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
  UNIQUE(user_id, source_key));
CREATE TABLE IF NOT EXISTS groups(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_id TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS group_members(
  group_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(group_id, user_id));
CREATE TABLE IF NOT EXISTS group_messages(
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL, from_id TEXT NOT NULL,
  type TEXT NOT NULL, text TEXT, audio_file TEXT, photo_file TEXT, mime TEXT,
  duration REAL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_gmsg ON group_messages(group_id,created_at);
CREATE TABLE IF NOT EXISTS scheduled_messages(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, target_type TEXT NOT NULL,
  target_id TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'text', text TEXT NOT NULL,
  send_at INTEGER NOT NULL, sent INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS videos(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '',
  file TEXT NOT NULL, mime TEXT, duration REAL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS video_likes(
  video_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(video_id, user_id));
CREATE TABLE IF NOT EXISTS video_comments(
  id TEXT PRIMARY KEY, video_id TEXT NOT NULL, user_id TEXT NOT NULL,
  text TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_videos_user ON videos(user_id,created_at);
CREATE TABLE IF NOT EXISTS posts(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,text TEXT DEFAULT '',photo_file TEXT,shared_from TEXT,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS post_reactions(post_id TEXT NOT NULL,user_id TEXT NOT NULL,reaction TEXT NOT NULL,PRIMARY KEY(post_id,user_id));
CREATE TABLE IF NOT EXISTS post_comments(id TEXT PRIMARY KEY,post_id TEXT NOT NULL,user_id TEXT NOT NULL,text TEXT NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,type TEXT NOT NULL,text TEXT NOT NULL,ref_id TEXT,is_read INTEGER DEFAULT 0,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS saved_videos(user_id TEXT NOT NULL,video_id TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,video_id));
CREATE TABLE IF NOT EXISTS saved_posts(user_id TEXT NOT NULL,post_id TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(user_id,post_id));
CREATE TABLE IF NOT EXISTS message_reactions(message_id TEXT NOT NULL,user_id TEXT NOT NULL,reaction TEXT NOT NULL,PRIMARY KEY(message_id,user_id));
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,owner_id TEXT NOT NULL,title TEXT NOT NULL,at INTEGER NOT NULL,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS event_invites(event_id TEXT NOT NULL,user_id TEXT NOT NULL,rsvp TEXT DEFAULT '',PRIMARY KEY(event_id,user_id));
CREATE TABLE IF NOT EXISTS close_friends(user_id TEXT NOT NULL,friend_id TEXT NOT NULL,PRIMARY KEY(user_id,friend_id));
CREATE TABLE IF NOT EXISTS highlights(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,type TEXT NOT NULL,text TEXT DEFAULT '',audio_file TEXT,photo_file TEXT,created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS follows(user_id TEXT NOT NULL,follow_id TEXT NOT NULL,PRIMARY KEY(user_id,follow_id));
CREATE TABLE IF NOT EXISTS chat_settings(pair_key TEXT PRIMARY KEY,disappear_ms INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS poll_votes(post_id TEXT NOT NULL,user_id TEXT NOT NULL,option_idx INTEGER NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(post_id,user_id));
`);
// ترحيل آمن لقاعدة موجودة: أعمدة الصوت والرنين في المحادثة الخاصة
{
  const cols = db.prepare('PRAGMA table_info(private_messages)').all().map((c) => c.name);
  if (!cols.includes('type')) db.exec("ALTER TABLE private_messages ADD COLUMN type TEXT NOT NULL DEFAULT 'text'");
  if (!cols.includes('audio_file')) db.exec('ALTER TABLE private_messages ADD COLUMN audio_file TEXT');
  if (!cols.includes('mime')) db.exec('ALTER TABLE private_messages ADD COLUMN mime TEXT');
  if (!cols.includes('duration')) db.exec('ALTER TABLE private_messages ADD COLUMN duration REAL');
  const ucols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!ucols.includes('avatar')) db.exec('ALTER TABLE users ADD COLUMN avatar TEXT');
  for (const t of ['messages', 'private_messages', 'assistant_messages']) {
    const tc = db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
    if (!tc.includes('photo_file')) db.exec(`ALTER TABLE ${t} ADD COLUMN photo_file TEXT`);
  }
  const addCol=(t,c,ty)=>{const cc=db.prepare(`PRAGMA table_info(${t})`).all().map(x=>x.name); if(!cc.includes(c)){db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${ty}`); return true;} return false;};
  addCol('messages','reply_to','TEXT'); addCol('messages','expires_at','INTEGER');
  addCol('messages','view_once','INTEGER DEFAULT 0'); addCol('messages','viewed_at','INTEGER');
  addCol('statuses','audience','TEXT'); addCol('videos','filter','TEXT');
  addCol('users','last_seen','INTEGER'); addCol('video_likes','reaction','TEXT');
  addCol('videos','page','TEXT'); addCol('posts','page','TEXT');
  addCol('videos','visibility','TEXT'); addCol('posts','visibility','TEXT'); addCol('posts','poll','TEXT');
  addCol('videos','embed_provider','TEXT'); addCol('videos','embed_id','TEXT'); addCol('videos','source_url','TEXT');
  // علامات واتساب ✓✓: الوصول والقراءة (v28)
  const receiptsNew = addCol('messages','delivered_at','INTEGER');
  addCol('messages','read_at','INTEGER');
  addCol('private_messages','delivered_at','INTEGER'); addCol('private_messages','read_at','INTEGER');
  addCol('assistant_messages','delivered_at','INTEGER'); addCol('assistant_messages','read_at','INTEGER');
  addCol('users','badge_seen','TEXT');
  if (receiptsNew) {
    // الرسائل القديمة قبل v28: وصلات وتقرأت، باش ما يبانش كلشي جديد دقة وحدة
    db.exec('UPDATE messages SET delivered_at=created_at, read_at=created_at');
    db.exec('UPDATE private_messages SET delivered_at=created_at, read_at=created_at');
    db.exec('UPDATE assistant_messages SET delivered_at=created_at, read_at=created_at');
  }
  const groupReceiptsNew = !db.prepare(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='group_message_receipts'").get();
  db.exec(`CREATE TABLE IF NOT EXISTS group_message_receipts(
    message_id TEXT NOT NULL, user_id TEXT NOT NULL,
    delivered_at INTEGER, read_at INTEGER,
    PRIMARY KEY(message_id, user_id))`);
  // اختيارات الرسالة بالضغط المطول v29: حذف لديّ، تثبيت، تعديل
  for (const t of ['messages','group_messages','private_messages','assistant_messages'])
    addCol(t,'edited_at','INTEGER');
  db.exec(`CREATE TABLE IF NOT EXISTS message_hidden(
    user_id TEXT NOT NULL, kind TEXT NOT NULL, message_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, PRIMARY KEY(user_id,kind,message_id));
  CREATE TABLE IF NOT EXISTS conversation_unread(
    user_id TEXT NOT NULL, kind TEXT NOT NULL, target_id TEXT NOT NULL,
    marked_at INTEGER NOT NULL, PRIMARY KEY(user_id,kind,target_id));
  CREATE TABLE IF NOT EXISTS pinned_messages(
    user_id TEXT NOT NULL, kind TEXT NOT NULL, message_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, PRIMARY KEY(user_id,kind,message_id))`);
  // كلمة السر v34: الاسم بوحدو ما يكفيش للدخول لحساب واحد آخر
  addCol('users','password_hash','TEXT'); addCol('users','name_norm','TEXT');
  db.exec(`CREATE TABLE IF NOT EXISTS user_sessions(
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_users_name_norm ON users(name_norm)`);
  for (const u of db.prepare('SELECT id,name FROM users').all())
    db.prepare('UPDATE users SET name_norm=? WHERE id=?')
      .run(normName(u.name), u.id);
  if (groupReceiptsNew) db.exec(`INSERT OR IGNORE INTO group_message_receipts
    (message_id,user_id,delivered_at,read_at)
    SELECT gm.id, gmb.user_id, gm.created_at, gm.created_at
    FROM group_messages gm JOIN group_members gmb ON gmb.group_id=gm.group_id
    WHERE gmb.user_id!=gm.from_id`);
}

const id = () => crypto.randomUUID();
const now = () => Date.now();
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const hashPassword = (pw) => {
  const salt = crypto.randomBytes(16).toString('hex');
  return 'scrypt$' + salt + '$' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
};
const verifyPassword = (pw, stored) => {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const calc = crypto.scryptSync(String(pw), parts[1], 64);
  const want = Buffer.from(parts[2], 'hex');
  return calc.length === want.length && crypto.timingSafeEqual(calc, want);
};
const issueSession = (userId) => {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare('INSERT INTO user_sessions VALUES (?,?,?,?)').run(hash(token), userId, now(), now());
  return token;
};
const loginAttempts = new Map(); // ip|name -> [fail timestamps]
const loginRateLimited = (key) => {
  const arr = (loginAttempts.get(key) || []).filter((x) => now() - x < 15 * 60e3);
  loginAttempts.set(key, arr); return arr.length >= 8;
};
const recordLoginFail = (key) => {
  const arr = (loginAttempts.get(key) || []).filter((x) => now() - x < 15 * 60e3);
  arr.push(now()); loginAttempts.set(key, arr);
};
// محادثة خاصة: غير تجزئات SHA-256 هنا، الكود والتوكن الأصليين ما كاينينش في الكود
const PRIVATE_CODE_HASH = process.env.PRIVATE_CODE_HASH ||
  '0387cc0a2d7190a58b7c2aded56aa14dc0b88c344f5b422aca97462d874a0be9';
const PRIVATE_ADMIN_HASH = process.env.PRIVATE_ADMIN_HASH ||
  'b3b60c3a1ab2bca6578b1f5fb7a8716238d05f3583edec624a83c83468168df8';
const safeEqHex = (a, b) => {
  const ba = Buffer.from(String(a), 'hex'), bb = Buffer.from(String(b), 'hex');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
};
const normPrivateCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const isPinnedMsg = (userId, kind, mid) => !!userId && !!db.prepare(
  'SELECT 1 FROM pinned_messages WHERE user_id=? AND kind=? AND message_id=?').get(userId, kind, mid);
const privateMsgOut = (m, viewerId) => ({ id: m.id, sender: m.sender, type: m.type || 'text',
  editedAt: m.edited_at || null, pinned: isPinnedMsg(viewerId, 'private', m.id),
  text: m.text, duration: m.duration ?? null, createdAt: m.created_at,
  deliveredAt: m.delivered_at || m.created_at, readAt: m.read_at || null,
  status: (m.read_at || (m.sender === 'wafaa' && m.answered)) ? 'read' : 'delivered',
  audioUrl: (m.type === 'voice' && m.audio_file) ? `/api/private/audio/${m.id}` : null,
  photoUrl: (m.type === 'photo' && m.photo_file) ? `/api/private/photo/${m.id}` : null });
function insertPrivate(m) {
  db.prepare(`INSERT INTO private_messages
    (id,sender,text,answered,created_at,type,audio_file,mime,duration,photo_file,delivered_at,read_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(m.id, m.sender, m.text || '', m.answered, m.created_at, m.type || 'text',
      m.audio_file || null, m.mime || null, m.duration ?? null, m.photo_file || null,
      m.delivered_at || m.created_at, m.read_at || null);
}
function markPrivateAnswered(answerIds) {
  if (Array.isArray(answerIds)) {
    const upd = db.prepare("UPDATE private_messages SET answered=1, read_at=COALESCE(read_at,?) WHERE id=? AND sender='wafaa'");
    for (const aid of answerIds) upd.run(now(), String(aid));
  } else {
    db.prepare("UPDATE private_messages SET answered=1, read_at=COALESCE(read_at,?) WHERE sender='wafaa' AND answered=0").run(now());
  }
}
// حفظ مقطع صوتي: حد الحجم 4MB والمدة دقيقتين (wav مقبول: تغيير الصوت كيحوّل ليه)
function saveAudioFile(prefix, audioBase64, mime, duration) {
  const buf = Buffer.from(String(audioBase64 || ''), 'base64');
  const dur = Number(duration) || null;
  if (!buf.length || buf.length > 4 * 1024 * 1024) return { error: 'المقطع الصوتي خاوي ولا كبير بزاف' };
  if (dur && dur > 125) return { error: 'المقطع طويل بزاف، أقصى حد دقيقتين' };
  if (mime && !String(mime).startsWith('audio/')) return { error: 'هادا ماشي مقطع صوتي' };
  const mid = id();
  const ext = (mime || '').includes('wav') ? 'wav'
    : (mime || '').includes('mp4') || (mime || '').includes('m4a') ? 'm4a'
    : (mime || '').includes('mpeg') || (mime || '').includes('mp3') ? 'mp3'
    : (mime || '').includes('ogg') ? 'ogg' : 'webm';
  const file = `${prefix}-${mid}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, 'audio', file), buf);
  return { id: mid, audio_file: file, mime: mime || 'audio/webm', duration: dur };
}
const savePrivateAudio = (a, m, d) => saveAudioFile('private', a, m, d);

// ---------- المساعدون 🤖 (Muse بوحدها بالكود السري، ما كايناش هنا) ----------
const ASSISTANTS = {
  teacher: { name: 'المعلمة', icon: '👩‍🏫', desc: 'كتشرح ليك الدروس ببساطة',
    welcome: 'سلام 🌸 أنا المعلمة، كنشرح ليك الدروس ببساطة وبشوية بشوية. شنو بغيتي تتعلمي اليوم؟' },
  story: { name: 'الحكواتية', icon: '📖', desc: 'كتعاود ليك قصص وحكايات',
    welcome: 'أهلاً بيك 📖 أنا الحكواتية، كنعاود القصص والحكايات. بغيتي قصة قبل النوم ولا حكاية فيها عبرة؟' },
  translator: { name: 'المترجمة', icon: '🌍', desc: 'ترجمة عربي، فرنسي، إنجليزي',
    welcome: 'سلام 🌍 أنا المترجمة، كنترجم بين العربية والفرنسية والإنجليزية. صيفطي ليا الكلمة ولا الجملة اللي بغيتي نترجمها ليك.' },
  health: { name: 'مساعدة الصحة', icon: '🩺', desc: 'معلومات صحية عامة فقط',
    welcome: 'سلام 🩺 أنا مساعدة الصحة، كنعطي معلومات صحية عامة ونصائح بسيطة. أنا ماشي طبيبة، وإلا عندك أعراض ولا ألم خاصك تشوفي الطبيب.' },
  news: { name: 'مساعدة الأخبار', icon: '📰', desc: 'أخبار المغرب من مصادر موثوقة',
    welcome: 'سلام 📰 أنا مساعدة الأخبار، كنعطيك آخر أخبار المغرب من مصادر موثوقة وكنسمي ليك المصدر، بلا إشاعات. شنو بغيتي تعرفي؟' },
  quran: { name: 'مساعدة القرآن والأذكار', icon: '📿', desc: 'قرآن وأذكار من مصادر موثوقة',
    welcome: 'سلام 📿 أنا مساعدة القرآن والأذكار، كنعاونك في الحفظ والأذكار والتفسير البسيط من مصادر موثوقة. شنو بغيتي اليوم؟' },
  writer: { name: 'كاتبة المنشورات', icon: '✍️', desc: 'كتكتب ليك منشورات وعناوين فيديو',
    welcome: 'سلام ✍️ أنا كاتبة المنشورات، كنعاونك تكتبي منشورات وعناوين فيديوهات زوينة. قولي ليا الموضوع ونكتب ليك.' },
  chef: { name: 'الشيف', icon: '👩‍🍳', desc: 'وصفات وأفكار للطبخ',
    welcome: 'سلام 👩‍🍳 أنا الشيف، كنعاونك بالوصفات وأفكار الطبخ. شنو عندك في الكوزينة وبغيتي تطيبي بيه؟' },
};
const assistantMsgOut = (m, forAdmin = false) => ({ id: m.id, assistantId: m.assistant_id,
  ...(forAdmin ? { userId: m.user_id, userName: (getUser(m.user_id) || {}).name || '' } : {}),
  sender: m.sender, type: m.type || 'text', text: m.text, duration: m.duration ?? null,
  editedAt: m.edited_at || null, pinned: isPinnedMsg(m.user_id, 'assistant', m.id),
  createdAt: m.created_at,
  deliveredAt: m.delivered_at || m.created_at, readAt: m.read_at || null,
  status: (m.read_at || (m.sender === 'user' && m.answered)) ? 'read' : 'delivered',
  audioUrl: (m.type === 'voice' && m.audio_file)
    ? (forAdmin ? `/api/admin/assistants/audio/${m.id}` : `/api/assistants/audio/${m.id}`) : null,
  photoUrl: (m.type === 'photo' && m.photo_file) ? `/api/assistants/photo/${m.id}` : null });
function insertAssistantMsg(m) {
  db.prepare(`INSERT INTO assistant_messages
    (id,user_id,assistant_id,sender,type,text,audio_file,mime,duration,answered,created_at,photo_file,delivered_at,read_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(m.id, m.user_id, m.assistant_id, m.sender, m.type || 'text', m.text || '',
      m.audio_file || null, m.mime || null, m.duration ?? null, m.answered, m.created_at, m.photo_file || null,
      m.delivered_at || m.created_at, m.read_at || null);
}
function seedAssistantWelcome(userId, assistantId) {
  const count = db.prepare(
    'SELECT COUNT(*) AS n FROM assistant_messages WHERE user_id=? AND assistant_id=?')
    .get(userId, assistantId).n;
  if (count === 0) insertAssistantMsg({ id: id(), user_id: userId, assistant_id: assistantId,
    sender: 'assistant', type: 'text', text: ASSISTANTS[assistantId].welcome, answered: 1, created_at: now() });
}
function markAssistantAnswered(answerIds, userId, assistantId) {
  if (Array.isArray(answerIds)) {
    const upd = db.prepare(
      "UPDATE assistant_messages SET answered=1, read_at=COALESCE(read_at,?) WHERE id=? AND sender='user' AND user_id=? AND assistant_id=?");
    for (const aid of answerIds) upd.run(now(), String(aid), userId, assistantId);
  } else {
    db.prepare(`UPDATE assistant_messages SET answered=1, read_at=COALESCE(read_at,?)
      WHERE sender='user' AND answered=0 AND user_id=? AND assistant_id=?`).run(now(), userId, assistantId);
  }
}
const pendingAssistantCount = (userId) => db.prepare(
  "SELECT COUNT(*) AS n FROM assistant_messages WHERE user_id=? AND sender='user' AND answered=0")
  .get(userId).n;
function serveAssistantAudio(res, mid, ownerId) {
  const m = db.prepare('SELECT * FROM assistant_messages WHERE id=?').get(mid);
  if (!m || m.type !== 'voice' || !m.audio_file) return json(res, 404, { error: 'ما كاينش' });
  if (ownerId && m.user_id !== ownerId) return json(res, 404, { error: 'ما كاينش' });
  const file = path.join(DATA_DIR, 'audio', path.basename(m.audio_file));
  if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
  res.writeHead(200, { 'Content-Type': m.mime || 'audio/webm', 'Cache-Control': 'private, no-store' });
  return res.end(fs.readFileSync(file));
}
function servePrivateAudio(res, mid) {
  const m = db.prepare('SELECT * FROM private_messages WHERE id=?').get(mid);
  if (!m || m.type !== 'voice' || !m.audio_file) return json(res, 404, { error: 'ما كاينش' });
  const file = path.join(DATA_DIR, 'audio', path.basename(m.audio_file));
  if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
  res.writeHead(200, { 'Content-Type': m.mime || 'audio/webm', 'Cache-Control': 'private, no-store' });
  return res.end(fs.readFileSync(file));
}
function privateSession(req, me) {
  const t = req.headers['x-private-token']
    || new URL(req.url, 'http://localhost').searchParams.get('ptoken') || '';
  if (!t || !me) return null;
  const row = db.prepare('SELECT * FROM private_sessions WHERE token_hash=?').get(hash(String(t)));
  if (!row || row.user_id !== me.id) return null;
  db.prepare('UPDATE private_sessions SET last_seen=? WHERE token_hash=?').run(now(), row.token_hash);
  return row;
}
const unlockAttempts = new Map(); // ip+userId -> [timestamps]
function unlockRateLimited(key) {
  const t = now(), arr = (unlockAttempts.get(key) || []).filter((x) => t - x < 15 * 60e3);
  unlockAttempts.set(key, arr);
  return arr.length >= 8;
}
function recordUnlockAttempt(key) {
  const arr = unlockAttempts.get(key) || []; arr.push(now()); unlockAttempts.set(key, arr);
}
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function makeCode() {
  let c = '';
  for (let i = 0; i < 10; i++) c += CODE_CHARS[crypto.randomInt(CODE_CHARS.length)];
  return c;
}
const pub = (u) => u && ({ id: u.id, name: u.name, code: u.code, avatar: u.avatar || null, online: typeof isOnline==='function' ? isOnline(u.id) : false, lastSeen: u.last_seen || null });
const getUser = (uid) => db.prepare('SELECT * FROM users WHERE id=?').get(uid);
const isBlocked = (a, b) =>
  !!db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(a, b, b, a);
function areFriends(a, b) {
  return !!db.prepare(`SELECT 1 FROM friendships WHERE status='accepted'
    AND ((requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?))`).get(a, b, b, a);
}

// ---------- الصور في المحادثات ----------
function savePhotoFile(prefix, photoBase64, mime) {
  const buf = Buffer.from(String(photoBase64 || ''), 'base64');
  if (!buf.length || buf.length > 3 * 1024 * 1024) return { error: 'الصورة خاوية ولا كبيرة بزاف' };
  if (!String(mime || '').startsWith('image/')) return { error: 'هادي ماشي صورة' };
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  const pid = id();
  const file = `${prefix}-${pid}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, 'photos', file), buf);
  return { id: pid, photo_file: file, mime };
}
function servePhotoFile(res, fname, mime) {
  if (!fname) return json(res, 404, { error: 'ما كاينش' });
  const file = path.join(DATA_DIR, 'photos', path.basename(fname));
  if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
  res.writeHead(200, { 'Content-Type': mime || 'image/jpeg', 'Cache-Control': 'private, no-store' });
  return res.end(fs.readFileSync(file));
}
const groupMembers = (gid) => db.prepare('SELECT user_id FROM group_members WHERE group_id=?')
  .all(gid).map((r) => r.user_id);
const isGroupMember = (gid, uid) =>
  !!db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(gid, uid);
const groupOut = (g) => ({ id: g.id, name: g.name, ownerId: g.owner_id,
  members: groupMembers(g.id).map((uid) => pub(getUser(uid))).filter(Boolean) });
function groupReceipts(m) {
  const others = groupMembers(m.group_id).filter((uid) => uid !== m.from_id);
  const rows = db.prepare('SELECT * FROM group_message_receipts WHERE message_id=?').all(m.id);
  const deliveredCount = others.filter((uid) =>
    rows.some((r) => r.user_id === uid && (r.delivered_at || r.read_at))).length;
  const readCount = others.filter((uid) =>
    rows.some((r) => r.user_id === uid && r.read_at)).length;
  const status = others.length && readCount >= others.length ? 'read'
    : others.length && deliveredCount >= others.length ? 'delivered' : 'sent';
  return { status, deliveredCount, readCount, memberCount: others.length + 1 };
}
function ensureGroupReceipts(m) {
  const ins = db.prepare(`INSERT OR IGNORE INTO group_message_receipts
    (message_id,user_id,delivered_at,read_at) VALUES (?,?,?,NULL)`);
  for (const uid of groupMembers(m.group_id))
    if (uid !== m.from_id) ins.run(m.id, uid, isOnline(uid) ? now() : null);
}
const groupMsgOut = (m, viewerId) => ({ id: m.id, groupId: m.group_id, fromId: m.from_id,
  editedAt: m.edited_at || null, pinned: isPinnedMsg(viewerId, 'group', m.id),
  from: pub(getUser(m.from_id)), type: m.type, text: m.text, duration: m.duration,
  createdAt: m.created_at, ...groupReceipts(m),
  audioUrl: m.type === 'voice' ? `/api/groups/audio/${m.id}` : null,
  photoUrl: m.type === 'photo' ? `/api/groups/photo/${m.id}` : null });

// ---------- الفيديوهات 🎬 (ريلز: أصدقاء فقط) ----------
const userSettings = (u) => { try { return JSON.parse((u && u.settings) || '{}'); } catch { return {}; } };
const PAGE_KEYS = ['facebook','tiktok','instagram','youtube'];
const normPage = (p, dflt) => PAGE_KEYS.includes(p) ? p : dflt;
const normVisibility = (v) => v === 'public' ? 'public' : 'friends';
const pubSafe = (u, meId) => { const p = pub(u); if (p && !meId) delete p.code; return p; };
const onPage = (rowPage, page, dflt) => !page || (rowPage || dflt) === page;

// ---------- فيديو برابط 🔗: تضمين رسمي داخل التطبيق، قائمة مضيفين صارمة ----------
const EMBED_ID_OK = /^[A-Za-z0-9_-]{5,30}$/;
function embedUrls(provider, embedId) {
  if (!provider || !embedId) return null;
  if (provider === 'youtube' && EMBED_ID_OK.test(embedId)) return {
    sourceUrl: `https://www.youtube.com/watch?v=${embedId}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${embedId}?rel=0&playsinline=1` };
  if (provider === 'tiktok' && /^\d{5,25}$/.test(embedId)) return {
    sourceUrl: `https://www.tiktok.com/video/${embedId}`,
    embedUrl: `https://www.tiktok.com/embed/v2/${embedId}` };
  if (provider === 'instagram' && EMBED_ID_OK.test(embedId)) return {
    sourceUrl: `https://www.instagram.com/reel/${embedId}/`,
    embedUrl: `https://www.instagram.com/reel/${embedId}/embed/` };
  if (provider === 'facebook' && /^\d{5,25}$/.test(embedId)) {
    const sourceUrl = `https://www.facebook.com/watch/?v=${embedId}`;
    return { sourceUrl, embedUrl: 'https://www.facebook.com/plugins/video.php?href='
      + encodeURIComponent(sourceUrl) + '&show_text=false&width=560' };
  }
  if (provider === 'facebook' && /^fbwatch:[A-Za-z0-9_-]{5,30}$/.test(embedId)) {
    const sourceUrl = `https://fb.watch/${embedId.slice(8)}/`;
    return { sourceUrl, embedUrl: 'https://www.facebook.com/plugins/video.php?href='
      + encodeURIComponent(sourceUrl) + '&show_text=false&width=560' };
  }
  return null;
}
function parseEmbedUrl(input) {
  const raw = String(input || '').trim().slice(0, 2000);
  const found = raw.match(/https?:\/\/[^\s<>"']+/i);
  if (!found) return null;
  let u;
  try { u = new URL(found[0].replace(/[),.،؛]+$/,'')); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  if (u.username || u.password || (u.port && u.port !== '443' && u.port !== '80')) return null;
  const host = u.hostname.toLowerCase();
  const seg = u.pathname.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const done = (provider, embedId) => {
    const urls = embedUrls(provider, embedId);
    return urls ? { provider, embedId, ...urls } : null;
  };
  if (['youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'].includes(host)) {
    if (seg[0] === 'watch') return done('youtube', u.searchParams.get('v') || '');
    if (['shorts','live','embed','v'].includes(seg[0])) return done('youtube', seg[1] || '');
    return null;
  }
  if (host === 'youtu.be') return done('youtube', seg[0] || '');
  if (['tiktok.com','www.tiktok.com','m.tiktok.com'].includes(host)) {
    const vi = seg.indexOf('video');
    if (vi >= 0) return done('tiktok', seg[vi + 1] || '');
    if (seg[0] === 'embed' && seg[1] === 'v2') return done('tiktok', seg[2] || '');
    return null; // الروابط القصيرة vm/vt ما فيهاش رقم الفيديو
  }
  if (['instagram.com','www.instagram.com'].includes(host)) {
    if (['reel','reels','p','tv'].includes(seg[0])) return done('instagram', seg[1] || '');
    return null;
  }
  if (['facebook.com','www.facebook.com','m.facebook.com','web.facebook.com'].includes(host)) {
    if (seg[0] === 'watch' || seg[0] === 'video.php') return done('facebook', u.searchParams.get('v') || '');
    const vi = Math.max(seg.indexOf('videos'), seg.indexOf('reel'), seg.indexOf('reels'));
    if (vi >= 0) return done('facebook', seg[vi + 1] || '');
    return null;
  }
  if (host === 'fb.watch') return done('facebook', 'fbwatch:' + (seg[0] || ''));
  return null;
}

const videoOut = (v, meId, guest = false) => ({ id: v.id, page: v.page || 'tiktok', visibility: v.visibility || 'friends', filter: v.filter || 'none', saved: !!db.prepare('SELECT 1 FROM saved_videos WHERE user_id=? AND video_id=?').get(meId, v.id), following: !!db.prepare('SELECT 1 FROM follows WHERE user_id=? AND follow_id=?').get(meId, v.user_id), reactions: db.prepare('SELECT reaction, COUNT(*) AS n FROM video_likes WHERE video_id=? AND reaction IS NOT NULL GROUP BY reaction').all(v.id), user: pubSafe(getUser(v.user_id), meId),
  likedBy: db.prepare('SELECT user_id FROM video_likes WHERE video_id=?').all(v.id)
    .map((r) => getUser(r.user_id)).filter(Boolean)
    .filter((u) => u.id !== meId && areFriends(meId, u.id) && !isBlocked(meId, u.id)
      && userSettings(u).showLikes !== false)
    .map((u) => u.name),
  caption: v.caption, duration: v.duration, createdAt: v.created_at,
  embed: (() => { const e = embedUrls(v.embed_provider, v.embed_id); return e ? { provider: v.embed_provider, ...e } : null; })(),
  fileUrl: v.file ? (guest ? `/api/guest/videos/${v.id}/file` : `/api/videos/${v.id}/file`) : null,
  likes: db.prepare('SELECT COUNT(*) AS n FROM video_likes WHERE video_id=?').get(v.id).n,
  likedByMe: !!db.prepare('SELECT 1 FROM video_likes WHERE video_id=? AND user_id=?').get(v.id, meId),
  comments: db.prepare('SELECT COUNT(*) AS n FROM video_comments WHERE video_id=?').get(v.id).n });
function canSeeVideo(me, v) {
  if (!v) return false;
  if (!me) return v.visibility === 'public';
  if (v.user_id === me.id) return true;
  if (isBlocked(me.id, v.user_id)) return false;
  return v.visibility === 'public' || areFriends(me.id, v.user_id);
}

// ---------- الحالات (ستوري 24 ساعة) والمفضلة ----------
const STATUS_TTL = 24 * 3600e3;
function cleanupExpiredStatuses() {
  const old = db.prepare('SELECT * FROM statuses WHERE created_at<=?').all(now() - STATUS_TTL);
  for (const st of old) {
    for (const f of [st.audio_file, st.photo_file])
      if (f) try { fs.unlinkSync(path.join(DATA_DIR, st.audio_file === f ? 'audio' : 'photos', path.basename(f))); } catch {}
    db.prepare('DELETE FROM statuses WHERE id=?').run(st.id);
  }
}
const statusOut = (st) => ({ id: st.id, audience: st.audience || 'friends', user: pub(getUser(st.user_id)), type: st.type,
  text: st.text, duration: st.duration ?? null, createdAt: st.created_at,
  expiresAt: st.created_at + STATUS_TTL,
  audioUrl: st.type === 'voice' ? `/api/statuses/${st.id}/audio` : null,
  photoUrl: st.type === 'photo' ? `/api/statuses/${st.id}/photo` : null });
function canSeeStatus(me, st) {
  if (!st || st.created_at <= now() - STATUS_TTL) return false;
  if (st.user_id === me.id) return true;
  if (!areFriends(me.id, st.user_id) || isBlocked(me.id, st.user_id)) return false;
  if (st.audience === 'close')
    return !!db.prepare('SELECT 1 FROM close_friends WHERE user_id=? AND friend_id=?').get(st.user_id, me.id);
  return true;
}
const friendIds = (uid) => db.prepare(`SELECT requester_id,addressee_id FROM friendships
  WHERE status='accepted' AND (requester_id=? OR addressee_id=?)`).all(uid, uid)
  .map((r) => r.requester_id === uid ? r.addressee_id : r.requester_id);
function notify(userId, type, text, refId) {
  if (!userId) return;
  const n = { id: id(), user_id: userId, type, text, ref_id: refId || null, created_at: now() };
  db.prepare('INSERT INTO notifications(id,user_id,type,text,ref_id,is_read,created_at) VALUES (?,?,?,?,?,0,?)')
    .run(n.id, n.user_id, n.type, n.text, n.ref_id, n.created_at);
  sendTo(userId, { type: 'notification', notification: { id: n.id, type, text, refId: n.ref_id, createdAt: n.created_at } });
}
// ---------- بادجات حمراء 🔴: عدد الجديد في كل صفحة ----------
const badgeSeen = (u) => { try { return JSON.parse((u && u.badge_seen) || '{}'); } catch { return {}; } };
function badgeCounts(me) {
  if (!me.badge_seen) { // أول مرة: كنبداو من دابا، القديم ما يتحسبش جديد
    const init = {}; for (const pg of ['facebook','tiktok','instagram','youtube','google']) init[pg] = now();
    db.prepare('UPDATE users SET badge_seen=? WHERE id=?').run(JSON.stringify(init), me.id);
    me.badge_seen = JSON.stringify(init);
  }
  const seen = badgeSeen(me);
  const since = (page) => Number(seen[page]) || 0;
  const directUnread = db.prepare(`SELECT COUNT(*) AS n FROM messages
    WHERE to_id=? AND read_at IS NULL AND type!='deleted' AND id NOT IN
      (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='chat')`).get(me.id, me.id).n;
  const groupUnread = db.prepare(`SELECT COUNT(*) AS n FROM group_messages gm
    JOIN group_members gmb ON gmb.group_id=gm.group_id AND gmb.user_id=?
    LEFT JOIN group_message_receipts r ON r.message_id=gm.id AND r.user_id=?
    WHERE gm.from_id!=? AND gm.type!='deleted' AND (r.read_at IS NULL) AND gm.id NOT IN
      (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='group')`).get(me.id, me.id, me.id, me.id).n;
  const incomingReq = db.prepare(`SELECT COUNT(*) AS n FROM friendships
    WHERE addressee_id=? AND status='pending'`).get(me.id).n;
  const notifUnread = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND is_read=0').get(me.id).n;
  const newPosts = (page) => db.prepare('SELECT * FROM posts WHERE created_at>? AND user_id!=?').all(since(page), me.id)
    .filter((post) => onPage(post.page, page, 'facebook') && canSeePost(me, post)).length;
  const newVideos = (page) => db.prepare('SELECT * FROM videos WHERE created_at>? AND user_id!=?').all(since(page), me.id)
    .filter((v) => onPage(v.page, page, 'tiktok') && canSeeVideo(me, v)).length;
  const assistantUnread = db.prepare(`SELECT COUNT(*) AS n FROM assistant_messages
    WHERE user_id=? AND sender='assistant' AND read_at IS NULL AND type!='deleted' AND id NOT IN
      (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='assistant')`).get(me.id, me.id).n;
  const markedChat = db.prepare(`SELECT COUNT(*) AS n FROM conversation_unread cu
    WHERE cu.user_id=? AND cu.kind='chat' AND NOT EXISTS
      (SELECT 1 FROM messages m WHERE m.from_id=cu.target_id AND m.to_id=?
       AND m.read_at IS NULL AND m.type!='deleted')`).get(me.id, me.id).n;
  const markedGroup = db.prepare(`SELECT COUNT(*) AS n FROM conversation_unread cu
    WHERE cu.user_id=? AND cu.kind='group' AND NOT EXISTS
      (SELECT 1 FROM group_messages gm LEFT JOIN group_message_receipts r
       ON r.message_id=gm.id AND r.user_id=?
       WHERE gm.group_id=cu.target_id AND gm.from_id!=? AND gm.type!='deleted'
       AND r.read_at IS NULL)`).get(me.id, me.id, me.id).n;
  const markedAssistant = db.prepare(`SELECT COUNT(*) AS n FROM conversation_unread cu
    WHERE cu.user_id=? AND cu.kind='assistant' AND NOT EXISTS
      (SELECT 1 FROM assistant_messages am WHERE am.user_id=? AND am.assistant_id=cu.target_id
       AND am.sender='assistant' AND am.read_at IS NULL AND am.type!='deleted')`).get(me.id, me.id).n;
  return {
    whatsapp: directUnread + groupUnread + incomingReq + markedChat + markedGroup,
    facebook: newPosts('facebook') + newVideos('facebook') + notifUnread,
    tiktok: newVideos('tiktok') + newPosts('tiktok'),
    instagram: newVideos('instagram') + newPosts('instagram'),
    youtube: newVideos('youtube') + newPosts('youtube'),
    google: 0,
    assistants: assistantUnread + markedAssistant,
    settings: 0,
  };
}
const canSeePost = (me, post) => !!post && (!me ? post.visibility === 'public'
  : post.user_id === me.id || (!isBlocked(me.id, post.user_id) &&
    (post.visibility === 'public' || areFriends(me.id, post.user_id))));
const pollOut = (post, meId) => { let opts=[]; try { opts = JSON.parse(post.poll || '[]'); } catch {} if (!Array.isArray(opts) || opts.length < 2) return null;
  const counts = db.prepare('SELECT option_idx, COUNT(*) AS n FROM poll_votes WHERE post_id=? GROUP BY option_idx').all(post.id);
  const total = counts.reduce((s,c)=>s+c.n,0);
  const mine = meId ? db.prepare('SELECT option_idx FROM poll_votes WHERE post_id=? AND user_id=?').get(post.id, meId) : null;
  return { options: opts.map((t,i)=>{ const n=(counts.find(c=>c.option_idx===i)||{}).n||0; return { text:t, votes:n, pct: total?Math.round(n*100/total):0 }; }), total, myVote: mine?mine.option_idx:null }; };
const postOut = (post, meId, guest = false) => ({ id: post.id, page: post.page || 'facebook', visibility: post.visibility || 'friends', user: pubSafe(getUser(post.user_id), meId), text: post.text, poll: pollOut(post, guest?null:meId),
  photoUrl: post.photo_file ? (guest ? `/api/guest/posts/${post.id}/photo` : `/api/posts/${post.id}/photo`) : null, sharedFrom: post.shared_from || null,
  createdAt: post.created_at,
  reactions: db.prepare('SELECT reaction, COUNT(*) AS n FROM post_reactions WHERE post_id=? GROUP BY reaction').all(post.id),
  myReaction: (db.prepare('SELECT reaction FROM post_reactions WHERE post_id=? AND user_id=?').get(post.id, meId) || {}).reaction || null,
  saved: !!db.prepare('SELECT 1 FROM saved_posts WHERE user_id=? AND post_id=?').get(meId, post.id),
  comments: db.prepare('SELECT COUNT(*) AS n FROM post_comments WHERE post_id=?').get(post.id).n });
const favOut = (f) => ({ id: f.id, kind: f.kind, text: f.text, audioUrl: f.audio_url,
  fromName: f.from_name, createdAt: f.created_at });

// ---------- WebSocket presence ----------
const sockets = new Map(); // userId -> Set<ws>
function sendTo(userId, obj) {
  const set = sockets.get(userId);
  if (!set) return false;
  const data = JSON.stringify(obj);
  let sent = false;
  for (const ws of set) if (ws.readyState === 1) { ws.send(data); sent = true; }
  return sent;
}
const isOnline = (uid) => sockets.has(uid) && sockets.get(uid).size > 0;
function broadcastPresence(userId) {
  const rows = db.prepare(`SELECT requester_id,addressee_id FROM friendships
    WHERE status='accepted' AND (requester_id=? OR addressee_id=?)`).all(userId, userId);
  for (const r of rows) {
    const other = r.requester_id === userId ? r.addressee_id : r.requester_id;
    sendTo(other, { type: 'presence', userId, online: isOnline(userId),
      lastSeen: (getUser(userId) || {}).last_seen || null });
  }
}

// ---------- HTTP helpers ----------
function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}
function readBody(req, limit = 4 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too_big')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch { reject(new Error('bad_json')); }
    });
    req.on('error', reject);
  });
}
function auth(req, url) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '') || url.searchParams.get('token') || '';
  if (!token) return null;
  const sess = db.prepare(`SELECT u.* FROM user_sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=?`).get(hash(token));
  if (sess) {
    db.prepare('UPDATE user_sessions SET last_seen=? WHERE token_hash=?').run(now(), hash(token));
    return sess;
  }
  return db.prepare('SELECT * FROM users WHERE token_hash=?').get(hash(token)) || null;
}
const requestAttempts = new Map(); // userId -> [timestamps]
function rateLimited(uid) {
  const t = now(), arr = (requestAttempts.get(uid) || []).filter((x) => t - x < 3600e3);
  arr.push(t); requestAttempts.set(uid, arr);
  return arr.length > 20;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const file = path.join(__dirname, 'public', p);
  if (!file.startsWith(path.join(__dirname, 'public')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    // SPA fallback
    const idx = path.join(__dirname, 'public', 'index.html');
    res.writeHead(200, { 'Content-Type': MIME['.html'] }); return res.end(fs.readFileSync(idx));
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': p === '/sw.js' ? 'no-cache' : 'public, max-age=3600' });
  res.end(fs.readFileSync(file));
}


// ---------- اختيارات الرسالة بالضغط المطول v29 ----------
const DELETE_EVERYONE_MS = 48 * 3600e3; // بحال واتساب: الحذف لدى الجميع في يومين
const EDIT_MS = 15 * 60e3; // تعديل الرسالة في ربع ساعة
const MSG_TABLE = { chat:'messages', group:'group_messages',
  private:'private_messages', assistant:'assistant_messages' };
function msgAccess(kind, m, me) {
  if (!m) return false;
  if (kind === 'chat') return m.from_id === me.id || m.to_id === me.id;
  if (kind === 'group') return isGroupMember(m.group_id, me.id);
  if (kind === 'assistant') return m.user_id === me.id;
  return true; // private: الجلسة بالكود السري تحققات قبل
}
const msgOwn = (kind, m, me) => kind === 'private' ? m.sender === 'wafaa'
  : kind === 'assistant' ? m.sender === 'user' : m.from_id === me.id;
function notifyMsgUpdated(kind, m, me) {
  const fresh = db.prepare(`SELECT * FROM ${MSG_TABLE[kind]} WHERE id=?`).get(m.id);
  if (kind === 'chat') {
    const other = m.from_id === me.id ? m.to_id : m.from_id;
    sendTo(other, { type:'message-updated', message: msgOut(fresh, other), from: pub(me) });
  } else if (kind === 'group') {
    for (const uid of groupMembers(m.group_id))
      if (uid !== me.id) sendTo(uid, { type:'group-message-updated', groupId: m.group_id,
        message: groupMsgOut(fresh, uid), from: pub(me) });
  }
  return fresh;
}
async function handleMsgAction(req, res, kind, mid, action, me) {
  const table = MSG_TABLE[kind];
  const m = db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(mid);
  if (!msgAccess(kind, m, me)) return json(res, 404, { error: 'ما كاينش' });
  if (action === 'delete-me') {
    await readBody(req).catch(() => ({}));
    db.prepare('INSERT OR IGNORE INTO message_hidden VALUES (?,?,?,?)').run(me.id, kind, mid, now());
    return json(res, 200, { ok: true });
  }
  if (action === 'pin') {
    await readBody(req).catch(() => ({}));
    if (isPinnedMsg(me.id, kind, mid)) {
      db.prepare('DELETE FROM pinned_messages WHERE user_id=? AND kind=? AND message_id=?')
        .run(me.id, kind, mid);
      return json(res, 200, { ok: true, pinned: false });
    }
    db.prepare('INSERT OR IGNORE INTO pinned_messages VALUES (?,?,?,?)').run(me.id, kind, mid, now());
    return json(res, 200, { ok: true, pinned: true });
  }
  if (action === 'forward') {
    const { toId } = await readBody(req);
    if (m.type === 'deleted' || m.type === 'ring') return json(res, 400, { error: 'هاد الرسالة ما تتحولش' });
    if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
      return json(res, 403, { error: 'خاصكم تكونو أصدقاء باش تحوّلي' });
    const fwd = { id: id(), from_id: me.id, to_id: toId, type: m.type,
      text: m.text || null, audio_file: m.audio_file || null, mime: m.mime || null,
      duration: m.duration ?? null, created_at: now(), photo_file: m.photo_file || null };
    insertMsg(fwd);
    sendTo(toId, { type: m.type === 'voice' ? 'voice' : 'message',
      message: msgOut(fwd, toId), from: pub(me) });
    notify(toId, 'message', `رسالة محوّلة من ${me.name} ➡️`, fwd.id);
    return json(res, 201, { ok: true, message: msgOut(fwd, me.id) });
  }
  if (!msgOwn(kind, m, me)) return json(res, 403, { error: 'غير رسالتك نتي اللي تقدري تبدليها' });
  if (action === 'edit') {
    const { text } = await readBody(req);
    const clean = String(text || '').trim().slice(0, 2000);
    if (m.type !== 'text') return json(res, 400, { error: 'غير الرسالة المكتوبة اللي كتعدل' });
    if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
    if (now() - m.created_at > EDIT_MS)
      return json(res, 403, { error: 'فات وقت التعديل (ربع ساعة)' });
    db.prepare(`UPDATE ${table} SET text=?, edited_at=? WHERE id=?`).run(clean, now(), mid);
    const fresh = notifyMsgUpdated(kind, m, me);
    return json(res, 200, { ok: true, editedAt: fresh.edited_at });
  }
  if (action === 'voice-change') {
    const body = await readBody(req, 6 * 1024 * 1024);
    if (m.type !== 'voice') return json(res, 400, { error: 'غير المقطع الصوتي اللي كيتبدل صوتو' });
    const saved = saveAudioFile(kind, body.audioBase64, body.mime, body.duration);
    if (saved.error) return json(res, 400, { error: saved.error });
    const oldFile = m.audio_file;
    db.prepare(`UPDATE ${table} SET audio_file=?, mime=?, duration=?, edited_at=? WHERE id=?`)
      .run(saved.audio_file, saved.mime, saved.duration ?? m.duration, now(), mid);
    // ما نمسحوش الملف القديم إلا ما بقى حتى رسالة أخرى كتستعملو (التحويل كيشارك الملف)
    if (oldFile && oldFile !== saved.audio_file) {
      const used = ['messages','group_messages','private_messages','assistant_messages']
        .some((t) => db.prepare(`SELECT 1 FROM ${t} WHERE audio_file=?`).get(oldFile));
      if (!used) try { fs.unlinkSync(path.join(DATA_DIR, 'audio', path.basename(oldFile))); } catch {}
    }
    const fresh = notifyMsgUpdated(kind, m, me);
    return json(res, 200, { ok: true, editedAt: fresh.edited_at });
  }
  return json(res, 404, { error: 'ما كاينش' });
}
const MSG_ACTION_RE = '(delete-me|pin|forward|edit|voice-change)';

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api',...]
  const route = parts.slice(1).join('/');
  try {
    if (route === 'health') return json(res, 200, { ok: true, time: now() });

    if (route === 'profile' && req.method === 'POST') {
      // تسجيل الدخول بالاسم + كلمة السر: الاسم بوحدو ما يدخّلكش لحساب واحد آخر
      const { name, password } = await readBody(req);
      const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      const pw = String(password || '').normalize('NFC').trim();
      if (!clean) return json(res, 400, { error: 'خاصك تكتب الاسم' });
      if ([...pw].length < 4 || [...pw].length > 100)
        return json(res, 400, { error: 'كلمة السر خاصها تكون 4 حروف ولا كثر 🔑' });
      const key = (req.socket.remoteAddress || '') + '|' + normName(clean);
      if (loginRateLimited(key))
        return json(res, 429, { error: 'محاولات كثيرة، تسنى ربع ساعة وعاود' });
      const rows = db.prepare('SELECT * FROM users WHERE name_norm=? ORDER BY created_at ASC')
        .all(normName(clean));
      if (!rows.length) {
        let code; do { code = makeCode(); } while (db.prepare('SELECT 1 FROM users WHERE code=?').get(code));
        const user = { id: id(), name: clean, code, settings: '{}', created_at: now() };
        const token = issueSession(user.id);
        db.prepare(`INSERT INTO users (id,name,code,token_hash,settings,created_at,password_hash,name_norm)
          VALUES (?,?,?,?,?,?,?,?)`)
          .run(user.id, user.name, user.code, hash(token), user.settings, user.created_at,
            hashPassword(pw), normName(clean));
        return json(res, 201, { user: pub(user), token, created: true, hasPassword: true });
      }
      const withPw = rows.filter((u) => u.password_hash);
      if (withPw.length) {
        const user = withPw.find((u) => verifyPassword(pw, u.password_hash));
        if (!user) {
          recordLoginFail(key);
          return json(res, 401, { error: 'كلمة السر غلاطة 🔑 إلا كنتي ديجا درتي كلمة سر قبل، خاصك تكتبي نفسها بالضبط. اضغطي زر العين 👁️ وشوفي شنو كتبتي وتأكدي من الحروف' });
        }
        loginAttempts.delete(key);
        return json(res, 200, { user: pub(user), token: issueSession(user.id),
          created: false, hasPassword: true });
      }
      // حساب قديم بلا كلمة سر: أول دخول كيدير ليه كلمة السر اللي كتبها
      const user = rows[0];
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), user.id);
      loginAttempts.delete(key);
      return json(res, 200, { user: pub(user), token: issueSession(user.id),
        created: false, hasPassword: true, passwordSet: true });
    }

    // ---------- جهة الإدارة/الترحيل (توكن إداري): محادثة خاصة + مساعدون ----------
    if (route.startsWith('admin/private/') || route.startsWith('admin/assistants/')) {
      const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!bearer || !safeEqHex(hash(bearer), PRIVATE_ADMIN_HASH))
        return json(res, 401, { error: 'unauthorized' });
      if (route === 'admin/private/pending' && req.method === 'GET') {
        db.prepare("UPDATE private_messages SET read_at=COALESCE(read_at,?) WHERE sender='wafaa' AND answered=0").run(now());
        const rows = db.prepare(
          "SELECT * FROM private_messages WHERE sender='wafaa' AND answered=0 ORDER BY created_at ASC").all();
        return json(res, 200, { pending: rows.map(privateMsgOut) });
      }
      if (route === 'admin/private/messages' && req.method === 'GET') {
        const rows = db.prepare(
          'SELECT * FROM private_messages ORDER BY created_at DESC LIMIT 50').all().reverse();
        return json(res, 200, { messages: rows.map((m) => privateMsgOut(m, me.id)) });
      }
      if (route === 'admin/private/reply' && req.method === 'POST') {
        const body = await readBody(req);
        const clean = String(body.text || '').trim().slice(0, 4000);
        if (!clean) return json(res, 400, { error: 'empty' });
        const m = { id: id(), sender: 'muse', type: 'text', text: clean, answered: 1, created_at: now() };
        insertPrivate(m);
        markPrivateAnswered(body.answerIds);
        return json(res, 201, { message: privateMsgOut(m) });
      }
      if (route === 'admin/private/reply-voice' && req.method === 'POST') {
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = savePrivateAudio(body.audioBase64, body.mime, body.duration);
        if (saved.error) return json(res, 400, { error: saved.error });
        const m = { ...saved, sender: 'muse', type: 'voice',
          text: String(body.text || '').trim().slice(0, 2000), answered: 1, created_at: now() };
        insertPrivate(m);
        markPrivateAnswered(body.answerIds);
        return json(res, 201, { message: privateMsgOut(m) });
      }
      const adminAudio = route.match(/^admin\/private\/audio\/([\w-]+)$/);
      if (adminAudio && req.method === 'GET') return servePrivateAudio(res, adminAudio[1]);
      // المساعدون: pending موسوم بالمساعد والمستخدم، والجواب كيرجع لنفس الخيط
      if (route === 'admin/assistants/pending' && req.method === 'GET') {
        db.prepare("UPDATE assistant_messages SET read_at=COALESCE(read_at,?) WHERE sender='user' AND answered=0").run(now());
        const rows = db.prepare(`SELECT * FROM assistant_messages
          WHERE sender='user' AND answered=0 ORDER BY created_at ASC LIMIT 100`).all();
        return json(res, 200, { pending: rows.map((m) => assistantMsgOut(m, true)) });
      }
      if (route === 'admin/assistants/messages' && req.method === 'GET') {
        const userId = url.searchParams.get('userId') || '';
        const assistantId = url.searchParams.get('assistantId') || '';
        const rows = db.prepare(`SELECT * FROM assistant_messages
          WHERE user_id=? AND assistant_id=? ORDER BY created_at DESC LIMIT 50`)
          .all(userId, assistantId).reverse();
        return json(res, 200, { messages: rows.map((m) => assistantMsgOut(m, true)) });
      }
      if (route === 'admin/assistants/reply' && req.method === 'POST') {
        const body = await readBody(req);
        const { userId, assistantId } = body;
        if (!ASSISTANTS[assistantId] || !getUser(userId))
          return json(res, 400, { error: 'مساعد ولا مستخدم ما كاينش' });
        const clean = String(body.text || '').trim().slice(0, 4000);
        if (!clean) return json(res, 400, { error: 'empty' });
        const m = { id: id(), user_id: userId, assistant_id: assistantId, sender: 'assistant',
          type: 'text', text: clean, answered: 1, created_at: now() };
        insertAssistantMsg(m);
        markAssistantAnswered(body.answerIds, userId, assistantId);
        return json(res, 201, { message: assistantMsgOut(m, true) });
      }
      if (route === 'admin/assistants/reply-voice' && req.method === 'POST') {
        const body = await readBody(req, 6 * 1024 * 1024);
        const { userId, assistantId } = body;
        if (!ASSISTANTS[assistantId] || !getUser(userId))
          return json(res, 400, { error: 'مساعد ولا مستخدم ما كاينش' });
        const saved = saveAudioFile('assistant', body.audioBase64, body.mime, body.duration);
        if (saved.error) return json(res, 400, { error: saved.error });
        const m = { ...saved, user_id: userId, assistant_id: assistantId, sender: 'assistant',
          type: 'voice', text: String(body.text || '').trim().slice(0, 2000),
          answered: 1, created_at: now() };
        insertAssistantMsg(m);
        markAssistantAnswered(body.answerIds, userId, assistantId);
        return json(res, 201, { message: assistantMsgOut(m, true) });
      }
      const adminAsstAudio = route.match(/^admin\/assistants\/audio\/([\w-]+)$/);
      if (adminAsstAudio && req.method === 'GET') return serveAssistantAudio(res, adminAsstAudio[1], null);
      return json(res, 404, { error: 'ما كاينش' });
    }


    // ---------- تصفح كضيف 👀: غير العام 🌍، قراءة فقط ----------
    if (route.startsWith('guest/') && req.method === 'GET') {
      const page = normPage(url.searchParams.get('page'), null);
      if (route === 'guest/posts') {
        const rows = db.prepare("SELECT * FROM posts WHERE visibility='public' ORDER BY created_at DESC LIMIT 100").all()
          .filter((post) => onPage(post.page, page, 'facebook'));
        return json(res, 200, { posts: rows.map((post) => postOut(post, null, true)) });
      }
      if (route === 'guest/videos') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const rows = db.prepare("SELECT * FROM videos WHERE visibility='public' ORDER BY created_at DESC LIMIT 100").all()
          .filter((v) => onPage(v.page, page, 'tiktok'))
          .filter((v) => !q || v.caption.toLowerCase().includes(q)
            || ((getUser(v.user_id) || {}).name || '').toLowerCase().includes(q));
        return json(res, 200, { videos: rows.map((v) => videoOut(v, null, true)) });
      }
      const gvFile = route.match(/^guest\/videos\/([\w-]+)\/file$/);
      if (gvFile) {
        const v = db.prepare('SELECT * FROM videos WHERE id=?').get(gvFile[1]);
        if (!canSeeVideo(null, v) || !v.file) return json(res, 404, { error: 'ما كاينش' });
        const file = path.join(DATA_DIR, 'videos', path.basename(v.file));
        if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
        const size = fs.statSync(file).size;
        const range = req.headers.range;
        if (range) {
          const m = /bytes=(\d+)-(\d*)/.exec(range);
          if (m) {
            const start = Number(m[1]);
            const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
            if (start > end || start >= size) {
              res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end();
            }
            res.writeHead(206, { 'Content-Type': v.mime || 'video/mp4',
              'Content-Range': `bytes ${start}-${end}/${size}`,
              'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
            return fs.createReadStream(file, { start, end }).pipe(res);
          }
        }
        res.writeHead(200, { 'Content-Type': v.mime || 'video/mp4',
          'Accept-Ranges': 'bytes', 'Content-Length': size });
        return fs.createReadStream(file).pipe(res);
      }
      const gpPhoto = route.match(/^guest\/posts\/([\w-]+)\/photo$/);
      if (gpPhoto) {
        const post = db.prepare('SELECT * FROM posts WHERE id=?').get(gpPhoto[1]);
        if (!canSeePost(null, post) || !post.photo_file) return json(res, 404, { error: 'ما كاينش' });
        return servePhotoFile(res, post.photo_file, 'image/jpeg');
      }
      const gvComments = route.match(/^guest\/videos\/([\w-]+)\/comments$/);
      if (gvComments) {
        const v = db.prepare('SELECT * FROM videos WHERE id=?').get(gvComments[1]);
        if (!canSeeVideo(null, v)) return json(res, 404, { error: 'ما كاينش' });
        const rows = db.prepare('SELECT * FROM video_comments WHERE video_id=? ORDER BY created_at ASC LIMIT 200').all(v.id);
        return json(res, 200, { comments: rows.map((c) => ({ id: c.id,
          user: pubSafe(getUser(c.user_id), null), text: c.text, createdAt: c.created_at })) });
      }
      const gpComments = route.match(/^guest\/posts\/([\w-]+)\/comments$/);
      if (gpComments) {
        const post = db.prepare('SELECT * FROM posts WHERE id=?').get(gpComments[1]);
        if (!canSeePost(null, post)) return json(res, 404, { error: 'ما كاينش' });
        const rows = db.prepare('SELECT * FROM post_comments WHERE post_id=? ORDER BY created_at ASC LIMIT 200').all(post.id);
        return json(res, 200, { comments: rows.map((c) => ({ id: c.id,
          user: pubSafe(getUser(c.user_id), null), text: c.text, createdAt: c.created_at })) });
      }
      return json(res, 404, { error: 'ما كاينش' });
    }
    if (route.startsWith('guest/')) return json(res, 401, { error: 'الضيف كيتصفح غير، خاص حساب باش تنشر ولا تهضر' });

    const me = auth(req, url);
    if (!me) return json(res, 401, { error: 'خاصك تسجل الدخول' });

    // ---------- محادثة خاصة: جهة وفاء (كود سري + جلسة) ----------
    if (route === 'private/unlock' && req.method === 'POST') {
      const key = (req.socket.remoteAddress || '') + '|' + me.id;
      if (unlockRateLimited(key))
        return json(res, 429, { error: 'محاولات كثيرة، تسنى ربع ساعة وعاود' });
      const { code } = await readBody(req);
      if (!safeEqHex(hash(normPrivateCode(code)), PRIVATE_CODE_HASH)) {
        recordUnlockAttempt(key);
        return json(res, 403, { error: 'الكود ما صحيحش' });
      }
      unlockAttempts.delete(key);
      const token = crypto.randomBytes(32).toString('hex');
      db.prepare('INSERT INTO private_sessions VALUES (?,?,?,?)')
        .run(hash(token), me.id, now(), now());
      return json(res, 200, { ok: true, privateToken: token });
    }
    if (route.startsWith('private/')) {
      if (!privateSession(req, me)) return json(res, 401, { error: 'خاص الكود السري' });
      if (route === 'private/messages' && req.method === 'GET') {
        db.prepare("UPDATE private_messages SET read_at=COALESCE(read_at,?) WHERE sender='muse'").run(now());
        db.prepare(`DELETE FROM conversation_unread WHERE user_id=? AND kind='private' AND target_id='muse'`).run(me.id);
        const rows = db.prepare(
          `SELECT * FROM private_messages WHERE id NOT IN
          (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='private')
          ORDER BY created_at ASC LIMIT 300`).all(me.id);
        return json(res, 200, { messages: rows.map(privateMsgOut) });
      }
      if (route === 'private/messages' && req.method === 'POST') {
        const { text, type } = await readBody(req);
        const clean = String(text || '').trim().slice(0, 2000);
        if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
        const m = { id: id(), sender: 'wafaa', type: type === 'sticker' ? 'sticker' : 'text', text: clean, answered: 0, created_at: now() };
        insertPrivate(m);
        return json(res, 201, { message: privateMsgOut(m) });
      }
      if (route === 'private/voice' && req.method === 'POST') {
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = savePrivateAudio(body.audioBase64, body.mime, body.duration);
        if (saved.error) return json(res, 400, { error: saved.error });
        const m = { ...saved, sender: 'wafaa', type: 'voice', text: '', answered: 0, created_at: now() };
        insertPrivate(m);
        return json(res, 201, { message: privateMsgOut(m) });
      }
      if (route === 'private/ring' && req.method === 'POST') {
        await readBody(req).catch(() => ({}));
        const recent = db.prepare(`SELECT * FROM private_messages
          WHERE sender='wafaa' AND type='ring' AND answered=0 AND created_at>? ORDER BY created_at DESC`)
          .get(now() - 60e3);
        if (recent) return json(res, 200, { ok: true, already: true, message: privateMsgOut(recent) });
        const m = { id: id(), sender: 'wafaa', type: 'ring', text: '🔔 رنين', answered: 0, created_at: now() };
        insertPrivate(m);
        return json(res, 201, { ok: true, message: privateMsgOut(m) });
      }
      const privAudio = route.match(/^private\/audio\/([\w-]+)$/);
      if (privAudio && req.method === 'GET') return servePrivateAudio(res, privAudio[1]);
      if (route === 'private/photo' && req.method === 'POST') {
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = savePhotoFile('private', body.photoBase64, body.mime);
        if (saved.error) return json(res, 400, { error: saved.error });
        const m = { ...saved, sender: 'wafaa', type: 'photo',
          text: String(body.text || '').trim().slice(0, 500), answered: 0, created_at: now() };
        insertPrivate(m);
        return json(res, 201, { message: privateMsgOut(m) });
      }
      const privPhoto = route.match(/^private\/photo\/([\w-]+)$/);
      if (privPhoto && req.method === 'GET') {
        const m = db.prepare('SELECT * FROM private_messages WHERE id=?').get(privPhoto[1]);
        if (!m || m.type !== 'photo') return json(res, 404, { error: 'ما كاينش' });
        return servePhotoFile(res, m.photo_file, m.mime);
      }
      const privAct = route.match(new RegExp('^private/messages/([\\w-]+)/' + MSG_ACTION_RE + '$'));
      if (privAct && req.method === 'POST')
        return handleMsgAction(req, res, 'private', privAct[1], privAct[2], me);
      const privDel = route.match(/^private\/messages\/([\w-]+)$/);
      if (privDel && req.method === 'DELETE') {
        const m = db.prepare('SELECT * FROM private_messages WHERE id=?').get(privDel[1]);
        if (!m || m.sender !== 'wafaa') return json(res, 404, { error: 'ما كاينش' });
        if (now() - m.created_at > DELETE_EVERYONE_MS) return json(res, 403, { error: 'فات وقت الحذف لدى الجميع (يومين)، تقدري تحذفيها غير لديك' });
        db.prepare("UPDATE private_messages SET type='deleted', text='', audio_file=NULL, photo_file=NULL WHERE id=?").run(m.id);
        return json(res, 200, { ok: true });
      }
      if (route === 'private/lock' && req.method === 'POST') {
        db.prepare('DELETE FROM private_sessions WHERE token_hash=?')
          .run(hash(String(req.headers['x-private-token'] || '')));
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'ما كاينش' });
    }
    // ---------- المساعدون 🤖: كل مستخدم وخيوطو بوحدو ----------
    if (route === 'assistants' && req.method === 'GET') {
      return json(res, 200, { assistants: Object.entries(ASSISTANTS)
        .map(([aid, a]) => ({ id: aid, name: a.name, icon: a.icon, desc: a.desc })) });
    }
    const asstAudio = route.match(/^assistants\/audio\/([\w-]+)$/);
    if (asstAudio && req.method === 'GET') return serveAssistantAudio(res, asstAudio[1], me.id);
    const asstPhoto = route.match(/^assistants\/photo\/([\w-]+)$/);
    if (asstPhoto && req.method === 'GET') {
      const m = db.prepare('SELECT * FROM assistant_messages WHERE id=?').get(asstPhoto[1]);
      if (!m || m.type !== 'photo' || m.user_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      return servePhotoFile(res, m.photo_file, m.mime);
    }
    const asstAct = route.match(new RegExp('^assistants/messages/([\\w-]+)/' + MSG_ACTION_RE + '$'));
    if (asstAct && req.method === 'POST')
      return handleMsgAction(req, res, 'assistant', asstAct[1], asstAct[2], me);
    const asstDel = route.match(/^assistants\/messages\/([\w-]+)$/);
    if (asstDel && req.method === 'DELETE') {
      const m = db.prepare('SELECT * FROM assistant_messages WHERE id=?').get(asstDel[1]);
      if (!m || m.user_id !== me.id || m.sender !== 'user') return json(res, 404, { error: 'ما كاينش' });
      if (now() - m.created_at > DELETE_EVERYONE_MS) return json(res, 403, { error: 'فات وقت الحذف لدى الجميع (يومين)، تقدري تحذفيها غير لديك' });
      db.prepare("UPDATE assistant_messages SET type='deleted', text='', audio_file=NULL, photo_file=NULL WHERE id=?").run(m.id);
      return json(res, 200, { ok: true });
    }
    const asstMatch = route.match(/^assistants\/([\w-]+)\/(messages|voice|ring|photo)$/);
    if (asstMatch) {
      const [, assistantId, action] = asstMatch;
      if (!ASSISTANTS[assistantId]) return json(res, 404, { error: 'هاد المساعد ما كاينش' });
      if (action === 'messages' && req.method === 'GET') {
        seedAssistantWelcome(me.id, assistantId);
        db.prepare(`UPDATE assistant_messages SET read_at=COALESCE(read_at,?)
          WHERE user_id=? AND assistant_id=? AND sender='assistant'`).run(now(), me.id, assistantId);
        db.prepare(`DELETE FROM conversation_unread WHERE user_id=? AND kind='assistant' AND target_id=?`)
          .run(me.id, assistantId);
        const rows = db.prepare(`SELECT * FROM assistant_messages
          WHERE user_id=? AND assistant_id=? AND id NOT IN
            (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='assistant')
          ORDER BY created_at ASC LIMIT 300`)
          .all(me.id, assistantId, me.id);
        return json(res, 200, { messages: rows.map((m) => assistantMsgOut(m)) });
      }
      if (pendingAssistantCount(me.id) >= 10)
        return json(res, 429, { error: 'صيفطتي بزاف ديال الرسائل، تسنى الجواب شوية' });
      if (action === 'messages' && req.method === 'POST') {
        seedAssistantWelcome(me.id, assistantId);
        const { text, type } = await readBody(req);
        const clean = String(text || '').trim().slice(0, 2000);
        if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
        const m = { id: id(), user_id: me.id, assistant_id: assistantId, sender: 'user',
          type: type === 'sticker' ? 'sticker' : 'text', text: clean, answered: 0, created_at: now() };
        insertAssistantMsg(m);
        return json(res, 201, { message: assistantMsgOut(m) });
      }
      if (action === 'voice' && req.method === 'POST') {
        seedAssistantWelcome(me.id, assistantId);
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = saveAudioFile('assistant', body.audioBase64, body.mime, body.duration);
        if (saved.error) return json(res, 400, { error: saved.error });
        const m = { ...saved, user_id: me.id, assistant_id: assistantId, sender: 'user',
          type: 'voice', text: '', answered: 0, created_at: now() };
        insertAssistantMsg(m);
        return json(res, 201, { message: assistantMsgOut(m) });
      }
      if (action === 'photo' && req.method === 'POST') {
        seedAssistantWelcome(me.id, assistantId);
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = savePhotoFile('assistant', body.photoBase64, body.mime);
        if (saved.error) return json(res, 400, { error: saved.error });
        const m = { ...saved, user_id: me.id, assistant_id: assistantId, sender: 'user',
          type: 'photo', text: String(body.text || '').trim().slice(0, 500),
          answered: 0, created_at: now() };
        insertAssistantMsg(m);
        return json(res, 201, { message: assistantMsgOut(m) });
      }
      if (action === 'ring' && req.method === 'POST') {
        await readBody(req).catch(() => ({}));
        seedAssistantWelcome(me.id, assistantId);
        const recent = db.prepare(`SELECT * FROM assistant_messages
          WHERE user_id=? AND assistant_id=? AND sender='user' AND type='ring'
            AND answered=0 AND created_at>? ORDER BY created_at DESC`)
          .get(me.id, assistantId, now() - 60e3);
        if (recent) return json(res, 200, { ok: true, already: true, message: assistantMsgOut(recent) });
        const m = { id: id(), user_id: me.id, assistant_id: assistantId, sender: 'user',
          type: 'ring', text: '🔔 رنين', answered: 0, created_at: now() };
        insertAssistantMsg(m);
        return json(res, 201, { ok: true, message: assistantMsgOut(m) });
      }
      return json(res, 404, { error: 'ما كاينش' });
    }
    // ---------- الصورة الشخصية ----------
    if (route === 'me/avatar' && req.method === 'POST') {
      const { avatar } = await readBody(req, 512 * 1024);
      const clean = String(avatar || '');
      const okEmoji = clean.startsWith('emoji:') && clean.length <= 20;
      const okPhoto = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(clean) && clean.length <= 300 * 1024;
      if (clean && !okEmoji && !okPhoto) return json(res, 400, { error: 'الصورة ما مقبولاش' });
      db.prepare('UPDATE users SET avatar=? WHERE id=?').run(clean || null, me.id);
      me.avatar = clean || null;
      return json(res, 200, { user: pub(me) });
    }

    // ---------- الحالات (ستوري): أصدقاء فقط، 24 ساعة ----------
    if (route === 'statuses' && req.method === 'GET') {
      cleanupExpiredStatuses();
      const rows = db.prepare('SELECT * FROM statuses WHERE created_at>? ORDER BY created_at DESC')
        .all(now() - STATUS_TTL).filter((st) => canSeeStatus(me, st));
      return json(res, 200, { statuses: rows.map(statusOut) });
    }
    if (route === 'statuses' && req.method === 'POST') {
      cleanupExpiredStatuses();
      const body = await readBody(req, 6 * 1024 * 1024);
      const mine = db.prepare('SELECT COUNT(*) AS n FROM statuses WHERE user_id=? AND created_at>?')
        .get(me.id, now() - STATUS_TTL).n;
      if (mine >= 20) return json(res, 429, { error: 'عندك بزاف ديال الحالات، تسنى شوية' });
      let st = { id: id(), user_id: me.id, type: body.type, text: String(body.text || '').trim().slice(0, 500),
        audio_file: null, photo_file: null, mime: null, duration: null, created_at: now() };
      if (body.type === 'text') {
        if (!st.text) return json(res, 400, { error: 'الحالة خاوية' });
      } else if (body.type === 'voice') {
        const saved = saveAudioFile('status', body.audioBase64, body.mime, body.duration);
        if (saved.error) return json(res, 400, { error: saved.error });
        st = { ...st, id: saved.id, audio_file: saved.audio_file, mime: saved.mime, duration: saved.duration };
      } else if (body.type === 'photo') {
        const buf = Buffer.from(String(body.photoBase64 || ''), 'base64');
        if (!buf.length || buf.length > 3 * 1024 * 1024 || !String(body.mime || '').startsWith('image/'))
          return json(res, 400, { error: 'الصورة خاوية ولا كبيرة بزاف' });
        const ext = body.mime.includes('png') ? 'png' : body.mime.includes('webp') ? 'webp' : 'jpg';
        st.photo_file = `status-${st.id}.${ext}`; st.mime = body.mime;
        fs.writeFileSync(path.join(DATA_DIR, 'photos', st.photo_file), buf);
      } else return json(res, 400, { error: 'نوع الحالة ما معروفش' });
      st.audience = body.audience === 'close' ? 'close' : 'friends';
      db.prepare(`INSERT INTO statuses (id,user_id,type,text,audio_file,photo_file,mime,duration,created_at,audience)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(st.id, st.user_id, st.type, st.text, st.audio_file, st.photo_file, st.mime, st.duration, st.created_at, st.audience);
      const fr = db.prepare(`SELECT requester_id,addressee_id FROM friendships
        WHERE status='accepted' AND (requester_id=? OR addressee_id=?)`).all(me.id, me.id);
      for (const f of fr) {
        const other = f.requester_id === me.id ? f.addressee_id : f.requester_id;
        if (canSeeStatus(getUser(other), st)) sendTo(other, { type: 'status-new', status: statusOut(st), from: pub(me) });
      }
      return json(res, 201, { status: statusOut(st) });
    }
    const statusFile = route.match(/^statuses\/([\w-]+)\/(audio|photo)$/);
    if (statusFile && req.method === 'GET') {
      const st = db.prepare('SELECT * FROM statuses WHERE id=?').get(statusFile[1]);
      if (!canSeeStatus(me, st)) return json(res, 404, { error: 'ما كاينش' });
      const isAudio = statusFile[2] === 'audio';
      const fname = isAudio ? st.audio_file : st.photo_file;
      if (!fname) return json(res, 404, { error: 'ما كاينش' });
      const file = path.join(DATA_DIR, isAudio ? 'audio' : 'photos', path.basename(fname));
      if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
      res.writeHead(200, { 'Content-Type': st.mime || (isAudio ? 'audio/webm' : 'image/jpeg'),
        'Cache-Control': 'private, no-store' });
      return res.end(fs.readFileSync(file));
    }
    const statusDel = route.match(/^statuses\/([\w-]+)$/);
    if (statusDel && req.method === 'DELETE') {
      const st = db.prepare('SELECT * FROM statuses WHERE id=?').get(statusDel[1]);
      if (!st || st.user_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      for (const [f, dir] of [[st.audio_file, 'audio'], [st.photo_file, 'photos']])
        if (f) try { fs.unlinkSync(path.join(DATA_DIR, dir, path.basename(f))); } catch {}
      db.prepare('DELETE FROM statuses WHERE id=?').run(st.id);
      return json(res, 200, { ok: true });
    }

    // ---------- المفضلة ⭐: كل مستخدم ومفضلتو بوحدها ----------
    if (route === 'favorites' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM favorites WHERE user_id=? ORDER BY created_at DESC LIMIT 200').all(me.id);
      return json(res, 200, { favorites: rows.map(favOut) });
    }
    if (route === 'favorites' && req.method === 'POST') {
      const body = await readBody(req);
      const kind = ['text', 'voice', 'sticker'].includes(body.kind) ? body.kind : null;
      const sourceKey = String(body.sourceKey || '').slice(0, 200);
      if (!kind || !sourceKey) return json(res, 400, { error: 'المفضلة ناقصة' });
      const audioUrl = body.audioUrl ? String(body.audioUrl).slice(0, 300) : null;
      if (audioUrl && !audioUrl.startsWith('/api/')) return json(res, 400, { error: 'رابط الصوت ما مقبولش' });
      const fav = { id: id(), user_id: me.id, source_key: sourceKey, kind,
        text: String(body.text || '').slice(0, 2000), audio_url: audioUrl,
        from_name: String(body.fromName || '').slice(0, 60), created_at: now() };
      db.prepare(`INSERT OR IGNORE INTO favorites
        (id,user_id,source_key,kind,text,audio_url,from_name,created_at) VALUES (?,?,?,?,?,?,?,?)`)
        .run(fav.id, fav.user_id, fav.source_key, fav.kind, fav.text, fav.audio_url, fav.from_name, fav.created_at);
      const row = db.prepare('SELECT * FROM favorites WHERE user_id=? AND source_key=?').get(me.id, sourceKey);
      return json(res, 201, { favorite: favOut(row) });
    }
    const favDel = route.match(/^favorites\/([\w-]+)$/);
    if (favDel && req.method === 'DELETE') {
      const r = db.prepare('DELETE FROM favorites WHERE id=? AND user_id=?').run(favDel[1], me.id);
      if (!r.changes) return json(res, 404, { error: 'ما كاينش' });
      return json(res, 200, { ok: true });
    }

    const mySettings = () => { try { return JSON.parse(me.settings || '{}'); } catch { return {}; } };

    if (route === 'me' && req.method === 'GET')
      return json(res, 200, { user: pub(me), settings: mySettings(), hasPassword: !!me.password_hash });

    if (route === 'me/password' && req.method === 'POST') {
      const { password, currentPassword } = await readBody(req);
      const pw = String(password || '').normalize('NFC').trim();
      if ([...pw].length < 4 || [...pw].length > 100)
        return json(res, 400, { error: 'كلمة السر خاصها تكون 4 حروف ولا كثر 🔑' });
      if (me.password_hash && !verifyPassword(String(currentPassword || '').normalize('NFC').trim(), me.password_hash))
        return json(res, 401, { error: 'كلمة السر الحالية غلاطة 🔑 خاصك تكتبي كلمة السر اللي عندك دابا بالضبط، شوفيها بزر العين 👁️' });
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(pw), me.id);
      me.password_hash = 'set';
      // نسدو الجلسات الأخرى والتوكن القديم، وتبقى غير هاد الجلسة
      const cur = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      db.prepare('DELETE FROM user_sessions WHERE user_id=? AND token_hash!=?')
        .run(me.id, hash(cur));
      db.prepare('UPDATE users SET token_hash=? WHERE id=?')
        .run(hash(crypto.randomBytes(32).toString('hex')), me.id);
      return json(res, 200, { ok: true, hasPassword: true });
    }

    if (route === 'me/qr' && req.method === 'GET') {
      const dataUrl = await QRCode.toDataURL(me.code, { width: 420, margin: 2,
        color: { dark: '#8e0e4a', light: '#ffffff' } });
      return json(res, 200, { code: me.code, qr: dataUrl });
    }

    if (route === 'me' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.name !== undefined) {
        const clean = String(body.name).trim().replace(/\s+/g, ' ').slice(0, 40);
        if (!clean) return json(res, 400, { error: 'الاسم ما يمكنش يكون خاوي' });
        if (db.prepare('SELECT 1 FROM users WHERE name_norm=? AND id!=?').get(normName(clean), me.id))
          return json(res, 409, { error: 'هاد الاسم مستعمل، اختار اسم آخر' });
        db.prepare('UPDATE users SET name=?, name_norm=? WHERE id=?').run(clean, normName(clean), me.id);
        me.name = clean; me.name_norm = normName(clean);
      }
      if (body.settings !== undefined) {
        db.prepare('UPDATE users SET settings=? WHERE id=?').run(JSON.stringify(body.settings), me.id);
        me.settings = JSON.stringify(body.settings);
      }
      return json(res, 200, { user: pub(me), settings: mySettings() });
    }

    if (route === 'state' && req.method === 'GET') {
      const fr = db.prepare(`SELECT * FROM friendships WHERE requester_id=? OR addressee_id=?`).all(me.id, me.id);
      const friends = [], incoming = [], outgoing = [];
      for (const f of fr) {
        const otherId = f.requester_id === me.id ? f.addressee_id : f.requester_id;
        const other = getUser(otherId); if (!other) continue;
        const entry = { friendshipId: f.id, user: pub(other), online: isOnline(otherId),
          unreadMarked: !!db.prepare(`SELECT 1 FROM conversation_unread
            WHERE user_id=? AND kind='chat' AND target_id=?`).get(me.id, otherId) };
        if (f.status === 'accepted') friends.push(entry);
        else if (f.addressee_id === me.id) incoming.push(entry);
        else outgoing.push(entry);
      }
      const blocked = db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id=?').all(me.id)
        .map((r) => pub(getUser(r.blocked_id))).filter(Boolean);
      return json(res, 200, { user: pub(me), settings: mySettings(), hasPassword: !!me.password_hash, friends, incoming, outgoing, blocked, badges: badgeCounts(me) });
    }

    if (route === 'badges' && req.method === 'GET')
      return json(res, 200, { badges: badgeCounts(me) });
    if (route === 'badges/seen' && req.method === 'POST') {
      const { page } = await readBody(req);
      if (!['facebook','tiktok','instagram','youtube','google'].includes(page))
        return json(res, 400, { error: 'صفحة ما كايناش' });
      const seen = badgeSeen(me); seen[page] = now();
      db.prepare('UPDATE users SET badge_seen=? WHERE id=?').run(JSON.stringify(seen), me.id);
      me.badge_seen = JSON.stringify(seen);
      if (page === 'facebook')
        db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(me.id);
      return json(res, 200, { badges: badgeCounts(me) });
    }

    // تعليم المحادثة مقروءة ✅ / غير مقروءة 🔴
    if (route === 'conversations/unread' && req.method === 'GET') {
      const rows = db.prepare('SELECT kind,target_id FROM conversation_unread WHERE user_id=?').all(me.id);
      return json(res, 200, { unread: rows.map((r) => ({ kind: r.kind, targetId: r.target_id })) });
    }
    const convMark = route.match(/^conversations\/(read|unread)$/);
    if (convMark && req.method === 'POST') {
      const { kind, targetId } = await readBody(req);
      const tid = String(targetId || '');
      const valid = (kind === 'chat' && areFriends(me.id, tid))
        || (kind === 'group' && isGroupMember(tid, me.id))
        || (kind === 'assistant' && !!ASSISTANTS[tid])
        || (kind === 'private' && tid === 'muse' && !!privateSession(req, me));
      if (!valid) return json(res, 404, { error: 'المحادثة ما كايناش' });
      if (convMark[1] === 'unread') {
        db.prepare('INSERT OR REPLACE INTO conversation_unread VALUES (?,?,?,?)')
          .run(me.id, kind, tid, now());
      } else {
        db.prepare('DELETE FROM conversation_unread WHERE user_id=? AND kind=? AND target_id=?')
          .run(me.id, kind, tid);
        if (kind === 'chat') {
          db.prepare(`UPDATE messages SET delivered_at=COALESCE(delivered_at,?),
            read_at=COALESCE(read_at,?) WHERE from_id=? AND to_id=?`).run(now(), now(), tid, me.id);
          sendTo(tid, { type: 'read', userId: me.id, from: pub(me) });
        } else if (kind === 'group') {
          db.prepare(`INSERT OR IGNORE INTO group_message_receipts(message_id,user_id,delivered_at,read_at)
            SELECT id, ?, ?, ? FROM group_messages WHERE group_id=? AND from_id!=?`)
            .run(me.id, now(), now(), tid, me.id);
          db.prepare(`UPDATE group_message_receipts SET delivered_at=COALESCE(delivered_at,?),
            read_at=COALESCE(read_at,?) WHERE user_id=? AND message_id IN
            (SELECT id FROM group_messages WHERE group_id=?)`).run(now(), now(), me.id, tid);
          for (const uid of groupMembers(tid))
            if (uid !== me.id) sendTo(uid, { type: 'group-read', groupId: tid, userId: me.id });
        } else if (kind === 'assistant') {
          db.prepare(`UPDATE assistant_messages SET read_at=COALESCE(read_at,?)
            WHERE user_id=? AND assistant_id=? AND sender='assistant'`).run(now(), me.id, tid);
        } else if (kind === 'private') {
          db.prepare("UPDATE private_messages SET read_at=COALESCE(read_at,?) WHERE sender='muse'").run(now());
        }
      }
      return json(res, 200, { ok: true, unread: convMark[1] === 'unread', badges: badgeCounts(me) });
    }

    if (route === 'friends/request' && req.method === 'POST') {
      if (rateLimited(me.id)) return json(res, 429, { error: 'صيفطتي بزاف ديال الطلبات، تسنى شوية' });
      const { code } = await readBody(req);
      const target = db.prepare('SELECT * FROM users WHERE code=?')
        .get(String(code || '').trim().toUpperCase().replace(/[\s-]/g, ''));
      if (!target) return json(res, 404, { error: 'هاد الكود ما كاينش، تأكد منو' });
      if (target.id === me.id) return json(res, 400, { error: 'هادا الكود ديالك نتا' });
      if (isBlocked(me.id, target.id)) return json(res, 403, { error: 'ما يمكنش تصيفط طلب لهاد الشخص' });
      const tSettings = (() => { try { return JSON.parse(target.settings || '{}'); } catch { return {}; } })();
      if (tSettings.acceptRequests === false) return json(res, 403, { error: 'هاد الشخص ما كيقبلش طلبات جداد دابا' });
      if (areFriends(me.id, target.id)) return json(res, 409, { error: 'راكم أصدقاء من قبل' });
      const existing = db.prepare(`SELECT * FROM friendships WHERE
        (requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?)`)
        .get(me.id, target.id, target.id, me.id);
      if (existing && existing.status === 'pending')
        return json(res, 409, { error: 'كاين طلب من قبل، تسنى الجواب' });
      const fid = id();
      db.prepare('INSERT OR REPLACE INTO friendships VALUES (?,?,?,?,?)')
        .run(fid, me.id, target.id, 'pending', now());
      sendTo(target.id, { type: 'friend-request', from: pub(me), friendshipId: fid });
      notify(target.id, 'friend-request', `${me.name} صيفطات ليك طلب صداقة 🤝`, fid);
      return json(res, 201, { ok: true, to: pub(target) });
    }

    const friendAction = route.match(/^friends\/([\w-]+)\/(accept|decline)$/);
    if (friendAction && req.method === 'POST') {
      const [, fid, action] = friendAction;
      const f = db.prepare('SELECT * FROM friendships WHERE id=?').get(fid);
      if (!f || f.addressee_id !== me.id || f.status !== 'pending')
        return json(res, 404, { error: 'الطلب ما كاينش' });
      if (action === 'accept') {
        db.prepare("UPDATE friendships SET status='accepted' WHERE id=?").run(fid);
        sendTo(f.requester_id, { type: 'friend-accepted', from: pub(me) });
      } else {
        db.prepare('DELETE FROM friendships WHERE id=?').run(fid);
      }
      return json(res, 200, { ok: true });
    }

    if ((route === 'block' || route === 'unblock') && req.method === 'POST') {
      const { userId } = await readBody(req);
      if (!getUser(userId)) return json(res, 404, { error: 'الشخص ما كاينش' });
      if (route === 'block') {
        db.prepare('INSERT OR IGNORE INTO blocks VALUES (?,?)').run(me.id, userId);
        db.prepare(`DELETE FROM friendships WHERE (requester_id=? AND addressee_id=?)
          OR (requester_id=? AND addressee_id=?)`).run(me.id, userId, userId, me.id);
      } else db.prepare('DELETE FROM blocks WHERE blocker_id=? AND blocked_id=?').run(me.id, userId);
      return json(res, 200, { ok: true });
    }

    if (route === 'messages/read' && req.method === 'POST') {
      const { friendId } = await readBody(req);
      if (!areFriends(me.id, friendId)) return json(res, 403, { error: 'خاصكم تكونو أصدقاء' });
      db.prepare(`UPDATE messages SET delivered_at=COALESCE(delivered_at,?), read_at=COALESCE(read_at,?)
        WHERE from_id=? AND to_id=?`).run(now(), now(), friendId, me.id);
      sendTo(friendId, { type: 'read', userId: me.id, from: pub(me) });
      return json(res, 200, { ok: true, badges: badgeCounts(me) });
    }
    const msgsMatch = route.match(/^messages\/([\w-]+)$/);
    if (msgsMatch && req.method === 'GET') {
      const otherId = msgsMatch[1];
      if (!areFriends(me.id, otherId)) return json(res, 403, { error: 'خاصكم تكونو أصدقاء' });
      // فتح المحادثة = تقرأت ✓✓ زرقاء عند المرسل (إلا طافي علامات القراءة في الخصوصية)
      db.prepare(`UPDATE messages SET delivered_at=COALESCE(delivered_at,?), read_at=COALESCE(read_at,?)
        WHERE from_id=? AND to_id=?`).run(now(), now(), otherId, me.id);
      db.prepare(`DELETE FROM conversation_unread WHERE user_id=? AND kind='chat' AND target_id=?`)
        .run(me.id, otherId);
      sendTo(otherId, { type: 'read', userId: me.id, from: pub(me) });
      const rows = db.prepare(`SELECT * FROM messages WHERE
        ((from_id=? AND to_id=?) OR (from_id=? AND to_id=?))
        AND (expires_at IS NULL OR expires_at>?)
        AND id NOT IN (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='chat')
        ORDER BY created_at ASC LIMIT 300`)
        .all(me.id, otherId, otherId, me.id, now(), me.id);
      return json(res, 200, { messages: rows.map((m) => msgOut(m, me.id)) });
    }

    if (route === 'messages' && req.method === 'POST') {
      const { toId, text, type, replyTo } = await readBody(req);
      const clean = String(text || '').trim().slice(0, 2000);
      if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
      if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
        return json(res, 403, { error: 'خاصكم تكونو أصدقاء باش تصيفط' });
      const m = { id: id(), from_id: me.id, to_id: toId, type: type === 'sticker' ? 'sticker' : 'text', text: clean,
        audio_file: null, mime: null, duration: null, created_at: now(), reply_to: replyTo || null };
      insertMsg(m);
      sendTo(toId, { type: 'message', message: msgOut(m, toId), from: pub(me) });
      notify(toId, 'message', `رسالة جديدة من ${me.name} 💬`, m.id);
      return json(res, 201, { message: msgOut(m, me.id) });
    }

    if (route === 'voice' && req.method === 'POST') {
      const { toId, audioBase64, mime, duration } = await readBody(req, 6 * 1024 * 1024);
      if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
        return json(res, 403, { error: 'خاصكم تكونو أصدقاء باش تصيفط' });
      const buf = Buffer.from(String(audioBase64 || ''), 'base64');
      if (!buf.length || buf.length > 4 * 1024 * 1024)
        return json(res, 400, { error: 'المقطع الصوتي خاوي ولا كبير بزاف' });
      const mid = id();
      const ext = (mime || '').includes('wav') ? 'wav'
        : (mime || '').includes('mp4') || (mime || '').includes('m4a') ? 'm4a'
        : (mime || '').includes('mpeg') || (mime || '').includes('mp3') ? 'mp3'
        : (mime || '').includes('ogg') ? 'ogg' : 'webm';
      const file = `${mid}.${ext}`;
      fs.writeFileSync(path.join(DATA_DIR, 'audio', file), buf);
      const m = { id: mid, from_id: me.id, to_id: toId, type: 'voice', text: null,
        audio_file: file, mime: mime || 'audio/webm', duration: Number(duration) || null, created_at: now() };
      insertMsg(m);
      sendTo(toId, { type: 'voice', message: msgOut(m, toId), from: pub(me) });
      return json(res, 201, { message: msgOut(m, me.id) });
    }

    if (route === 'photo' && req.method === 'POST') {
      const body = await readBody(req, 6 * 1024 * 1024);
      if (!areFriends(me.id, body.toId) || isBlocked(me.id, body.toId))
        return json(res, 403, { error: 'خاصكم تكونو أصدقاء باش تصيفط' });
      const saved = savePhotoFile('msg', body.photoBase64, body.mime);
      if (saved.error) return json(res, 400, { error: saved.error });
      const m = { ...saved, from_id: me.id, to_id: body.toId, type: 'photo',
        text: String(body.text || '').trim().slice(0, 500), audio_file: null,
        duration: null, created_at: now(), view_once: !!body.viewOnce };
      insertMsg(m);
      sendTo(body.toId, { type: 'message', message: msgOut(m, body.toId), from: pub(me) });
      return json(res, 201, { message: msgOut(m, me.id) });
    }
    const photoMatch = route.match(/^photo\/([\w-]+)$/);
    if (photoMatch && req.method === 'GET') {
      const m = db.prepare('SELECT * FROM messages WHERE id=?').get(photoMatch[1]);
      if (!m || m.type !== 'photo' || (m.from_id !== me.id && m.to_id !== me.id))
        return json(res, 404, { error: 'ما كاينش' });
      if (m.view_once && m.to_id === me.id) {
        if (m.viewed_at) return json(res, 404, { error: 'تشافت مرة وحدة وصافي' });
        db.prepare('UPDATE messages SET viewed_at=? WHERE id=?').run(now(), m.id);
      }
      return servePhotoFile(res, m.photo_file, m.mime);
    }
    const msgAct = route.match(new RegExp('^messages/([\\w-]+)/' + MSG_ACTION_RE + '$'));
    if (msgAct && req.method === 'POST')
      return handleMsgAction(req, res, 'chat', msgAct[1], msgAct[2], me);
    const msgDel = route.match(/^messages\/([\w-]+)$/);
    if (msgDel && req.method === 'DELETE') {
      const m = db.prepare('SELECT * FROM messages WHERE id=?').get(msgDel[1]);
      if (!m || m.from_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      if (now() - m.created_at > DELETE_EVERYONE_MS) return json(res, 403, { error: 'فات وقت الحذف لدى الجميع (يومين)، تقدري تحذفيها غير لديك' });
      db.prepare("UPDATE messages SET type='deleted', text='', audio_file=NULL, photo_file=NULL WHERE id=?").run(m.id);
      sendTo(m.to_id, { type: 'message-deleted', messageId: m.id, from: pub(me) });
      return json(res, 200, { ok: true });
    }

    // ---------- المجموعات 👥 ----------
    if (route === 'groups' && req.method === 'GET') {
      const rows = db.prepare(`SELECT g.* FROM groups g JOIN group_members gm ON gm.group_id=g.id
        WHERE gm.user_id=? ORDER BY g.created_at DESC`).all(me.id);
      return json(res, 200, { groups: rows.map((g) => ({ ...groupOut(g),
        unreadMarked: !!db.prepare(`SELECT 1 FROM conversation_unread
          WHERE user_id=? AND kind='group' AND target_id=?`).get(me.id, g.id) })) });
    }
    if (route === 'groups' && req.method === 'POST') {
      const body = await readBody(req);
      const name = String(body.name || '').trim().slice(0, 60);
      if (!name) return json(res, 400, { error: 'خاص اسم المجموعة' });
      const memberIds = [...new Set((body.memberIds || []).map(String))]
        .filter((uid) => uid !== me.id && areFriends(me.id, uid) && !isBlocked(me.id, uid));
      if (!memberIds.length) return json(res, 400, { error: 'ختار صديق واحد على الأقل' });
      const g = { id: id(), name, owner_id: me.id, created_at: now() };
      db.prepare('INSERT INTO groups VALUES (?,?,?,?)').run(g.id, g.name, g.owner_id, g.created_at);
      const ins = db.prepare('INSERT INTO group_members VALUES (?,?)');
      ins.run(g.id, me.id);
      for (const uid of memberIds) {
        ins.run(g.id, uid);
        sendTo(uid, { type: 'group-created', group: groupOut(g), from: pub(me) });
      }
      return json(res, 201, { group: groupOut(g) });
    }
    const groupFile = route.match(/^groups\/(audio|photo)\/([\w-]+)$/);
    if (groupFile && req.method === 'GET') {
      const m = db.prepare('SELECT * FROM group_messages WHERE id=?').get(groupFile[2]);
      if (!m || !isGroupMember(m.group_id, me.id)) return json(res, 404, { error: 'ما كاينش' });
      if (groupFile[1] === 'audio') {
        if (m.type !== 'voice' || !m.audio_file) return json(res, 404, { error: 'ما كاينش' });
        const file = path.join(DATA_DIR, 'audio', path.basename(m.audio_file));
        if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
        res.writeHead(200, { 'Content-Type': m.mime || 'audio/webm', 'Cache-Control': 'private, no-store' });
        return res.end(fs.readFileSync(file));
      }
      if (m.type !== 'photo') return json(res, 404, { error: 'ما كاينش' });
      return servePhotoFile(res, m.photo_file, m.mime);
    }
    const groupAct = route.match(new RegExp('^groups/messages/([\\w-]+)/' + MSG_ACTION_RE + '$'));
    if (groupAct && req.method === 'POST')
      return handleMsgAction(req, res, 'group', groupAct[1], groupAct[2], me);
    const groupMsgDel = route.match(/^groups\/messages\/([\w-]+)$/);
    if (groupMsgDel && req.method === 'DELETE') {
      const m = db.prepare('SELECT * FROM group_messages WHERE id=?').get(groupMsgDel[1]);
      if (!m || m.from_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      if (now() - m.created_at > DELETE_EVERYONE_MS) return json(res, 403, { error: 'فات وقت الحذف لدى الجميع (يومين)، تقدري تحذفيها غير لديك' });
      db.prepare("UPDATE group_messages SET type='deleted', text='', audio_file=NULL, photo_file=NULL WHERE id=?").run(m.id);
      for (const uid of groupMembers(m.group_id))
        if (uid !== me.id) sendTo(uid, { type: 'group-message-deleted', groupId: m.group_id, messageId: m.id });
      return json(res, 200, { ok: true });
    }
    const groupMatch = route.match(/^groups\/([\w-]+)\/(messages|voice|photo|leave)$/);
    if (groupMatch) {
      const [, gid, action] = groupMatch;
      const g = db.prepare('SELECT * FROM groups WHERE id=?').get(gid);
      if (!g || !isGroupMember(gid, me.id)) return json(res, 404, { error: 'المجموعة ما كايناش' });
      if (action === 'messages' && req.method === 'GET') {
        const senders = db.prepare(`SELECT DISTINCT from_id FROM group_messages
          WHERE group_id=? AND from_id!=?`).all(gid, me.id).map((r) => r.from_id);
        db.prepare(`INSERT OR IGNORE INTO group_message_receipts(message_id,user_id,delivered_at,read_at)
          SELECT id, ?, ?, ? FROM group_messages WHERE group_id=? AND from_id!=?`)
          .run(me.id, now(), now(), gid, me.id);
        db.prepare(`UPDATE group_message_receipts SET delivered_at=COALESCE(delivered_at,?),
          read_at=COALESCE(read_at,?) WHERE user_id=? AND message_id IN
          (SELECT id FROM group_messages WHERE group_id=?)`).run(now(), now(), me.id, gid);
        for (const uid of senders) sendTo(uid, { type: 'group-read', groupId: gid, userId: me.id });
        db.prepare(`DELETE FROM conversation_unread WHERE user_id=? AND kind='group' AND target_id=?`)
          .run(me.id, gid);
        const rows = db.prepare(
          `SELECT * FROM group_messages WHERE group_id=? AND id NOT IN
          (SELECT message_id FROM message_hidden WHERE user_id=? AND kind='group')
          ORDER BY created_at ASC LIMIT 300`).all(gid, me.id);
        return json(res, 200, { group: groupOut(g), messages: rows.map((m) => groupMsgOut(m, me.id)) });
      }
      if (action === 'leave' && req.method === 'POST') {
        await readBody(req).catch(() => ({}));
        db.prepare('DELETE FROM group_members WHERE group_id=? AND user_id=?').run(gid, me.id);
        return json(res, 200, { ok: true });
      }
      let m = null;
      if (action === 'messages' && req.method === 'POST') {
        const body = await readBody(req);
        const clean = String(body.text || '').trim().slice(0, 2000);
        if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
        m = { id: id(), group_id: gid, from_id: me.id,
          type: body.type === 'sticker' ? 'sticker' : 'text', text: clean,
          audio_file: null, photo_file: null, mime: null, duration: null, created_at: now() };
      } else if (action === 'voice' && req.method === 'POST') {
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = saveAudioFile('group', body.audioBase64, body.mime, body.duration);
        if (saved.error) return json(res, 400, { error: saved.error });
        m = { ...saved, group_id: gid, from_id: me.id, type: 'voice', text: '',
          photo_file: null, created_at: now() };
      } else if (action === 'photo' && req.method === 'POST') {
        const body = await readBody(req, 6 * 1024 * 1024);
        const saved = savePhotoFile('group', body.photoBase64, body.mime);
        if (saved.error) return json(res, 400, { error: saved.error });
        m = { ...saved, group_id: gid, from_id: me.id, type: 'photo',
          text: String(body.text || '').trim().slice(0, 500),
          audio_file: null, duration: null, created_at: now() };
      } else return json(res, 404, { error: 'ما كاينش' });
      db.prepare(`INSERT INTO group_messages
        (id,group_id,from_id,type,text,audio_file,photo_file,mime,duration,created_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`)
        .run(m.id, m.group_id, m.from_id, m.type, m.text, m.audio_file, m.photo_file,
          m.mime, m.duration, m.created_at);
      ensureGroupReceipts(m);
      for (const uid of groupMembers(gid))
        if (uid !== me.id) sendTo(uid, { type: 'group-message', group: groupOut(g), message: groupMsgOut(m, uid), from: pub(me) });
      return json(res, 201, { message: groupMsgOut(m, me.id) });
    }

    // ---------- الفيديوهات 🎬 ----------
    if (route === 'videos' && req.method === 'GET') {
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const page = normPage(url.searchParams.get('page'), null);
      const rows = db.prepare('SELECT * FROM videos ORDER BY created_at DESC LIMIT 100').all()
        .filter((v) => canSeeVideo(me, v) && onPage(v.page, page, 'tiktok'))
        .filter((v) => !q || v.caption.toLowerCase().includes(q)
          || ((getUser(v.user_id) || {}).name || '').toLowerCase().includes(q)
          || String(v.embed_provider || '').includes(q));
      return json(res, 200, { videos: rows.map((v) => videoOut(v, me.id)) });
    }

    if (route === 'videos/link' && req.method === 'POST') {
      const body = await readBody(req);
      const parsed = parseEmbedUrl(body.url);
      if (!parsed) return json(res, 400, { error: 'هاد الرابط ما تعرفش عليه. لصقي رابط فيديو كامل من يوتيوب ولا تيك توك ولا إنستغرام ولا فيسبوك 🔗' });
      const v = { id: id(), user_id: me.id,
        caption: String(body.caption || '').trim().slice(0, 500),
        file: '', mime: 'embed', duration: null, created_at: now(), filter: 'none',
        page: normPage(body.page, parsed.provider), visibility: normVisibility(body.visibility),
        embed_provider: parsed.provider, embed_id: parsed.embedId, source_url: parsed.sourceUrl };
      db.prepare('INSERT INTO videos(id,user_id,caption,file,mime,duration,created_at,filter,page,visibility,embed_provider,embed_id,source_url) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(v.id, v.user_id, v.caption, v.file, v.mime, v.duration, v.created_at, v.filter, v.page, v.visibility, v.embed_provider, v.embed_id, v.source_url);
      const fr = db.prepare(`SELECT requester_id,addressee_id FROM friendships
        WHERE status='accepted' AND (requester_id=? OR addressee_id=?)`).all(me.id, me.id);
      for (const f of fr) {
        const other = f.requester_id === me.id ? f.addressee_id : f.requester_id;
        if (!isBlocked(me.id, other)) sendTo(other, { type: 'video-new', video: videoOut(v, other), from: pub(me) });
      }
      return json(res, 201, { video: videoOut(v, me.id) });
    }
    if (route === 'videos' && req.method === 'POST') {
      const body = await readBody(req, 40 * 1024 * 1024);
      const buf = Buffer.from(String(body.videoBase64 || ''), 'base64');
      const dur = Number(body.duration) || null;
      if (!buf.length || buf.length > 25 * 1024 * 1024)
        return json(res, 400, { error: 'الفيديو خاوي ولا كبير بزاف، أقصى حد 25 ميغا' });
      if (!String(body.mime || '').startsWith('video/'))
        return json(res, 400, { error: 'هادا ماشي فيديو' });
      if (dur && dur > 185) return json(res, 400, { error: 'الفيديو طويل بزاف، أقصى حد 3 دقائق' });
      const ext = body.mime.includes('webm') ? 'webm' : body.mime.includes('quicktime') ? 'mov' : 'mp4';
      const v = { id: id(), user_id: me.id,
        caption: String(body.caption || '').trim().slice(0, 500),
        file: '', mime: body.mime, duration: dur, created_at: now() };
      v.file = `video-${v.id}.${ext}`;
      fs.writeFileSync(path.join(DATA_DIR, 'videos', v.file), buf);
      v.filter = ['warm','cool','bw','vivid','sunset','rose','gold','night','soft','vintage'].includes(body.filter) ? body.filter : 'none';
      v.page = normPage(body.page, 'tiktok');
      v.visibility = normVisibility(body.visibility);
      db.prepare('INSERT INTO videos(id,user_id,caption,file,mime,duration,created_at,filter,page,visibility) VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(v.id, v.user_id, v.caption, v.file, v.mime, v.duration, v.created_at, v.filter, v.page, v.visibility);
      const fr = db.prepare(`SELECT requester_id,addressee_id FROM friendships
        WHERE status='accepted' AND (requester_id=? OR addressee_id=?)`).all(me.id, me.id);
      for (const f of fr) {
        const other = f.requester_id === me.id ? f.addressee_id : f.requester_id;
        if (!isBlocked(me.id, other)) sendTo(other, { type: 'video-new', video: videoOut(v, other), from: pub(me) });
      }
      return json(res, 201, { video: videoOut(v, me.id) });
    }
    const videoFile = route.match(/^videos\/([\w-]+)\/file$/);
    if (videoFile && req.method === 'GET') {
      const v = db.prepare('SELECT * FROM videos WHERE id=?').get(videoFile[1]);
      if (!canSeeVideo(me, v) || !v.file) return json(res, 404, { error: 'ما كاينش' });
      const file = path.join(DATA_DIR, 'videos', path.basename(v.file));
      if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
      const size = fs.statSync(file).size;
      const range = req.headers.range;
      if (range) {
        const m = /bytes=(\d+)-(\d*)/.exec(range);
        if (m) {
          const start = Number(m[1]);
          const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
          if (start > end || start >= size) {
            res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end();
          }
          res.writeHead(206, { 'Content-Type': v.mime || 'video/mp4',
            'Content-Range': `bytes ${start}-${end}/${size}`,
            'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
            'Cache-Control': 'private, no-store' });
          return fs.createReadStream(file, { start, end }).pipe(res);
        }
      }
      res.writeHead(200, { 'Content-Type': v.mime || 'video/mp4',
        'Accept-Ranges': 'bytes', 'Content-Length': size, 'Cache-Control': 'private, no-store' });
      return fs.createReadStream(file).pipe(res);
    }
    const videoLike = route.match(/^videos\/([\w-]+)\/like$/);
    if (videoLike && req.method === 'POST') {
      const likeBody = await readBody(req).catch(() => ({}));
      const v = db.prepare('SELECT * FROM videos WHERE id=?').get(videoLike[1]);
      if (!canSeeVideo(me, v)) return json(res, 404, { error: 'ما كاينش' });
      const reaction = ['❤️','😂','😮','😢','😡','👍'].includes(likeBody.reaction) ? likeBody.reaction : '❤️';
      const existing = db.prepare('SELECT 1 FROM video_likes WHERE video_id=? AND user_id=?').get(v.id, me.id);
      if (existing && !likeBody.reaction) db.prepare('DELETE FROM video_likes WHERE video_id=? AND user_id=?').run(v.id, me.id);
      else {
        db.prepare('INSERT INTO video_likes(video_id,user_id,reaction) VALUES (?,?,?) ON CONFLICT(video_id,user_id) DO UPDATE SET reaction=excluded.reaction').run(v.id, me.id, reaction);
        if (v.user_id !== me.id) notify(v.user_id, 'video-like', `${me.name} تفاعلات ${reaction} مع الفيديو ديالك 🎬`, v.id);
      }
      return json(res, 200, { video: videoOut(v, me.id) });
    }
    const videoComments = route.match(/^videos\/([\w-]+)\/comments$/);
    if (videoComments && req.method === 'GET') {
      const v = db.prepare('SELECT * FROM videos WHERE id=?').get(videoComments[1]);
      if (!canSeeVideo(me, v)) return json(res, 404, { error: 'ما كاينش' });
      const rows = db.prepare(
        'SELECT * FROM video_comments WHERE video_id=? ORDER BY created_at ASC LIMIT 200').all(v.id);
      return json(res, 200, { comments: rows.map((c) => ({ id: c.id,
        user: pub(getUser(c.user_id)), text: c.text, createdAt: c.created_at })) });
    }
    if (videoComments && req.method === 'POST') {
      const v = db.prepare('SELECT * FROM videos WHERE id=?').get(videoComments[1]);
      if (!canSeeVideo(me, v)) return json(res, 404, { error: 'ما كاينش' });
      const body = await readBody(req);
      const clean = String(body.text || '').trim().slice(0, 500);
      if (!clean) return json(res, 400, { error: 'التعليق خاوي' });
      const c = { id: id(), video_id: v.id, user_id: me.id, text: clean, created_at: now() };
      db.prepare('INSERT INTO video_comments VALUES (?,?,?,?,?)')
        .run(c.id, c.video_id, c.user_id, c.text, c.created_at);
      if (v.user_id !== me.id) { sendTo(v.user_id, { type: 'video-comment', videoId: v.id, from: pub(me) });
        notify(v.user_id, 'video-comment', `${me.name} علقات على الفيديو ديالك 💬`, v.id); }
      return json(res, 201, { comment: { id: c.id, user: pub(me), text: c.text, createdAt: c.created_at } });
    }
    const videoDel = route.match(/^videos\/([\w-]+)$/);
    if (videoDel && req.method === 'DELETE') {
      const v = db.prepare('SELECT * FROM videos WHERE id=?').get(videoDel[1]);
      if (!v || v.user_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      if (v.file) try { fs.unlinkSync(path.join(DATA_DIR, 'videos', path.basename(v.file))); } catch {}
      db.prepare('DELETE FROM video_likes WHERE video_id=?').run(v.id);
      db.prepare('DELETE FROM video_comments WHERE video_id=?').run(v.id);
      db.prepare('DELETE FROM videos WHERE id=?').run(v.id);
      return json(res, 200, { ok: true });
    }


    // ---------- المنشورات 📝 + الإشعارات 🔔 + الملف + الذكريات + المناسبات ----------
    if (route === 'posts' && req.method === 'GET') {
      const page = normPage(url.searchParams.get('page'), null);
      const rows = db.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT 100').all()
        .filter((post) => canSeePost(me, post) && onPage(post.page, page, 'facebook'));
      return json(res, 200, { posts: rows.map((post) => postOut(post, me.id)) });
    }
    if (route === 'posts' && req.method === 'POST') {
      const body = await readBody(req, 6 * 1024 * 1024);
      const text = String(body.text || '').trim().slice(0, 2000);
      let photoFile = null;
      if (body.photoBase64) {
        const saved = savePhotoFile('post', body.photoBase64, body.mime);
        if (saved.error) return json(res, 400, { error: saved.error });
        photoFile = saved.photo_file;
      }
      let poll = null;
      if (body.poll && Array.isArray(body.poll.options)) {
        const opts = [...new Set(body.poll.options.map((o)=>String(o||'').trim().slice(0,80)).filter(Boolean))];
        if (opts.length < 2 || opts.length > 4) return json(res, 400, { error: 'الاستطلاع خاصو من جوج حتى لربعة ديال الاختيارات' });
        poll = JSON.stringify(opts);
      }
      if (!text && !photoFile) return json(res, 400, { error: poll ? 'كتب سؤال الاستطلاع' : 'المنشور خاوي' });
      const post = { id: id(), user_id: me.id, text, photo_file: photoFile, poll,
        shared_from: null, created_at: now(), page: normPage(body.page, 'facebook'), visibility: normVisibility(body.visibility) };
      db.prepare('INSERT INTO posts(id,user_id,text,photo_file,shared_from,created_at,page,visibility,poll) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(post.id, post.user_id, post.text, post.photo_file, null, post.created_at, post.page, post.visibility, post.poll);
      for (const uid of friendIds(me.id))
        if (!isBlocked(me.id, uid)) sendTo(uid, { type: 'post-new', post: postOut(post, uid), from: pub(me) });
      return json(res, 201, { post: postOut(post, me.id) });
    }
    const postPhoto = route.match(/^posts\/([\w-]+)\/photo$/);
    if (postPhoto && req.method === 'GET') {
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postPhoto[1]);
      if (!canSeePost(me, post) || !post.photo_file) return json(res, 404, { error: 'ما كاينش' });
      return servePhotoFile(res, post.photo_file, 'image/jpeg');
    }
    const postReact = route.match(/^posts\/([\w-]+)\/react$/);
    if (postReact && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postReact[1]);
      if (!canSeePost(me, post)) return json(res, 404, { error: 'ما كاينش' });
      const reaction = ['❤️','😂','😮','😢','😡','👍'].includes(body.reaction) ? body.reaction : '❤️';
      const existing = db.prepare('SELECT reaction FROM post_reactions WHERE post_id=? AND user_id=?').get(post.id, me.id);
      if (existing && existing.reaction === reaction)
        db.prepare('DELETE FROM post_reactions WHERE post_id=? AND user_id=?').run(post.id, me.id);
      else {
        db.prepare('INSERT INTO post_reactions VALUES (?,?,?) ON CONFLICT(post_id,user_id) DO UPDATE SET reaction=excluded.reaction')
          .run(post.id, me.id, reaction);
        if (post.user_id !== me.id) notify(post.user_id, 'post-like', `${me.name} تفاعلات ${reaction} مع المنشور ديالك 📝`, post.id);
      }
      return json(res, 200, { post: postOut(post, me.id) });
    }
    const postComments = route.match(/^posts\/([\w-]+)\/comments$/);
    if (postComments && req.method === 'GET') {
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postComments[1]);
      if (!canSeePost(me, post)) return json(res, 404, { error: 'ما كاينش' });
      const rows = db.prepare('SELECT * FROM post_comments WHERE post_id=? ORDER BY created_at ASC LIMIT 200').all(post.id);
      return json(res, 200, { comments: rows.map((c) => ({ id: c.id, user: pub(getUser(c.user_id)), text: c.text, createdAt: c.created_at })) });
    }
    if (postComments && req.method === 'POST') {
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postComments[1]);
      if (!canSeePost(me, post)) return json(res, 404, { error: 'ما كاينش' });
      const body = await readBody(req);
      const clean = String(body.text || '').trim().slice(0, 500);
      if (!clean) return json(res, 400, { error: 'التعليق خاوي' });
      const c = { id: id(), post_id: post.id, user_id: me.id, text: clean, created_at: now() };
      db.prepare('INSERT INTO post_comments VALUES (?,?,?,?,?)').run(c.id, c.post_id, c.user_id, c.text, c.created_at);
      if (post.user_id !== me.id) notify(post.user_id, 'post-comment', `${me.name} علقات على المنشور ديالك 💬`, post.id);
      return json(res, 201, { comment: { id: c.id, user: pub(me), text: c.text, createdAt: c.created_at } });
    }
    const postSave = route.match(/^posts\/([\w-]+)\/save$/);
    if (postSave && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postSave[1]);
      if (!canSeePost(me, post)) return json(res, 404, { error: 'ما كاينش' });
      const existing = db.prepare('SELECT 1 FROM saved_posts WHERE user_id=? AND post_id=?').get(me.id, post.id);
      if (existing) db.prepare('DELETE FROM saved_posts WHERE user_id=? AND post_id=?').run(me.id, post.id);
      else db.prepare('INSERT INTO saved_posts VALUES (?,?,?)').run(me.id, post.id, now());
      return json(res, 200, { post: postOut(post, me.id) });
    }
    const postShare = route.match(/^posts\/([\w-]+)\/share$/);
    if (postShare && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      const orig = db.prepare('SELECT * FROM posts WHERE id=?').get(postShare[1]);
      if (!canSeePost(me, orig)) return json(res, 404, { error: 'ما كاينش' });
      const post = { id: id(), user_id: me.id, text: orig.text, photo_file: orig.photo_file,
        shared_from: (getUser(orig.user_id) || {}).name || '', created_at: now(), page: orig.page || 'facebook', visibility: orig.visibility || 'friends', poll: orig.poll || null };
      db.prepare('INSERT INTO posts(id,user_id,text,photo_file,shared_from,created_at,page,visibility,poll) VALUES (?,?,?,?,?,?,?,?,?)')
        .run(post.id, post.user_id, post.text, post.photo_file, post.shared_from, post.created_at, post.page, post.visibility, post.poll);
      return json(res, 201, { post: postOut(post, me.id) });
    }
    const postVote = route.match(/^posts\/([\w-]+)\/vote$/);
    if (postVote && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postVote[1]);
      if (!canSeePost(me, post) || !pollOut(post, me.id)) return json(res, 404, { error: 'ما كاينش استطلاع' });
      const idx = Number(body.option);
      const opts = JSON.parse(post.poll);
      if (!Number.isInteger(idx) || idx < 0 || idx >= opts.length) return json(res, 400, { error: 'اختيار ما صحيحش' });
      if (db.prepare('SELECT 1 FROM poll_votes WHERE post_id=? AND user_id=?').get(post.id, me.id))
        return json(res, 409, { error: 'صوتي مرة وحدة صافي 📊', post: postOut(post, me.id) });
      db.prepare('INSERT INTO poll_votes VALUES (?,?,?,?)').run(post.id, me.id, idx, now());
      if (post.user_id !== me.id) notify(post.user_id, 'poll-vote', `${me.name} صوتات في الاستطلاع ديالك 📊`, post.id);
      return json(res, 200, { post: postOut(post, me.id) });
    }
    const postDel = route.match(/^posts\/([\w-]+)$/);
    if (postDel && req.method === 'DELETE') {
      const post = db.prepare('SELECT * FROM posts WHERE id=?').get(postDel[1]);
      if (!post || post.user_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      db.prepare('DELETE FROM post_reactions WHERE post_id=?').run(post.id);
      db.prepare('DELETE FROM post_comments WHERE post_id=?').run(post.id);
      db.prepare('DELETE FROM poll_votes WHERE post_id=?').run(post.id);
      db.prepare('DELETE FROM posts WHERE id=?').run(post.id);
      return json(res, 200, { ok: true });
    }
    if (route === 'notifications' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 100').all(me.id);
      const unread = db.prepare('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND is_read=0').get(me.id).n;
      return json(res, 200, { unread, notifications: rows.map((n) => ({ id: n.id, type: n.type, text: n.text, refId: n.ref_id, read: !!n.is_read, createdAt: n.created_at })) });
    }
    if (route === 'notifications/read' && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      db.prepare('UPDATE notifications SET is_read=1 WHERE user_id=?').run(me.id);
      return json(res, 200, { ok: true });
    }
    const profileMatch = route.match(/^profile\/([\w-]+)$/);
    if (profileMatch && req.method === 'GET') {
      const target = getUser(profileMatch[1]);
      if (!target || (target.id !== me.id && (!areFriends(me.id, target.id) || isBlocked(me.id, target.id))))
        return json(res, 404, { error: 'ما كاينش' });
      const posts = db.prepare('SELECT * FROM posts WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(target.id);
      const videos = db.prepare('SELECT * FROM videos WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(target.id);
      const highlights = db.prepare('SELECT * FROM highlights WHERE user_id=? ORDER BY created_at DESC LIMIT 50').all(target.id);
      return json(res, 200, { user: pub(target), friendsCount: friendIds(target.id).length,
        posts: posts.map((post) => postOut(post, me.id)),
        videos: videos.map((v) => videoOut(v, me.id)),
        highlights: highlights.map((h) => ({ id: h.id, type: h.type, text: h.text, createdAt: h.created_at,
          photoUrl: h.type === 'photo' ? `/api/highlights/${h.id}/photo` : null,
          audioUrl: h.type === 'voice' ? `/api/highlights/${h.id}/audio` : null })) });
    }
    const hlFile = route.match(/^highlights\/([\w-]+)\/(photo|audio)$/);
    if (hlFile && req.method === 'GET') {
      const h = db.prepare('SELECT * FROM highlights WHERE id=?').get(hlFile[1]);
      if (!h || (h.user_id !== me.id && (!areFriends(me.id, h.user_id) || isBlocked(me.id, h.user_id))))
        return json(res, 404, { error: 'ما كاينش' });
      const fname = hlFile[2] === 'photo' ? h.photo_file : h.audio_file;
      if (!fname) return json(res, 404, { error: 'ما كاينش' });
      const file = path.join(DATA_DIR, hlFile[2] === 'photo' ? 'photos' : 'audio', path.basename(fname));
      if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
      res.writeHead(200, { 'Content-Type': hlFile[2] === 'photo' ? 'image/jpeg' : 'audio/webm', 'Cache-Control': 'private, no-store' });
      return res.end(fs.readFileSync(file));
    }
    const hlAdd = route.match(/^statuses\/([\w-]+)\/highlight$/);
    if (hlAdd && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      const st = db.prepare('SELECT * FROM statuses WHERE id=?').get(hlAdd[1]);
      if (!st || st.user_id !== me.id) return json(res, 404, { error: 'ما كاينش' });
      const h = { id: id(), user_id: me.id, type: st.type, text: st.text,
        audio_file: st.audio_file, photo_file: st.photo_file, created_at: now() };
      db.prepare('INSERT INTO highlights VALUES (?,?,?,?,?,?,?)')
        .run(h.id, h.user_id, h.type, h.text, h.audio_file, h.photo_file, h.created_at);
      return json(res, 201, { ok: true, highlightId: h.id });
    }
    if (route === 'saved-videos' && req.method === 'GET') {
      const rows = db.prepare(`SELECT v.* FROM saved_videos sv JOIN videos v ON v.id=sv.video_id
        WHERE sv.user_id=? ORDER BY sv.created_at DESC LIMIT 100`).all(me.id)
        .filter((v) => canSeeVideo(me, v));
      return json(res, 200, { videos: rows.map((v) => videoOut(v, me.id)) });
    }
    const videoSave = route.match(/^videos\/([\w-]+)\/save$/);
    if (videoSave && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      const v = db.prepare('SELECT * FROM videos WHERE id=?').get(videoSave[1]);
      if (!canSeeVideo(me, v)) return json(res, 404, { error: 'ما كاينش' });
      const existing = db.prepare('SELECT 1 FROM saved_videos WHERE user_id=? AND video_id=?').get(me.id, v.id);
      if (existing) db.prepare('DELETE FROM saved_videos WHERE user_id=? AND video_id=?').run(me.id, v.id);
      else db.prepare('INSERT INTO saved_videos VALUES (?,?,?)').run(me.id, v.id, now());
      return json(res, 200, { video: videoOut(v, me.id) });
    }
    if (route === 'memories' && req.method === 'GET') {
      const dayMs = 24 * 3600e3, today = new Date();
      const sameDay = (ts) => { const d = new Date(ts);
        return d.getDate() === today.getDate() && d.getMonth() === today.getMonth() && ts < now() - dayMs; };
      let posts = db.prepare('SELECT * FROM posts WHERE user_id=? ORDER BY created_at DESC').all(me.id).filter((x) => sameDay(x.created_at));
      let videos = db.prepare('SELECT * FROM videos WHERE user_id=? ORDER BY created_at DESC').all(me.id).filter((x) => sameDay(x.created_at));
      let exact = posts.length + videos.length > 0;
      if (!exact) {
        posts = db.prepare('SELECT * FROM posts WHERE user_id=? AND created_at<? ORDER BY created_at DESC LIMIT 5').all(me.id, now() - dayMs);
        videos = db.prepare('SELECT * FROM videos WHERE user_id=? AND created_at<? ORDER BY created_at DESC LIMIT 5').all(me.id, now() - dayMs);
      }
      return json(res, 200, { exact, posts: posts.map((post) => postOut(post, me.id)),
        videos: videos.map((v) => videoOut(v, me.id)) });
    }
    if (route === 'events' && req.method === 'GET') {
      const rows = db.prepare(`SELECT e.* FROM events e LEFT JOIN event_invites ei ON ei.event_id=e.id AND ei.user_id=?
        WHERE e.owner_id=? OR ei.user_id IS NOT NULL ORDER BY e.at ASC LIMIT 100`).all(me.id, me.id);
      return json(res, 200, { events: rows.map((e) => ({ id: e.id, title: e.title, at: e.at,
        owner: pub(getUser(e.owner_id)),
        invites: db.prepare('SELECT user_id,rsvp FROM event_invites WHERE event_id=?').all(e.id)
          .map((r) => ({ user: pub(getUser(r.user_id)), rsvp: r.rsvp })) })) });
    }
    if (route === 'events' && req.method === 'POST') {
      const body = await readBody(req);
      const title = String(body.title || '').trim().slice(0, 120);
      const at = Number(body.at);
      if (!title || !at) return json(res, 400, { error: 'خاص عنوان المناسبة والوقت' });
      const inviteIds = [...new Set((body.inviteIds || []).map(String))]
        .filter((uid) => uid !== me.id && areFriends(me.id, uid) && !isBlocked(me.id, uid));
      const e = { id: id(), owner_id: me.id, title, at, created_at: now() };
      db.prepare('INSERT INTO events VALUES (?,?,?,?,?)').run(e.id, e.owner_id, e.title, e.at, e.created_at);
      const ins = db.prepare('INSERT INTO event_invites VALUES (?,?,?)');
      for (const uid of inviteIds) { ins.run(e.id, uid, '');
        notify(uid, 'event', `${me.name} عيطات ليك لمناسبة: ${title} 🎉`, e.id); }
      return json(res, 201, { event: { id: e.id, title, at } });
    }
    const eventRsvp = route.match(/^events\/([\w-]+)\/rsvp$/);
    if (eventRsvp && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const rsvp = body.rsvp === 'yes' ? 'yes' : 'no';
      const r = db.prepare('UPDATE event_invites SET rsvp=? WHERE event_id=? AND user_id=?')
        .run(rsvp, eventRsvp[1], me.id);
      if (!r.changes) return json(res, 404, { error: 'ما كاينش' });
      return json(res, 200, { ok: true, rsvp });
    }
    if (route === 'close-friends' && req.method === 'GET') {
      const ids = db.prepare('SELECT friend_id FROM close_friends WHERE user_id=?').all(me.id).map((r) => r.friend_id);
      return json(res, 200, { closeFriends: ids });
    }
    if (route === 'close-friends' && req.method === 'POST') {
      const body = await readBody(req);
      const fid = String(body.friendId || '');
      if (!areFriends(me.id, fid)) return json(res, 403, { error: 'خاص يكون صديق' });
      const existing = db.prepare('SELECT 1 FROM close_friends WHERE user_id=? AND friend_id=?').get(me.id, fid);
      if (existing) db.prepare('DELETE FROM close_friends WHERE user_id=? AND friend_id=?').run(me.id, fid);
      else db.prepare('INSERT INTO close_friends VALUES (?,?)').run(me.id, fid);
      return json(res, 200, { ok: true, close: !existing });
    }
    const followMatch = route.match(/^follow\/([\w-]+)$/);
    if (followMatch && req.method === 'POST') {
      await readBody(req).catch(() => ({}));
      const fid = followMatch[1];
      if (!areFriends(me.id, fid) || isBlocked(me.id, fid)) return json(res, 403, { error: 'خاص يكون صديق' });
      const existing = db.prepare('SELECT 1 FROM follows WHERE user_id=? AND follow_id=?').get(me.id, fid);
      if (existing) db.prepare('DELETE FROM follows WHERE user_id=? AND follow_id=?').run(me.id, fid);
      else db.prepare('INSERT INTO follows VALUES (?,?)').run(me.id, fid);
      return json(res, 200, { ok: true, following: !existing });
    }
    const msgReact = route.match(/^messages\/([\w-]+)\/react$/);
    if (msgReact && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const m = db.prepare('SELECT * FROM messages WHERE id=?').get(msgReact[1]);
      if (!m || (m.from_id !== me.id && m.to_id !== me.id)) return json(res, 404, { error: 'ما كاينش' });
      const reaction = ['❤️','😂','😮','😢','👍'].includes(body.reaction) ? body.reaction : '❤️';
      const existing = db.prepare('SELECT reaction FROM message_reactions WHERE message_id=? AND user_id=?').get(m.id, me.id);
      if (existing && existing.reaction === reaction)
        db.prepare('DELETE FROM message_reactions WHERE message_id=? AND user_id=?').run(m.id, me.id);
      else db.prepare('INSERT INTO message_reactions VALUES (?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET reaction=excluded.reaction')
        .run(m.id, me.id, reaction);
      const other = m.from_id === me.id ? m.to_id : m.from_id;
      sendTo(other, { type: 'message-reaction', messageId: m.id, reaction, from: pub(me) });
      return json(res, 200, { message: msgOut(db.prepare('SELECT * FROM messages WHERE id=?').get(m.id), me.id) });
    }
    const chatSet = route.match(/^chat-settings\/([\w-]+)$/);
    if (chatSet && req.method === 'POST') {
      const body = await readBody(req).catch(() => ({}));
      const otherId = chatSet[1];
      if (!areFriends(me.id, otherId)) return json(res, 403, { error: 'خاصكم تكونو أصدقاء' });
      const ms = [0, 3600e3, 24 * 3600e3, 7 * 24 * 3600e3].includes(Number(body.disappearMs)) ? Number(body.disappearMs) : 0;
      const pair = [me.id, otherId].sort().join(':');
      db.prepare('INSERT INTO chat_settings VALUES (?,?) ON CONFLICT(pair_key) DO UPDATE SET disappear_ms=excluded.disappear_ms')
        .run(pair, ms);
      return json(res, 200, { ok: true, disappearMs: ms });
    }
    if (route === 'hashtags' && req.method === 'GET') {
      const counts = new Map();
      for (const v of db.prepare('SELECT * FROM videos ORDER BY created_at DESC LIMIT 200').all()
        .filter((x) => canSeeVideo(me, x)))
        for (const tag of (v.caption.match(/#[^\s#]+/g) || []))
          counts.set(tag, (counts.get(tag) || 0) + 1);
      const tags = [...counts.entries()].map(([tag, n]) => ({ tag, n })).sort((a, b) => b.n - a.n).slice(0, 20);
      return json(res, 200, { tags });
    }

    // ---------- الرسائل المجدولة ⏰ ----------
    if (route === 'scheduled' && req.method === 'GET') {
      const rows = db.prepare(
        'SELECT * FROM scheduled_messages WHERE user_id=? AND sent=0 ORDER BY send_at ASC').all(me.id);
      return json(res, 200, { scheduled: rows.map((r) => ({ id: r.id, targetType: r.target_type,
        targetId: r.target_id, type: r.type, text: r.text, sendAt: r.send_at })) });
    }
    if (route === 'scheduled' && req.method === 'POST') {
      const body = await readBody(req);
      const clean = String(body.text || '').trim().slice(0, 2000);
      const sendAt = Number(body.sendAt);
      if (!clean || !sendAt || sendAt <= now() || sendAt > now() + 30 * 24 * 3600e3)
        return json(res, 400, { error: 'خاص رسالة ووقت في المستقبل' });
      const tt = body.targetType, tid = String(body.targetId || '');
      let ok = false;
      if (tt === 'friend') ok = areFriends(me.id, tid) && !isBlocked(me.id, tid);
      else if (tt === 'group') ok = isGroupMember(tid, me.id);
      else if (tt === 'assistant') ok = !!ASSISTANTS[tid];
      else if (tt === 'private') ok = !!privateSession(req, me);
      if (!ok) return json(res, 403, { error: 'هاد المحادثة ما مسموحاش' });
      const pending = db.prepare(
        'SELECT COUNT(*) AS n FROM scheduled_messages WHERE user_id=? AND sent=0').get(me.id).n;
      if (pending >= 50) return json(res, 429, { error: 'عندك بزاف ديال الرسائل المجدولة' });
      const row = { id: id(), user_id: me.id, target_type: tt, target_id: tid,
        type: body.type === 'sticker' ? 'sticker' : 'text', text: clean,
        send_at: sendAt, sent: 0, created_at: now() };
      db.prepare(`INSERT INTO scheduled_messages
        (id,user_id,target_type,target_id,type,text,send_at,sent,created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
        .run(row.id, row.user_id, row.target_type, row.target_id, row.type, row.text,
          row.send_at, 0, row.created_at);
      return json(res, 201, { scheduled: { id: row.id, sendAt } });
    }
    const schedDel = route.match(/^scheduled\/([\w-]+)$/);
    if (schedDel && req.method === 'DELETE') {
      const r = db.prepare('DELETE FROM scheduled_messages WHERE id=? AND user_id=? AND sent=0')
        .run(schedDel[1], me.id);
      if (!r.changes) return json(res, 404, { error: 'ما كاينش' });
      return json(res, 200, { ok: true });
    }

    const audioMatch = route.match(/^audio\/([\w-]+)$/);
    if (audioMatch && req.method === 'GET') {
      const m = db.prepare('SELECT * FROM messages WHERE id=?').get(audioMatch[1]);
      if (!m || (m.from_id !== me.id && m.to_id !== me.id)) return json(res, 404, { error: 'ما كاينش' });
      const file = path.join(DATA_DIR, 'audio', m.audio_file);
      if (!fs.existsSync(file)) return json(res, 404, { error: 'ما كاينش' });
      res.writeHead(200, { 'Content-Type': m.mime || 'audio/webm', 'Cache-Control': 'private, max-age=86400' });
      return res.end(fs.readFileSync(file));
    }

    return json(res, 404, { error: 'ما كاينش' });
  } catch (e) {
    if (e.message === 'too_big') return json(res, 413, { error: 'الحجم كبير بزاف' });
    console.error(e);
    return json(res, 500, { error: 'وقع مشكل في الخادم' });
  }
}
function insertMsg(m) {
  const pair = [m.from_id, m.to_id].sort().join(':');
  const cs = db.prepare('SELECT disappear_ms FROM chat_settings WHERE pair_key=?').get(pair);
  const exp = cs && cs.disappear_ms ? m.created_at + cs.disappear_ms : null;
  m.delivered_at = isOnline(m.to_id) ? now() : null; // ✓✓ إلا كان متصل ووصلاتو
  m.read_at = null;
  db.prepare(`INSERT INTO messages
    (id,from_id,to_id,type,text,audio_file,mime,duration,created_at,photo_file,reply_to,expires_at,view_once,delivered_at,read_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(m.id, m.from_id, m.to_id, m.type, m.text, m.audio_file, m.mime, m.duration, m.created_at,
      m.photo_file || null, m.reply_to || null, exp, m.view_once ? 1 : 0, m.delivered_at, null);
}
function msgOut(m, viewerId) {
  // خصوصية علامات القراءة: إلا طفاها شي واحد فيهم، ما كتبانش الزرقاء (بحال واتساب)
  const receiptsOn = userSettings(getUser(m.from_id)).readReceipts !== false
    && userSettings(getUser(m.to_id)).readReceipts !== false;
  const showRead = !!m.read_at && (viewerId !== m.from_id || receiptsOn);
  const status = showRead ? 'read' : (m.delivered_at || m.read_at) ? 'delivered' : 'sent';
  return { id: m.id, fromId: m.from_id, toId: m.to_id, type: m.type, text: m.text,
    editedAt: m.edited_at || null, pinned: isPinnedMsg(viewerId, 'chat', m.id),
    status, deliveredAt: m.delivered_at || null, readAt: showRead ? m.read_at : null,
    replyTo: m.reply_to || null, viewOnce: !!m.view_once, viewed: !!m.viewed_at,
    reactions: db.prepare('SELECT reaction,user_id AS userId FROM message_reactions WHERE message_id=?').all(m.id),
    duration: m.duration, createdAt: m.created_at,
    audioUrl: m.type === 'voice' ? `/api/audio/${m.id}` : null,
    photoUrl: m.type === 'photo' ? `/api/photo/${m.id}` : null };
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  serveStatic(req, res, url);
});

const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
  const url = new URL(req.url, 'http://localhost');
  const me = auth(req, url);
  if (!me) return ws.close(4401, 'unauthorized');
  if (!sockets.has(me.id)) sockets.set(me.id, new Set());
  sockets.get(me.id).add(ws);
  ws.send(JSON.stringify({ type: 'connected', user: pub(me) }));
  db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(), me.id);
  // الاتصال = الرسائل اللي كانت كتستنى وصلات ✓✓
  const waitingSenders = db.prepare(`SELECT DISTINCT from_id FROM messages
    WHERE to_id=? AND delivered_at IS NULL`).all(me.id).map((r) => r.from_id);
  db.prepare('UPDATE messages SET delivered_at=? WHERE to_id=? AND delivered_at IS NULL').run(now(), me.id);
  for (const uid of waitingSenders) sendTo(uid, { type: 'delivered', userId: me.id, from: pub(me) });
  db.prepare(`UPDATE group_message_receipts SET delivered_at=COALESCE(delivered_at,?)
    WHERE user_id=?`).run(now(), me.id);
  broadcastPresence(me.id);
  const ping = setInterval(() => { if (ws.readyState === 1) ws.ping(); }, 30000);
  ws.on('close', () => {
    clearInterval(ping);
    db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now(), me.id);
    sockets.get(me.id)?.delete(ws);
    if (sockets.get(me.id)?.size === 0) sockets.delete(me.id);
    broadcastPresence(me.id);
  });
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    const { type, toId } = msg || {};
    if (!['ring', 'ring-answer', 'ring-decline', 'ring-cancel', 'typing',
      'call-offer', 'call-answer', 'call-ice', 'call-end', 'call-reject'].includes(type) || !toId) return;
    if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
      return ws.send(JSON.stringify({ type: 'ring-error', error: 'خاصكم تكونو أصدقاء' }));
    const delivered = sendTo(toId, { type, from: pub(me), at: now(),
      sdp: msg.sdp || null, candidate: msg.candidate || null, video: !!msg.video });
    if (type === 'ring')
      ws.send(JSON.stringify({ type: 'ring-status', toId, delivered }));
  });
});

function deliverScheduled() {
  const due = db.prepare(
    'SELECT * FROM scheduled_messages WHERE sent=0 AND send_at<=? ORDER BY send_at ASC LIMIT 50').all(now());
  for (const r of due) {
    try {
      const sender = getUser(r.user_id);
      if (!sender) throw new Error('no user');
      if (r.target_type === 'friend') {
        if (!areFriends(r.user_id, r.target_id)) throw new Error('not friends');
        const m = { id: id(), from_id: r.user_id, to_id: r.target_id, type: r.type,
          text: r.text, audio_file: null, mime: null, duration: null, created_at: now() };
        insertMsg(m);
        sendTo(r.target_id, { type: 'message', message: msgOut(m, r.target_id), from: pub(sender) });
      } else if (r.target_type === 'group') {
        if (!isGroupMember(r.target_id, r.user_id)) throw new Error('not member');
        const m = { id: id(), group_id: r.target_id, from_id: r.user_id, type: r.type,
          text: r.text, audio_file: null, photo_file: null, mime: null, duration: null, created_at: now() };
        db.prepare(`INSERT INTO group_messages
          (id,group_id,from_id,type,text,audio_file,photo_file,mime,duration,created_at)
          VALUES (?,?,?,?,?,?,?,?,?,?)`)
          .run(m.id, m.group_id, m.from_id, m.type, m.text, null, null, null, null, m.created_at);
        ensureGroupReceipts(m);
        const g = db.prepare('SELECT * FROM groups WHERE id=?').get(r.target_id);
        for (const uid of groupMembers(r.target_id))
          if (uid !== r.user_id) sendTo(uid, { type: 'group-message', group: groupOut(g), message: groupMsgOut(m, uid), from: pub(sender) });
      } else if (r.target_type === 'assistant') {
        seedAssistantWelcome(r.user_id, r.target_id);
        insertAssistantMsg({ id: id(), user_id: r.user_id, assistant_id: r.target_id,
          sender: 'user', type: r.type, text: r.text, answered: 0, created_at: now() });
      } else if (r.target_type === 'private') {
        insertPrivate({ id: id(), sender: 'wafaa', type: r.type, text: r.text, answered: 0, created_at: now() });
      }
    } catch (e) { console.error('scheduled deliver', e.message); }
    db.prepare('UPDATE scheduled_messages SET sent=1 WHERE id=?').run(r.id);
  }
}
setInterval(deliverScheduled, 10000);
deliverScheduled();

server.listen(PORT, () => console.log(`تطبيق التواصل خدام على http://localhost:${PORT}`));
