const CACHE = 'wafaa-v30';
self.addEventListener('install', (e) => {
  // ما كنبدلوش بوحدنا: كنستناو زر التحديث 🔄 باش المستخدم يختار وقت التبديل
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/index.html', '/style.css', '/platforms.js', '/app.js', '/voicefx.js', '/features.js', '/icon.svg', '/manifest.webmanifest'])));
});
self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  const keys = await caches.keys();
  await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
  await clients.claim();
})()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws') return; // الشبكة دائماً للبيانات
  e.respondWith(fetch(e.request).then((r) => {
    const copy = r.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return r;
  }).catch(() => caches.match(e.request)));
});
