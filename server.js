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
`);
// ترحيل آمن لقاعدة موجودة: أعمدة الصوت والرنين في المحادثة الخاصة
{
  const cols = db.prepare('PRAGMA table_info(private_messages)').all().map((c) => c.name);
  if (!cols.includes('type')) db.exec("ALTER TABLE private_messages ADD COLUMN type TEXT NOT NULL DEFAULT 'text'");
  if (!cols.includes('audio_file')) db.exec('ALTER TABLE private_messages ADD COLUMN audio_file TEXT');
  if (!cols.includes('mime')) db.exec('ALTER TABLE private_messages ADD COLUMN mime TEXT');
  if (!cols.includes('duration')) db.exec('ALTER TABLE private_messages ADD COLUMN duration REAL');
}

const id = () => crypto.randomUUID();
const now = () => Date.now();
const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');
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
const privateMsgOut = (m) => ({ id: m.id, sender: m.sender, type: m.type || 'text',
  text: m.text, duration: m.duration ?? null, createdAt: m.created_at,
  audioUrl: (m.type === 'voice' && m.audio_file) ? `/api/private/audio/${m.id}` : null });
function insertPrivate(m) {
  db.prepare(`INSERT INTO private_messages
    (id,sender,text,answered,created_at,type,audio_file,mime,duration) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(m.id, m.sender, m.text || '', m.answered, m.created_at, m.type || 'text',
      m.audio_file || null, m.mime || null, m.duration ?? null);
}
function markPrivateAnswered(answerIds) {
  if (Array.isArray(answerIds)) {
    const upd = db.prepare("UPDATE private_messages SET answered=1 WHERE id=? AND sender='wafaa'");
    for (const aid of answerIds) upd.run(String(aid));
  } else {
    db.prepare("UPDATE private_messages SET answered=1 WHERE sender='wafaa' AND answered=0").run();
  }
}
// حفظ مقطع صوتي خاص: حد الحجم 4MB والمدة دقيقتين
function savePrivateAudio(audioBase64, mime, duration) {
  const buf = Buffer.from(String(audioBase64 || ''), 'base64');
  const dur = Number(duration) || null;
  if (!buf.length || buf.length > 4 * 1024 * 1024) return { error: 'المقطع الصوتي خاوي ولا كبير بزاف' };
  if (dur && dur > 125) return { error: 'المقطع طويل بزاف، أقصى حد دقيقتين' };
  if (mime && !String(mime).startsWith('audio/')) return { error: 'هادا ماشي مقطع صوتي' };
  const mid = id();
  const ext = (mime || '').includes('mp4') || (mime || '').includes('m4a') ? 'm4a'
    : (mime || '').includes('mpeg') || (mime || '').includes('mp3') ? 'mp3'
    : (mime || '').includes('ogg') ? 'ogg' : 'webm';
  const file = `private-${mid}.${ext}`;
  fs.writeFileSync(path.join(DATA_DIR, 'audio', file), buf);
  return { id: mid, audio_file: file, mime: mime || 'audio/webm', duration: dur };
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
const pub = (u) => u && ({ id: u.id, name: u.name, code: u.code });
const getUser = (uid) => db.prepare('SELECT * FROM users WHERE id=?').get(uid);
const isBlocked = (a, b) =>
  !!db.prepare('SELECT 1 FROM blocks WHERE (blocker_id=? AND blocked_id=?) OR (blocker_id=? AND blocked_id=?)').get(a, b, b, a);
function areFriends(a, b) {
  return !!db.prepare(`SELECT 1 FROM friendships WHERE status='accepted'
    AND ((requester_id=? AND addressee_id=?) OR (requester_id=? AND addressee_id=?))`).get(a, b, b, a);
}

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
    sendTo(other, { type: 'presence', userId, online: isOnline(userId) });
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

async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // ['api',...]
  const route = parts.slice(1).join('/');
  try {
    if (route === 'health') return json(res, 200, { ok: true, time: now() });

    if (route === 'profile' && req.method === 'POST') {
      const { name } = await readBody(req);
      const clean = String(name || '').trim().slice(0, 40);
      if (!clean) return json(res, 400, { error: 'خاصك تكتب الاسم' });
      let code; do { code = makeCode(); } while (db.prepare('SELECT 1 FROM users WHERE code=?').get(code));
      const token = crypto.randomBytes(32).toString('hex');
      const user = { id: id(), name: clean, code, token_hash: hash(token), settings: '{}', created_at: now() };
      db.prepare('INSERT INTO users VALUES (?,?,?,?,?,?)')
        .run(user.id, user.name, user.code, user.token_hash, user.settings, user.created_at);
      return json(res, 201, { user: pub(user), token });
    }

    // ---------- محادثة خاصة: جهة Muse (توكن إداري) ----------
    if (route.startsWith('admin/private/')) {
      const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!bearer || !safeEqHex(hash(bearer), PRIVATE_ADMIN_HASH))
        return json(res, 401, { error: 'unauthorized' });
      if (route === 'admin/private/pending' && req.method === 'GET') {
        const rows = db.prepare(
          "SELECT * FROM private_messages WHERE sender='wafaa' AND answered=0 ORDER BY created_at ASC").all();
        return json(res, 200, { pending: rows.map(privateMsgOut) });
      }
      if (route === 'admin/private/messages' && req.method === 'GET') {
        const rows = db.prepare(
          'SELECT * FROM private_messages ORDER BY created_at DESC LIMIT 50').all().reverse();
        return json(res, 200, { messages: rows.map(privateMsgOut) });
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
      return json(res, 404, { error: 'ما كاينش' });
    }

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
        const rows = db.prepare(
          'SELECT * FROM private_messages ORDER BY created_at ASC LIMIT 300').all();
        return json(res, 200, { messages: rows.map(privateMsgOut) });
      }
      if (route === 'private/messages' && req.method === 'POST') {
        const { text } = await readBody(req);
        const clean = String(text || '').trim().slice(0, 2000);
        if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
        const m = { id: id(), sender: 'wafaa', type: 'text', text: clean, answered: 0, created_at: now() };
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
      if (route === 'private/lock' && req.method === 'POST') {
        db.prepare('DELETE FROM private_sessions WHERE token_hash=?')
          .run(hash(String(req.headers['x-private-token'] || '')));
        return json(res, 200, { ok: true });
      }
      return json(res, 404, { error: 'ما كاينش' });
    }
    const mySettings = () => { try { return JSON.parse(me.settings || '{}'); } catch { return {}; } };

    if (route === 'me' && req.method === 'GET')
      return json(res, 200, { user: pub(me), settings: mySettings() });

    if (route === 'me/qr' && req.method === 'GET') {
      const dataUrl = await QRCode.toDataURL(me.code, { width: 420, margin: 2,
        color: { dark: '#8e0e4a', light: '#ffffff' } });
      return json(res, 200, { code: me.code, qr: dataUrl });
    }

    if (route === 'me' && req.method === 'POST') {
      const body = await readBody(req);
      if (body.name !== undefined) {
        const clean = String(body.name).trim().slice(0, 40);
        if (!clean) return json(res, 400, { error: 'الاسم ما يمكنش يكون خاوي' });
        db.prepare('UPDATE users SET name=? WHERE id=?').run(clean, me.id); me.name = clean;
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
        const entry = { friendshipId: f.id, user: pub(other), online: isOnline(otherId) };
        if (f.status === 'accepted') friends.push(entry);
        else if (f.addressee_id === me.id) incoming.push(entry);
        else outgoing.push(entry);
      }
      const blocked = db.prepare('SELECT blocked_id FROM blocks WHERE blocker_id=?').all(me.id)
        .map((r) => pub(getUser(r.blocked_id))).filter(Boolean);
      return json(res, 200, { user: pub(me), settings: mySettings(), friends, incoming, outgoing, blocked });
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

    const msgsMatch = route.match(/^messages\/([\w-]+)$/);
    if (msgsMatch && req.method === 'GET') {
      const otherId = msgsMatch[1];
      if (!areFriends(me.id, otherId)) return json(res, 403, { error: 'خاصكم تكونو أصدقاء' });
      const rows = db.prepare(`SELECT * FROM messages WHERE
        (from_id=? AND to_id=?) OR (from_id=? AND to_id=?) ORDER BY created_at ASC LIMIT 300`)
        .all(me.id, otherId, otherId, me.id);
      return json(res, 200, { messages: rows.map((m) => msgOut(m)) });
    }

    if (route === 'messages' && req.method === 'POST') {
      const { toId, text } = await readBody(req);
      const clean = String(text || '').trim().slice(0, 2000);
      if (!clean) return json(res, 400, { error: 'الرسالة خاوية' });
      if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
        return json(res, 403, { error: 'خاصكم تكونو أصدقاء باش تصيفط' });
      const m = { id: id(), from_id: me.id, to_id: toId, type: 'text', text: clean,
        audio_file: null, mime: null, duration: null, created_at: now() };
      insertMsg(m);
      sendTo(toId, { type: 'message', message: msgOut(m), from: pub(me) });
      return json(res, 201, { message: msgOut(m) });
    }

    if (route === 'voice' && req.method === 'POST') {
      const { toId, audioBase64, mime, duration } = await readBody(req, 6 * 1024 * 1024);
      if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
        return json(res, 403, { error: 'خاصكم تكونو أصدقاء باش تصيفط' });
      const buf = Buffer.from(String(audioBase64 || ''), 'base64');
      if (!buf.length || buf.length > 4 * 1024 * 1024)
        return json(res, 400, { error: 'المقطع الصوتي خاوي ولا كبير بزاف' });
      const mid = id();
      const ext = (mime || '').includes('mp4') ? 'm4a' : (mime || '').includes('ogg') ? 'ogg' : 'webm';
      const file = `${mid}.${ext}`;
      fs.writeFileSync(path.join(DATA_DIR, 'audio', file), buf);
      const m = { id: mid, from_id: me.id, to_id: toId, type: 'voice', text: null,
        audio_file: file, mime: mime || 'audio/webm', duration: Number(duration) || null, created_at: now() };
      insertMsg(m);
      sendTo(toId, { type: 'voice', message: msgOut(m), from: pub(me) });
      return json(res, 201, { message: msgOut(m) });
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
  db.prepare('INSERT INTO messages VALUES (?,?,?,?,?,?,?,?,?)')
    .run(m.id, m.from_id, m.to_id, m.type, m.text, m.audio_file, m.mime, m.duration, m.created_at);
}
function msgOut(m) {
  return { id: m.id, fromId: m.from_id, toId: m.to_id, type: m.type, text: m.text,
    duration: m.duration, createdAt: m.created_at,
    audioUrl: m.type === 'voice' ? `/api/audio/${m.id}` : null };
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
  broadcastPresence(me.id);
  const ping = setInterval(() => { if (ws.readyState === 1) ws.ping(); }, 30000);
  ws.on('close', () => {
    clearInterval(ping);
    sockets.get(me.id)?.delete(ws);
    if (sockets.get(me.id)?.size === 0) sockets.delete(me.id);
    broadcastPresence(me.id);
  });
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    const { type, toId } = msg || {};
    if (!['ring', 'ring-answer', 'ring-decline', 'ring-cancel'].includes(type) || !toId) return;
    if (!areFriends(me.id, toId) || isBlocked(me.id, toId))
      return ws.send(JSON.stringify({ type: 'ring-error', error: 'خاصكم تكونو أصدقاء' }));
    const delivered = sendTo(toId, { type, from: pub(me), at: now() });
    if (type === 'ring')
      ws.send(JSON.stringify({ type: 'ring-status', toId, delivered }));
  });
});

server.listen(PORT, () => console.log(`تطبيق التواصل خدام على http://localhost:${PORT}`));
