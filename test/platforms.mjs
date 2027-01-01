// اختبار خانات المنصات: جوجل/تيك توك/فيسبوك/إنستغرام
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const PLATFORMS = require('../public/platforms.js');
let failures = 0;
const check = (name, cond) => { console.log((cond ? '✅' : '❌') + ' ' + name); if (!cond) failures++; };
const q = 'وصفة كسكس مغربي';
const enc = encodeURIComponent(q);
check('google search url', PLATFORMS.google.search(q) === 'https://www.google.com/search?q=' + enc);
check('google images url', PLATFORMS.google.images(q) === 'https://www.google.com/search?tbm=isch&q=' + enc);
check('google videos url', PLATFORMS.google.videos(q) === 'https://www.google.com/search?tbm=vid&q=' + enc);
check('google news url', PLATFORMS.google.news(q) === 'https://www.google.com/search?tbm=nws&q=' + enc);
check('youtube search url', PLATFORMS.youtube.search(q) === 'https://www.youtube.com/results?search_query=' + enc);
check('tiktok search url', PLATFORMS.tiktok.search(q) === 'https://www.tiktok.com/search?q=' + enc);
check('facebook videos search url', PLATFORMS.facebook.search(q) === 'https://www.facebook.com/search/videos/?q=' + enc);
check('instagram search url', PLATFORMS.instagram.search(q) === 'https://www.instagram.com/explore/search/keyword/?q=' + enc);
check('tiktok open url', PLATFORMS.tiktok.open() === 'https://www.tiktok.com/');
check('facebook watch url', PLATFORMS.facebook.open() === 'https://www.facebook.com/watch/');
check('instagram reels url', PLATFORMS.instagram.open() === 'https://www.instagram.com/reels/');
check('query trimmed+encoded', PLATFORMS.google.search('  a b&c ') === 'https://www.google.com/search?q=a%20b%26c');

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
for (const key of ['google','youtube','tiktok','facebook','instagram']) {
  check(`tile ${key}`, html.includes(`data-platform-tile="${key}"`));
  check(`card ${key}`, html.includes(`id="platform-${key}"`) && html.includes(`id="platformSearch-${key}"`));
  check(`search btn ${key}`, html.includes(`data-platform-search="${key}"`));
}
check('platforms tab + nav', html.includes('id="tab-platforms"') && html.includes('data-tab="platforms"'));
check('google quick kinds', ['search','images','videos','news'].every((k) => html.includes(`data-google-kind="${k}"`)));
check('honest labels', html.includes('كيتحلو في يوتيوب') && html.includes('كيتحلو في تيك توك') && html.includes('كيتحلو في فيسبوك') && html.includes('كيتحلو في إنستغرام') && html.includes('ما كيخليش الفيديوهات ديالو يبانو داخل تطبيق آخر'));
check('platform sections like chats', html.includes('platform-screen') && html.includes('data-platform-tab="youtube"') && app.includes('function showPlatform'));
check('section video areas', ['youtube','tiktok','facebook','instagram'].every((k) => html.includes(`id="platformVideos-${k}"`) && app.includes('loadPlatformVideos')));
check('big platform buttons', html.includes('شوفي فيديوهات فيسبوك') && html.includes('شوفي فيديوهات يوتيوب') && html.includes('شوفي فيديوهات إنستغرام') && html.includes('شوفي فيديوهات تيك توك'));
check('google tile opens search box', app.includes('خانة جوجل: البحث') && app.includes('platformSearch-google'));
check('voice guide platforms', app.includes('المنصات: جوجل، يوتيوب، تيك توك، فيسبوك، إنستغرام'));
check('sw v13 + platforms cached', sw.includes("wafaa-v13") && sw.includes('/platforms.js'));
check('no games added', !html.includes('ألعاب 🎮'));
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
