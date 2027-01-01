// روابط البحث في المنصات الخارجية — كيتحلو في الموقع/التطبيق ديال كل منصة
(function (root) {
  const enc = (q) => encodeURIComponent(String(q || '').trim());
  const PLATFORMS = {
    google: {
      name: 'جوجل', icon: '🔍',
      search: (q) => 'https://www.google.com/search?q=' + enc(q),
      images: (q) => 'https://www.google.com/search?tbm=isch&q=' + enc(q),
      videos: (q) => 'https://www.google.com/search?tbm=vid&q=' + enc(q),
      news: (q) => 'https://www.google.com/search?tbm=nws&q=' + enc(q),
    },
    youtube: {
      name: 'يوتيوب', icon: '▶️',
      search: (q) => 'https://www.youtube.com/results?search_query=' + enc(q),
      open: () => 'https://www.youtube.com/',
    },
    tiktok: {
      name: 'تيك توك', icon: '🎵',
      search: (q) => 'https://www.tiktok.com/search?q=' + enc(q),
      open: () => 'https://www.tiktok.com/explore',
    },
    facebook: {
      name: 'فيسبوك', icon: '👍',
      search: (q) => 'https://www.facebook.com/search/videos/?q=' + enc(q),
      open: () => 'https://www.facebook.com/watch/',
    },
    instagram: {
      name: 'إنستغرام', icon: '📸',
      search: (q) => 'https://www.instagram.com/explore/search/keyword/?q=' + enc(q),
      open: () => 'https://www.instagram.com/explore/',
    },
  };
  root.PLATFORMS = PLATFORMS;
  if (typeof module !== 'undefined' && module.exports) module.exports = PLATFORMS;
})(typeof window !== 'undefined' ? window : globalThis);
