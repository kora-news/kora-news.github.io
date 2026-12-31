#!/usr/bin/env node
// Kora News static site generator - zero dependencies.
// Reads posts/*.md (YAML-ish frontmatter + markdown), writes dist/.
// Add a post: drop a new .md file in posts/ and an image in assets/img/, push.
const fs = require('fs');
const path = require('path');
const { buildClubs } = require('./clubs');
const { buildPlayers } = require('./players');
const { buildHistoricalPlayers } = require('./historical-players');
const { buildFixtures } = require('./fixtures');

const ROOT = path.join(__dirname, '..');
const POSTS_DIR = path.join(ROOT, 'posts');
const DIST = path.join(ROOT, 'dist');
const SITE_NAME = 'كورة نيوز';
const SITE_NAME_LATIN = 'KORA NEWS';
const SITE_TAGLINE = 'أخبار الكورة العالمية - أول بأول';
const FB_PAGE = 'https://www.facebook.com/61550609084848/';
const SITE_DESC = 'كورة نيوز - أخبار الكرة العالمية أول بأول';
const BASE_URL = (process.env.SITE_URL || 'https://kora-news.github.io').replace(/\/$/, '');
if (!/^https:\/\/[^/]+(?:\/[^?#]*)?$/.test(BASE_URL)) throw new Error('SITE_URL must be an absolute HTTPS site URL');

// ---------- frontmatter + markdown ----------
function parsePost(file) {
  const raw = fs.readFileSync(file, 'utf8');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error('Bad frontmatter: ' + file);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-z_]+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].trim();
  }
  if (!meta.title || !meta.slug || !meta.date) throw new Error('Missing required fields in ' + file);
  meta.body = m[2].trim();
  return meta;
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s) {
  s = esc(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  return s;
}

function mdToHtml(md) {
  const blocks = md.split(/\n{2,}/);
  let html = '';
  for (const b of blocks) {
    const t = b.trim();
    if (!t) continue;
    if (t.startsWith('## ')) html += '<h2>' + inline(t.slice(3)) + '</h2>\n';
    else if (t.startsWith('### ')) html += '<h3>' + inline(t.slice(4)) + '</h3>\n';
    else if (/^(-|\*) /.test(t)) {
      html += '<ul>\n' + t.split('\n').map(l => '  <li>' + inline(l.replace(/^(-|\*) /, '')) + '</li>').join('\n') + '\n</ul>\n';
    } else {
      html += '<p>' + t.split('\n').map(inline).join('<br>') + '</p>\n';
    }
  }
  return html;
}

// ---------- shared chrome ----------
const LOGO_SVG = `<svg class="logo-ball" viewBox="0 0 48 48" aria-hidden="true"><defs><linearGradient id="kg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f7e6b4"/><stop offset="1" stop-color="#ba8a30"/></linearGradient><clipPath id="kc"><circle cx="24" cy="24" r="22"/></clipPath></defs><circle cx="24" cy="24" r="22" fill="url(#kg)"/><g clip-path="url(#kc)"><path d="M24.0 15.9 L31.7 21.5 L28.8 30.6 L19.2 30.6 L16.3 21.5 Z" fill="#0a0908"/><path d="M30.8 9.0 L26.1 15.5 L18.5 13.0 L18.5 5.0 L26.1 2.6 Z" fill="#0a0908"/><path d="M40.3 25.9 L32.7 23.4 L32.7 15.4 L40.3 12.9 L45.0 19.4 Z" fill="#0a0908"/><path d="M27.3 40.1 L27.3 32.1 L34.9 29.6 L39.6 36.1 L34.9 42.6 Z" fill="#0a0908"/><path d="M9.7 32.1 L17.3 29.6 L22.0 36.1 L17.3 42.6 L9.7 40.1 Z" fill="#0a0908"/><path d="M11.9 12.9 L16.6 19.4 L11.9 25.9 L4.3 23.4 L4.3 15.4 Z" fill="#0a0908"/></g></svg>`;

function imageDimensions(filename) {
  const b = fs.readFileSync(path.join(ROOT, 'assets', 'img', filename));
  if (b.subarray(1, 4).toString() === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') {
    const type = b.subarray(12, 16).toString();
    if (type === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (type === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (type === 'VP8L') { const bits = b.readUInt32LE(21); return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]; }
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i < b.length) {
      if (b[i++] !== 0xff) continue;
      let marker = b[i++];
      while (marker === 0xff) marker = b[i++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      const length = b.readUInt16BE(i);
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)) return [b.readUInt16BE(i + 5), b.readUInt16BE(i + 3)];
      i += length;
    }
  }
  throw new Error('Cannot determine article hero dimensions: ' + filename);
}
function socialImage(p) {
  const filename = p.social_image || p.image;
  const [width, height] = imageDimensions(filename);
  const url = BASE_URL + '/assets/img/' + filename.split('/').map(encodeURIComponent).join('/');
  const mime = /\.png$/i.test(filename) ? 'image/png' : /\.webp$/i.test(filename) ? 'image/webp' : 'image/jpeg';
  return `<meta property="og:image" content="${esc(url)}">
<meta property="og:image:secure_url" content="${esc(url)}">
<meta property="og:image:type" content="${mime}">
<meta property="og:image:width" content="${width}">
<meta property="og:image:height" content="${height}">
<meta property="og:image:alt" content="${esc(p.title)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${esc(url)}">
<meta name="twitter:image:alt" content="${esc(p.title)}">`;
}
function head(title, desc, rel, canon, social = '') {
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="${social ? 'article' : 'website'}">
${social}
${canon !== undefined && BASE_URL ? `<link rel="canonical" href="${BASE_URL}/${canon}">\n<meta property="og:url" content="${BASE_URL}/${canon}">` : ''}
<link rel="icon" type="image/svg+xml" href="${rel}assets/img/logo.svg">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Tajawal:wght@300;400;500;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="${rel}assets/style.css">
<script async src="https://www.googletagmanager.com/gtag/js?id=G-7FD4GLYDSV"></script>
<script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-7FD4GLYDSV');</script>
</head>
<body>`;
}

function header(rel, active) {
  const a = (id, href, label) => `<a href="${rel}${href}"${active === id ? ' class="active"' : ''}>${label}</a>`;
  return `<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="${BASE_URL}/">
      <img class="brand-logo" src="${rel}assets/img/kora-news-wordmark.png" alt="${SITE_NAME_LATIN} - ${SITE_NAME}" width="271" height="30">
      <span class="brand-text"><small>${SITE_TAGLINE}</small></span>
    </a>
    <nav class="main-nav">
      <a href="${BASE_URL}/"${active === 'home' ? ' class="active"' : ''}>الرئيسية</a>
      ${a('matches', 'matches.html', 'المباريات والترتيب')}
      ${a('clubs', 'clubs.html', 'الأندية')}
      ${a('about', 'about.html', 'عن الموقع')}
      ${a('contact', 'contact.html', 'اتصل بنا')}
      <a href="${FB_PAGE}" target="_blank" rel="noopener" class="nav-fb">تابعنا على فيسبوك</a>
    </nav>
  </div>
</header>`;
}

function footer(rel) {
  return `<footer class="site-footer">
  <div class="container">
    <div class="footer-brand">${LOGO_SVG}<span>${SITE_NAME} <small>${SITE_NAME_LATIN}</small></span></div>
    <p>${SITE_DESC}</p>
    <a class="fb-link" href="${FB_PAGE}" target="_blank" rel="noopener">صفحتنا على فيسبوك</a>
    <p><a href="${BASE_URL}/about.html">عن الموقع</a> · <a href="${BASE_URL}/contact.html">اتصل بنا</a> · <a href="${BASE_URL}/privacy.html">سياسة الخصوصية / Privacy Policy</a></p>
    <p class="copy">© ${new Date().getFullYear()} ${SITE_NAME} - جميع الحقوق محفوظة</p>
  </div>
</footer>
</body>
</html>`;
}

function websiteJsonLd() {
  if (!BASE_URL) return '';
  return '<script type="application/ld+json">' + JSON.stringify({
    '@context': 'https://schema.org', '@type': 'WebSite', name: SITE_NAME, alternateName: SITE_NAME_LATIN,
    url: BASE_URL + '/', inLanguage: 'ar', sameAs: [FB_PAGE]
  }) + '</script>';
}

function articleJsonLd(p) {
  if (!BASE_URL) return '';
  return '<script type="application/ld+json">' + JSON.stringify({
    '@context': 'https://schema.org', '@type': 'NewsArticle', headline: p.title,
    description: p.excerpt || '', datePublished: p.date, inLanguage: 'ar',
    mainEntityOfPage: BASE_URL + '/posts/' + p.slug + '.html',
    image: [BASE_URL + '/assets/img/' + p.image],
    author: { '@type': 'Organization', name: SITE_NAME, url: BASE_URL + '/' },
    publisher: { '@type': 'Organization', name: SITE_NAME, url: BASE_URL + '/' }
  }) + '</script>';
}

function fmtDate(iso) {
  const d = new Date(iso);
  return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Cairo' }).format(d);
}

function card(p, rel, featured) {
  return `<article class="card${featured ? ' featured' : ''}" data-news-card data-category="${esc(p.category||'أخبار')}" data-search="${esc([p.title,p.excerpt,p.body.split(/## (?:المصادر|الصورة)/)[0],...(p.entities||[]).flatMap(e=>e.aliases)].join(' '))}">
  <a href="${rel}posts/${p.slug}.html">
    <div class="card-img"><img src="${rel}assets/img/${p.image}" alt="${esc(p.title)}" loading="${featured ? 'eager' : 'lazy'}"></div>
    <div class="card-body">
      <span class="badge">${esc(p.category || 'أخبار')}</span>
      <h3>${esc(p.title)}</h3>
      <p>${esc(p.excerpt || '')}</p>
      <time datetime="${p.date}">${fmtDate(p.date)}</time>
    </div>
  </a>
</article>`;
}

// ---------- build ----------
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(path.join(DIST, 'posts'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'assets', 'img'), { recursive: true });

const posts = fs.readdirSync(POSTS_DIR).filter(f => f.endsWith('.md'))
  .map(f => parsePost(path.join(POSTS_DIR, f)))
  .filter(p => {
    // A post without usable hero/social art would crash the whole build, so skip
    // that one post with a loud warning and keep building the rest of the site.
    if (!p.image) {
      console.warn('WARNING: skipping post ' + (p.slug || '(no slug)') + ' - missing frontmatter: image');
      return false;
    }
    if (!p.social_image) console.warn('WARNING: post ' + p.slug + ' has no social_image, falling back to image');
    const missingFiles = [...new Set([p.image, p.social_image].filter(Boolean))].filter(f => !fs.existsSync(path.join(ROOT, 'assets', 'img', f)));
    if (missingFiles.length) {
      console.warn('WARNING: skipping post ' + (p.slug || '(no slug)') + ' - image file not found: assets/img/' + missingFiles.join(', assets/img/'));
      return false;
    }
    return true;
  })
  .sort((a, b) => new Date(b.date) - new Date(a.date));

if (!posts.length) throw new Error('No posts found in posts/');
const news=require('./news').createNews(ROOT,posts,esc,fmtDate);

// copy assets
for (const f of fs.readdirSync(path.join(ROOT, 'assets', 'img'))) {
  fs.copyFileSync(path.join(ROOT, 'assets', 'img', f), path.join(DIST, 'assets', 'img', f));
}
fs.copyFileSync(path.join(ROOT, 'assets', 'style.css'), path.join(DIST, 'assets', 'style.css'));
for (const file of ['clubs.css','clubs.js']) fs.copyFileSync(path.join(ROOT,'assets',file), path.join(DIST,'assets',file));

// home (paginated: newest PER_PAGE on page 1, older pages under /page/N.html)
const PER_PAGE = 36;
const homePages = [];
for (let i = 0; i < posts.length; i += PER_PAGE) homePages.push(posts.slice(i, i + PER_PAGE));
const totalHomePages = homePages.length;
const paginationPages = homePages.slice(1).map((_, i) => 'page/' + (i + 2) + '.html');
const homeHref = (n, rel) => n === 1 ? rel + 'index.html' : rel + 'page/' + n + '.html';
const pagerHTML = (pageNo, rel) => `<nav class="pager" aria-label="صفحات الأخبار">${pageNo > 1 ? `<a class="pager-prev" href="${homeHref(pageNo - 1, rel)}" rel="prev">الصفحة السابقة</a>` : ''}${Array.from({ length: totalHomePages }, (_, i) => i + 1).map(n => n === pageNo ? `<span class="pager-current" aria-current="page">${n}</span>` : `<a href="${homeHref(n, rel)}">${n}</a>`).join('')}${pageNo < totalHomePages ? `<a class="pager-next" href="${homeHref(pageNo + 1, rel)}" rel="next">الصفحة التالية</a>` : ''}</nav>`;
const homeCategories = [...new Set(posts.map(p => p.category || 'أخبار'))];
function renderHome(items, pageNo, rel, canon) {
  const [first, ...rest] = items;
  const title = pageNo === 1 ? SITE_NAME + ' | أخبار الكرة العالمية' : SITE_NAME + ' | أرشيف الأخبار - صفحة ' + pageNo;
  const desc = pageNo === 1 ? SITE_DESC : 'أرشيف أخبار كورة نيوز، صفحة ' + pageNo + ' من ' + totalHomePages + ': أخبار الكرة العالمية بنتائجها ومصادرها.';
  const archiveHint = totalHomePages > 1 ? `<p class="search-hint">البحث بيفلتر الأخبار المعروضة في الصفحة دي. الأخبار الأقدم في <a href="${homeHref(2, rel)}">صفحات الأرشيف</a>.</p>` : '';
  return head(title, desc, rel, canon) + websiteJsonLd() + header(rel, 'home') + `
<main class="container">
  <section class="news-search" aria-label="البحث في الأخبار"><h1>أخبار كورة نيوز</h1><label for="news-query">ابحث عن خبر أو نادٍ أو لاعب</label><input id="news-query" type="search" placeholder="مثال: ريال مدريد، كورتوا، انتقالات" autocomplete="off"><label for="news-category">نوع الأخبار</label><select id="news-category"><option value="">كل الأخبار</option>${homeCategories.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select><p id="news-count" role="status" aria-live="polite">${items.length} خبرًا</p><p id="news-empty" hidden>لا توجد أخبار مطابقة. جرّب اسمًا آخر أو اختر كل الأخبار.</p>${archiveHint}<noscript>البحث يحتاج JavaScript؛ الأخبار المعروضة كلها متاحة أدناه وفي صفحات الأرشيف.</noscript></section>
  <section class="hero">
    <span class="hero-kicker">${pageNo === 1 ? 'آخر الأخبار' : 'أرشيف الأخبار'}</span>
    ${card(first, rel, true)}
  </section>
  <section class="grid">
    ${rest.map(p => card(p, rel, false)).join('\n    ')}
  </section>
  ${pagerHTML(pageNo, rel)}
</main>
` + '<script src="' + rel + 'assets/news-search.js" defer></script>' + footer(rel);
}
fs.mkdirSync(path.join(DIST, 'page'), { recursive: true });
homePages.forEach((items, i) => {
  const n = i + 1;
  const rel = n === 1 ? '' : '../';
  const canon = n === 1 ? '' : 'page/' + n + '.html';
  fs.writeFileSync(path.join(DIST, n === 1 ? 'index.html' : path.join('page', n + '.html')), renderHome(items, n, rel, canon));
});
fs.copyFileSync(path.join(ROOT,'assets/news-search.js'),path.join(DIST,'assets/news-search.js'));
fs.cpSync(path.join(ROOT,'assets/video'),path.join(DIST,'assets/video'),{recursive:true});
if (fs.existsSync(path.join(ROOT,'agency'))) fs.cpSync(path.join(ROOT,'agency'),path.join(DIST,'agency'),{recursive:true});
if (fs.existsSync(path.join(ROOT,'apps'))) fs.cpSync(path.join(ROOT,'apps'),path.join(DIST,'apps'),{recursive:true});

// post pages
for (const p of posts) {
  const rel = '../';
  const relatedSlugs = (p.related || '').split(',').map(x => x.trim()).filter(Boolean);
  for (const slug of relatedSlugs) {
    if (slug === p.slug || !posts.some(x => x.slug === slug)) throw new Error('Invalid related article: ' + slug);
  }
  const preferred = relatedSlugs.map(slug => posts.find(x => x.slug === slug && x.slug !== p.slug)).filter(Boolean);
  const others = news.related(p,preferred);
  const html = head(p.title + ' | ' + SITE_NAME, p.excerpt || SITE_DESC, rel, `posts/${p.slug}.html`, socialImage(p)) + articleJsonLd(p) + header(rel, '') + `
<main class="container">
  <article class="post">
    <header class="post-head">
      <span class="badge">${esc(p.category || 'أخبار')}</span>
      <h1>${esc(p.title)}</h1>
      <div class="post-meta">
        <time datetime="${p.date}">${fmtDate(p.date)}</time>
        ${p.facebook ? `<a class="fb-source" href="${p.facebook}" target="_blank" rel="noopener">المصدر على فيسبوك</a>` : ''}
      </div>
    </header>
    <figure class="post-img"><img src="${rel}assets/img/${p.image}" alt="${esc(p.title)}"></figure>
    <div class="post-body">
${mdToHtml(p.body)}    </div>
  </article>
  ${news.entityLinks(p,rel)}
  ${others.length ? `<aside class="related"><h2>اقرأ أيضًا</h2><div class="grid small">${others.map(o => card(o, rel, false)).join('')}</div></aside>` : ''}
</main>
` + footer(rel);
  fs.writeFileSync(path.join(DIST, 'posts', p.slug + '.html'), html);
}

// about
const about = head('عن الموقع | ' + SITE_NAME, SITE_DESC, '', 'about.html') + header('', 'about') + `
<main class="container">
  <article class="post about">
    <h1>عن ${SITE_NAME}</h1>
    <div class="post-body">
      <p><strong>${SITE_NAME} (${SITE_NAME_LATIN})</strong> موقع إخباري رياضي عربي متخصص في أخبار كرة القدم العالمية: الدوريات الأوروبية الكبرى، وميركاتو الانتقالات أول بأول.</p>
      <p>انطلق المشروع من صفحتنا على فيسبوك، حيث ننشر الأخبار والإحصائيات والتشكيلات الرسمية لحظة بلحظة. تابعونا هناك:</p>
      <p><a class="fb-source" href="${FB_PAGE}" target="_blank" rel="noopener">صفحة Kora News على فيسبوك</a></p>
    </div>
  </article>
</main>
` + footer('');
fs.writeFileSync(path.join(DIST, 'about.html'), about);

// contact
const contact = head('اتصل بنا | Contact | ' + SITE_NAME, 'تواصل مع فريق كورة نيوز لإرسال تصحيح أو ملاحظة أو اقتراح عبر صفحتنا على فيسبوك. Contact Kora News.', '', 'contact.html') + header('', 'contact') + `
<main class="container">
  <article class="post about" lang="ar" dir="rtl">
    <h1>اتصل بنا</h1>
    <div class="post-body">
      <p>يسعدنا أن نسمع منك: تصحيح خبر، ملاحظة على مقال، اقتراح، أو طلب إزالة صورة أو محتوى.</p>
      <h2>كيف تتواصل معنا</h2>
      <p>أسرع طريق هو رسالة على صفحتنا الرسمية على فيسبوك:</p>
      <p><a class="fb-source" href="${FB_PAGE}" target="_blank" rel="noopener">راسلنا على صفحة Kora News على فيسبوك</a></p>
      <h2>التصحيحات</h2>
      <p>نذكر المصدر في كل مقال. إذا وجدت معلومة غير دقيقة، أرسل لنا رابط المقال وما تراه خطأ مع المصدر إن وجد، وسنراجعه ونصحح المقال إذا ثبت الخطأ.</p>
      <h2>حقوق الصور والمحتوى</h2>
      <p>إذا كنت صاحب حقوق في صورة أو نص ظهر على الموقع وتريد إزالته أو تعديل نسبته، راسلنا مع رابط الصفحة وسنرد ونتصرف في أقرب وقت.</p>
    </div>
  </article>
  <article class="post about" lang="en" dir="ltr" style="text-align:left">
    <h1>Contact us</h1>
    <div class="post-body">
      <p>To report a correction, send feedback, or ask us to remove a photo or text, message us on the <a href="${FB_PAGE}" target="_blank" rel="noopener">Kora News Facebook page</a>. Please include the article link and the source for any correction. We review every message and fix errors we can confirm.</p>
    </div>
  </article>
</main>
` + footer('');
fs.writeFileSync(path.join(DIST, 'contact.html'), contact);

// privacy
const privacy = head('سياسة الخصوصية | Privacy Policy | ' + SITE_NAME, 'سياسة الخصوصية لموقع كورة نيوز: لا حسابات ولا بيانات شخصية. Privacy policy for Kora News.', '', 'privacy.html') + header('', 'privacy') + `
<main class="container">
  <article class="post about" lang="ar" dir="rtl">
    <h1>سياسة الخصوصية</h1>
    <div class="post-body">
      <p>آخر تحديث: 7 ديسمبر 2026.</p>
      <p>${SITE_NAME} موقع أخبار كرة قدم. نحن لا نطلب منك أي بيانات شخصية ولا نجمعها عمدا.</p>
      <h2>ما الذي نجمعه</h2>
      <ul>
        <li>لا توجد حسابات أو تسجيل دخول أو نماذج اشتراك أو تعليقات على الموقع.</li>
        <li>نستخدم Google Analytics 4 عشان نعرف عدد الزوار والصفحات اللي بتتقرأ والزائر جاي منين. الأداة بتحفظ ملفات تعريف ارتباط (كوكيز) على جهازك وتبعت بيانات استخدام مجهولة الهوية لجوجل. مفيش إعلانات ولا بيع بيانات ولا ربط البيانات بأي حساب أو اسم.</li>
        <li>الموقع مستضاف على GitHub Pages، وقد تسجل الاستضافة بيانات تقنية قياسية مثل عنوان الشبكة (IP) ونوع المتصفح ووقت الزيارة. هذه السجلات عند الجهة المستضيفة وليست لدينا، وتخضع لسياسة GitHub.</li>
        <li>تُحمّل صفحاتنا خط Tajawal من Google Fonts، فقد يستقبل هذا المزود عنوان الشبكة لزائر الموقع لتحميل الخط.</li>
      </ul>
      <h2>الروابط الخارجية</h2>
      <p>تحتوي المقالات على روابط لمصادر خارجية وصفحتنا على فيسبوك. هذه المواقع لها سياسات خصوصية مستقلة لا نتحكم فيها.</p>
      <h2>التواصل وحذف البيانات</h2>
      <p>لا نحتفظ ببيانات شخصية عنك على الموقع، فلا يوجد ما نحذفه عادة. إذا راسلتنا عبر <a href="${FB_PAGE}" target="_blank" rel="noopener">صفحة Kora News على فيسبوك</a> وطلبت حذف رسالتك أو أي بيانات متعلقة بك لدينا، سنحذفها عند الطلب. لحذف بيانات تخص فيسبوك نفسه، استخدم إعدادات حسابك على فيسبوك.</p>
      <p>قد نحدّث هذه السياسة، ويظهر تاريخ آخر تحديث أعلاه.</p>
    </div>
  </article>
  <article class="post about" lang="en" dir="ltr" style="text-align:left">
    <h1>Privacy Policy</h1>
    <div class="post-body">
      <p>Last updated: 7 December 2026.</p>
      <p>${SITE_NAME_LATIN} is a football news website. We do not ask for personal data and do not collect it on purpose.</p>
      <h2>What we collect</h2>
      <ul>
        <li>The site has no accounts, sign-in, subscription forms or comments.</li>
        <li>We use Google Analytics 4 to see how many people visit, which pages they read and where they come from. It sets its own cookies on your device and sends anonymous usage data to Google. We run no advertising, we sell no data, and we do not link this data to any account or name.</li>
        <li>The site is hosted on GitHub Pages. The host may record standard technical logs such as IP address, browser type and visit time. Those logs are kept by the host, not by us, and fall under GitHub's policy.</li>
        <li>Our pages load the Tajawal font from Google Fonts, so that provider may receive a visitor's IP address to serve the font.</li>
      </ul>
      <h2>External links</h2>
      <p>Articles link to outside sources and to our Facebook page. Those sites have their own privacy policies that we do not control.</p>
      <h2>Contact and data deletion</h2>
      <p>We hold no personal data about you on this site, so there is normally nothing to delete. If you message us through the <a href="${FB_PAGE}" target="_blank" rel="noopener">Kora News Facebook page</a> and ask us to delete your message or any data we hold about you, we will delete it on request. To delete data held by Facebook itself, use your Facebook account settings.</p>
      <p>We may update this policy. The date above shows the latest update.</p>
    </div>
  </article>
</main>
` + footer('');
fs.writeFileSync(path.join(DIST, 'privacy.html'), privacy);

// 404
const nf = head('الصفحة غير موجودة | ' + SITE_NAME, SITE_DESC, '') + header('', '') + `
<main class="container"><article class="post about"><h1>الصفحة غير موجودة</h1><div class="post-body"><p>الرابط الذي تحاول الوصول إليه غير موجود. <a href="${BASE_URL}/">العودة للرئيسية</a></p></div></article></main>
` + footer('');
fs.writeFileSync(path.join(DIST, '404.html'), nf);

// Club reference section shares navigation and identity with the news site.
const playerPages = buildPlayers({root:ROOT,dist:DIST,head,header,footer,esc,fmtDate,news});
playerPages.push(...buildHistoricalPlayers({root:ROOT,dist:DIST,head,header,footer,esc,fmtDate,news}));
const clubPages = buildClubs({root:ROOT,dist:DIST,head,header,footer,esc,fmtDate,news});

const fixturePages=buildFixtures({root:ROOT,dist:DIST,head,header,footer,esc});

// Latest-news block on the clubs index: an indexed page that links every new story.
{
  const clubsFile = path.join(DIST, 'clubs.html');
  const latest = posts.slice(0, 30);
  const block = `<section class="news-connections" aria-labelledby="latest-news-heading"><h2 id="latest-news-heading">أحدث الأخبار</h2><ul class="linked-news">${latest.map(p => `<li><a href="posts/${esc(p.slug)}.html">${esc(p.title)}</a><time datetime="${esc(p.date)}">${fmtDate(p.date)}</time></li>`).join('')}</ul><p class="news-hint">أحدث ${latest.length} خبرًا على الموقع بترتيب النشر.</p></section>`;
  const html = fs.readFileSync(clubsFile, 'utf8');
  if (!html.includes('latest-news-heading')) fs.writeFileSync(clubsFile, html.replace('</main>', block + '</main>'));
}

// feed.xml + sitemap.xml + robots.txt
const base = BASE_URL;
const feed = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel><title>${SITE_NAME}</title><link>${base}</link><description>${SITE_DESC}</description>
${posts.map(p => `<item><title>${esc(p.title)}</title><link>${base}/posts/${p.slug}.html</link><pubDate>${new Date(p.date).toUTCString()}</pubDate><description>${esc(p.excerpt || '')}</description></item>`).join('\n')}
</channel></rss>`;
fs.writeFileSync(path.join(DIST, 'feed.xml'), feed);
const smWrap = body => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>`;
const smUrl = (url, lastmod) => `<url><loc>${base}/${url}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}</url>`;
const day = d => new Date(d).toISOString().replace(/\.\d{3}Z$/, '+00:00');
const smFiles = [];
const addSm = (name, body, lastmod) => { fs.writeFileSync(path.join(DIST, name), smWrap(body)); smFiles.push([name, lastmod]); };
const postsLast = posts.map(p => day(p.date)).sort().pop();
addSm('sitemap-pages.xml', ['', 'about.html', 'contact.html', 'privacy.html', ...paginationPages, ...clubPages, ...fixturePages].map(u => smUrl(u)).join('\n'));
addSm('sitemap-posts.xml', posts.map(p => smUrl('posts/' + p.slug + '.html', day(p.date))).join('\n'), postsLast);
for (let i = 0; i * 500 < playerPages.length; i++) addSm('sitemap-players-' + (i + 1) + '.xml', playerPages.slice(i * 500, i * 500 + 500).map(u => smUrl(u)).join('\n'));
fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${smFiles.map(([n, lm]) => `<sitemap><loc>${base}/${n}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ''}</sitemap>`).join('\n')}
</sitemapindex>`);
fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`);
// flat 20-URL sitemap of the most important stories (fetch test / fallback)
const topSlugs = ['man-city-958-page-ruling','man-city-420m-five-signings-after-draft-verdict','atletico-madrid-5-6-real-betis-ezzalzouli','yamal-hamstring-injury-barcelona-statement-out-until-after-break','alaves-beat-real-madrid-bernabeu-bellingham-sent-off','chelsea-3-0-liverpool-full-time','barcelona-4-1-celta-vigo-gavi-gordon-raphinha','barcelona-atletico-madrid-2-1-raphinha-yamal','man-city-leeds-2-0-haaland-178th-goal','man-united-3-1-coventry-pochettino-first-win','toulouse-0-2-psg-torres-mayulu-red-card','marseille-1-0-nice-hojbjerg-90-4','frosinone-4-4-inter-rimonta-esposito','liverpool-sunderland-2-1-barcola-late-winner','newcastle-man-united-2-1-harvey-barnes-brace','napoli-lecce-1-0-geubbels-allegri-crisis','bayern-1-0-paderborn-olise-ulreich','kimmich-ban-bayern-appeal-hearing-december-10','brentford-1-1-man-city-thiago-88','villa-palace-3-3-weekend-results-dec5'];
const topPosts = topSlugs.map(s => posts.find(p => p.slug === s)).filter(Boolean);
fs.writeFileSync(path.join(DIST, 'sitemap-top.xml'), smWrap(topPosts.map(p => smUrl('posts/' + p.slug + '.html', day(p.date))).join('\n')));
// tiny flat sitemap: 40 newest articles only (fetch test for Search Console)
const latestPosts = [...posts].sort((a,b)=> new Date(b.date)-new Date(a.date)).slice(0,40);
fs.writeFileSync(path.join(DIST, 'sitemap-latest.xml'), smWrap(latestPosts.map(p => `<url><loc>${base}/posts/${p.slug}.html</loc></url>`).join('\n')));
fs.writeFileSync(path.join(DIST, 'googled832250a486ad6bd.html'), 'google-site-verification: googled832250a486ad6bd.html\n');

console.log('Built', posts.length, 'posts ->', DIST);
