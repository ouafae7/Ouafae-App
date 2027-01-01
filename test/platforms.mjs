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
check('tiktok open url public explore', PLATFORMS.tiktok.open() === 'https://www.tiktok.com/explore');
check('facebook watch url', PLATFORMS.facebook.open() === 'https://www.facebook.com/watch/');
check('instagram explore url', PLATFORMS.instagram.open() === 'https://www.instagram.com/explore/');
check('query trimmed+encoded', PLATFORMS.google.search('  a b&c ') === 'https://www.google.com/search?q=a%20b%26c');

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
for (const key of ['google','youtube','tiktok','facebook','instagram']) {
  check(`section tab ${key}`, html.includes(`data-platform-tab="${key}"`));
  check(`card ${key}`, html.includes(`id="platform-${key}"`) && html.includes(`id="platformSearch-${key}"`));
  check(`search btn ${key}`, html.includes(`data-platform-search="${key}"`));
}
check('platforms tab + nav', html.includes('id="tab-platforms"') && html.includes('data-tab="platforms"'));
check('google quick kinds', ['search','images','videos','news'].every((k) => html.includes(`data-google-kind="${k}"`)));
check('honest tiny labels', ['يوتيوب','تيك توك','فيسبوك','إنستغرام','جوجل'].every((n)=>html.includes(`كيتحل في ${n} ↗`)) && html.includes('قد يطلب تسجيل الدخول') && !html.includes('ما كيخليش الفيديوهات'));
check('platform sections like chats', html.includes('platform-screen') && html.includes('data-platform-tab="youtube"') && app.includes('function showPlatform'));
check('section video areas', ['youtube','tiktok','facebook','instagram'].every((k) => html.includes(`id="platformVideos-${k}"`) && app.includes('loadPlatformVideos')));
check('icon video buttons, no verbose text', !html.includes('شوفي فيديوهات') && ['facebook','youtube','instagram','tiktok'].every((k)=>html.includes(`#icon-${k}`)) && html.includes('#icon-videos') && html.includes('aria-label="فيديوهات فيسبوك'));
check('google page search box', app.includes('خانة جوجل: البحث') && html.includes('id="platformSearch-google"'));
check('voice guide platforms', app.includes('المنصات: جوجل، يوتيوب، تيك توك، فيسبوك، إنستغرام'));
check('sw v22 + platforms cached', sw.includes("wafaa-v22") && sw.includes('/platforms.js'));
check('no games added', !html.includes('ألعاب 🎮'));
check('pages order whatsapp>facebook>tiktok>instagram>google', (() => { const order=['واتساب','فيسبوك','تيك توك','إنستغرام','يوتيوب','جوجل','المساعدون','الإعدادات']; const idx=order.map((n)=>app.indexOf(`name:'${n}'`)); return idx.every((v,i)=>v>=0&&(i===0||v>idx[i-1])); })());
check('page tabs + dots + swipe', html.includes('id="pageTabs"') && html.includes('id="pageDots"') && app.includes('touchstart') && app.includes('showPage'));
check('voice announces page', app.includes('صفحة ${pg.name}'));
check('facebook page add friend icon', html.includes('aria-label="زيدي صديق"') && html.includes('#icon-facebook'));
check('youtube page tab icon', html.includes('data-page="4"') && html.includes('data-speak="يوتيوب"') && html.includes('#icon-youtube'));
check('whatsapp page heading icon', html.includes('#icon-whatsapp'));
check('reels snap full-screen css', readFileSync(new URL('../public/style.css', import.meta.url),'utf8').includes('scroll-snap-type:y mandatory'));
check('reels side actions', app.includes('data-pvlike') && app.includes('data-pvcomment') && app.includes('data-pvshare') && app.includes('data-pvsave'));
check('facebook page reels', html.includes('fbReels') && app.includes('fbReels'));
check('reels autoplay observer', app.includes('IntersectionObserver') && app.includes('root: area'));
check('statuses card restored', html.includes('id="statusStrip"'));
check('per-page composers', html.includes('data-page-post="instagram"') && html.includes('data-page-video="youtube"'));
check('recognizable icons all platforms', ['whatsapp','facebook','tiktok','instagram','youtube','google','videos'].every((k)=>html.includes(`id="icon-${k}"`) && html.includes(`href="#icon-${k}"`)));
check('icon-only tabs, names in aria/speak', ['واتساب','فيسبوك','تيك توك','إنستغرام','يوتيوب','جوجل'].every((n)=>html.includes(`data-speak="${n}"`) && !html.includes('</svg>'+n)));
check('favorites icon only', html.includes('data-speak="المفضلة">⭐</h2>'));
check('long-press speaks icon name', app.includes('data-speak') && app.includes('longPressTimer'));
check('pages horizontal vs videos vertical', app.includes('Math.abs(dx) < Math.abs(dy) * 2')
  && readFileSync(new URL('../public/style.css', import.meta.url),'utf8').includes('touch-action:pan-y'));
const css = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
check('each page own color', ['whatsapp','facebook','tiktok','instagram','youtube','google','assistants','settings'].every((k)=>css.includes(`body.page-theme-${k}{`) && app.includes(`theme:'${k}'`)));
check('facebook blue, tiktok black, youtube red, whatsapp green', css.includes('body.page-theme-facebook{--bg:#e7f0fe') && css.includes('--primary:#1877f2') && css.includes('body.page-theme-tiktok{--bg:#000000') && css.includes('body.page-theme-youtube{') && css.includes('--primary:#e62117') && css.includes('body.page-theme-whatsapp{') && css.includes('--primary:#128c4a'));
check('instagram gradient + google multicolor', css.includes('linear-gradient(45deg,#feda75,#fa7e1e,#d62976,#962fbf,#4f5bd5)') && css.includes('#4285f4') && css.includes('#ea4335'));
check('page theme applied on flip', app.includes('applyPageTheme') && app.includes('page-theme-'));
console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);

