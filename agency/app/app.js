/* كورة نيوز · الاستوديو — PWA shell
   ممنوع أي توكن أو سر في الملف ده. الأرقام بتتقرأ من ../data.json اللي الجوب بيكتبه،
   والصور/الريلز بتتبعت من جهاز المستخدم عن طريق قائمة المشاركة — مفيش أي رفع على سيرفر. */
'use strict';

const WA_NUMBER  = '16508702892';         // رقم واتساب الاستوديو (اللي بيستقبل البوستات)
const LIVE_DATA  = 'https://kora-news.github.io/agency/data.json';
const DATA_URL   = location.protocol === 'file:' ? LIVE_DATA : '../data.json';
const LS_DATA    = 'kn-studio:data';
const LS_DRAFT   = 'kn-studio:draft';
const STALE_MIN  = 45;                    // بعد كده بنقول إن البيانات ممكن تكون قديمة
const SNAP       = (typeof window !== 'undefined' && window.__KN_SNAPSHOT__) || null; // نسخة مدمجة في تطبيق الأندرويد
const MAX_FILES  = 3;                     // أقصى عدد ملفات في البوست
const MAX_BYTES  = 16 * 1024 * 1024;      // 16 ميجا للملف
const PUBLISH_URL = 'https://kora-news-publisher.ww8m3a.workers.dev/publish'; // Worker النشر المباشر (مفيش أي سر هنا)
const REWRITE_URL = PUBLISH_URL.replace(/\/publish$/, '/rewrite');   // نفس الـ Worker، إعادة صياغة بـ Workers AI
const MEDIA_URL   = PUBLISH_URL.replace(/\/publish$/, '/media');    // رفع صورة/فيديو من الموبايل
const DATA_API    = PUBLISH_URL.replace(/\/publish$/, '/data');     // أرقام الصفحة (محتاجة مفتاح النشر)
const INBOX_URL   = PUBLISH_URL.replace(/\/publish$/, '/inbox');    // التعليقات والمحادثات
const REPLY_URL   = PUBLISH_URL.replace(/\/publish$/, '/reply');    // الرد على تعليق أو رسالة

/* ---------------- timeout لكل الطلبات ---------------- */
const T_READ  = 15000;   // أرقام / صندوق الوارد
const T_WRITE = 45000;   // نشر / إعادة صياغة / رفع / رد
const MSG_TIMEOUT = 'السيرفر ماردّش في الوقت المتوقع. جرّب تاني.';
const MSG_PUB_UNSURE = 'مش متأكد إن البوست اتنشر. افتح الصفحة قبل ما تعيد المحاولة.';
const MSG_REPLY_UNSURE = 'مش متأكد إن الرد اتبعت. افتح الصفحة قبل ما تعيد المحاولة.';
function isTimeout(e) { return !!(e && e.isTimeout); }
async function tfetch(url, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const res = await fetch(url, Object.assign({}, opts || {}, { signal: ctl.signal }));
    const raw = await res.text();   // الـ timer شغال لحد ما الجسم يوصل كله
    return { ok: res.ok, status: res.status, text: async () => raw, json: async () => JSON.parse(raw) };
  } catch (e) {
    if (e && e.name === 'AbortError') { const t = new Error('TIMEOUT'); t.isTimeout = true; throw t; }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
function showRetry(id, on, fn) {
  const row = $('#' + id);
  if (!row) return;
  row.hidden = !on;
  const b = row.querySelector('button');
  if (b) b.onclick = on ? () => { row.hidden = true; fn(); } : null;
}
const LS_PUBKEY  = 'kn-studio:publish-key';           // كود النشر بيتحفظ على الجهاز بس

const $  = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));

const nf = new Intl.NumberFormat('ar-EG-u-nu-latn');
const num = (v) => (v == null || isNaN(v)) ? '—' : nf.format(v);

function timeAr(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  return d.toLocaleString('ar-EG-u-nu-latn', {
    timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'
  });
}
function ago(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return '';
  const m = Math.round((Date.now() - d.getTime()) / 60000);
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.round(m / 60);
  if (h < 24) return `قبل ${h} ساعة`;
  const dd = Math.round(h / 24);
  return dd === 1 ? 'امبارح' : `قبل ${dd} أيام`;
}
function clock(ms) {
  return new Date(ms).toLocaleTimeString('ar-EG-u-nu-latn', {
    timeZone: 'Africa/Cairo', hour: 'numeric', minute: '2-digit'
  });
}
function fmtSize(b) {
  if (b < 1024) return b + ' بايت';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' ك.ب';
  return (b / (1024 * 1024)).toFixed(1) + ' ميجا';
}

/* ---------------- state ---------------- */
let DATA = null;
let lastOkAt = 0;
let mode = 'rephrase';
let attachments = [];   // { file, url, kind }

/* ---------------- data ---------------- */
async function loadData(manual) {
  const btn = $('#refreshBtn');
  btn.classList.add('spin');
  const key = getPubKey();
  try {
    if (!key) throw new Error('NO_KEY');
    showRetry('dataRetry', false);
    const res = await tfetch(DATA_API, { headers: { 'x-publish-key': key }, cache: 'no-store' }, T_READ);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const json = await res.json();
    DATA = (json && json.data && (json.data.page || json.data.metrics)) ? json.data : json;
    lastOkAt = Date.now();
    try { localStorage.setItem(LS_DATA, JSON.stringify(DATA)); } catch (e) {}
    render();
    if (manual) toast('اتحدثت · ' + clock(lastOkAt));
  } catch (err) {
    if (isTimeout(err)) {
      const cachedT = localStorage.getItem(LS_DATA);
      if (cachedT) { try { DATA = JSON.parse(cachedT); render(); } catch (e) {} }
      else if (SNAP) { DATA = SNAP; render(); }
      else { $('#kpiGrid').innerHTML = ''; }
      setStatus(MSG_TIMEOUT, 'err');
      showBanner(MSG_TIMEOUT + (DATA ? ' الأرقام اللي تحت محفوظة من قبل.' : ''), true);
      showRetry('dataRetry', true, () => loadData(true));
      return;
    }
    const msg = err && err.message ? err.message : '';
    const noKey = msg === 'NO_KEY';
    const badKey = msg === 'HTTP 401' || msg === 'HTTP 403';
    const cached = localStorage.getItem(LS_DATA);
    if (noKey) {
      if (cached) {
        try { DATA = JSON.parse(cached); render(); } catch (e) {}
        setStatus('حط كود النشر عشان تشوف أرقام الصفحة — دي آخر أرقام محفوظة.', 'old');
      } else if (SNAP) {
        DATA = SNAP; render();
        setStatus('حط كود النشر عشان تشوف أرقام الصفحة — دي أرقام محفوظة من وقت التثبيت.', 'old');
      } else {
        setStatus('حط كود النشر في شاشة «بوست جديد» عشان تشوف أرقام الصفحة.', 'old');
        $('#kpiGrid').innerHTML = '';
      }
      showBanner('أرقام الصفحة بقت محتاجة كود النشر. حطه مرة واحدة في شاشة «بوست جديد» وهو بيتحفظ على الجهاز.', true);
      return;
    }
    if (badKey) {
      if (cached) {
        try { DATA = JSON.parse(cached); render(); } catch (e) {}
      }
      setStatus('كود النشر غلط أو انتهى — اضغط «تحديث» بعد ما تحطه من جديد.', 'err');
      showBanner('السيرفر رفض الكود. اضغط «تغيير» في شاشة «بوست جديد» وحط الكود الصح.', true);
      return;
    }
    if (cached) {
      try { DATA = JSON.parse(cached); render(); } catch (e) {}
      setStatus('مفيش اتصال — دي آخر أرقام محفوظة' + (lastOkAt ? ' · ' + clock(lastOkAt) : '') + '.', 'old');
      showBanner('الطلب على السيرفر فشل. الأرقام اللي تحت محفوظة على الجهاز من آخر مرة اتصلت.', false);
    } else if (SNAP) {
      DATA = SNAP; render();
      setStatus('مفيش اتصال — دي أرقام محفوظة من وقت التثبيت.', 'old');
      showBanner('مش قادر أوصل للسيرفر. الأرقام دي من آخر نسخة محفوظة على الجهاز.', false);
    } else {
      setStatus('مش قادر أحمّل الأرقام.', 'err');
      showBanner('اتأكد من النت وجرب زر التحديث.', true);
      $('#kpiGrid').innerHTML = '';
    }
  } finally {
    btn.classList.remove('spin');
  }
}

function setStatus(text, cls) {
  const el = $('#status');
  el.className = 'status' + (cls ? ' is-' + cls : '');
  $('#statusText').textContent = text;
}
function showBanner(text, isErr) {
  const b = $('#staleBanner');
  b.textContent = text;
  b.className = 'banner' + (isErr ? ' err' : '');
  b.hidden = false;
}

/* ---------------- render ---------------- */
const ICONS = {
  users: '<path d="M16 19v-1.5a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4V19M9.5 9.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6M21 19v-1.5a4 4 0 0 0-3-3.8M16.5 4.2a3 3 0 0 1 0 5.6"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5zM3 13l9 5 9-5"/>',
  heart: '<path d="M12 20s-7.5-4.6-7.5-9.4A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7.5 3C19.5 15.4 12 20 12 20z"/>',
  comment: '<path d="M20 12a8 8 0 0 1-8 8H5l-1.5 1.5V12a8 8 0 0 1 8-8h.5a8 8 0 0 1 8 8z"/>',
  chat: '<path d="M4 5h16v11H9l-5 4V5z"/>'
};

function render() {
  const d = DATA || {};
  const page = d.page || {};
  const m = d.metrics || {};
  const notes = d.metric_notes || {};
  const followers = page.followers != null ? page.followers : d.followers;

  /* status line */
  const upd = d.updated_at ? new Date(d.updated_at) : null;
  if (upd && !isNaN(upd)) {
    const mins = Math.round((Date.now() - upd.getTime()) / 60000);
    const fresh = mins <= STALE_MIN;
    setStatus(`آخر تحديث ${ago(d.updated_at)} · ${timeAr(d.updated_at)}`, fresh ? '' : 'old');
    if (fresh) {
      $('#staleBanner').hidden = true;
    } else {
      showBanner(`البيانات من ${Math.round(mins / 60)} ساعة تقريبًا. الجوب بيكتب كل ٣٠ دقيقة — اضغط التحديث.`, false);
    }
  }

  /* KPIs */
  const items = [
    { label: 'المتابعين', icon: 'users', v: followers, note: 'إجمالي متابعي الصفحة', cls: 'is-gold' },
    { label: 'الوصول', icon: 'eye', v: m.reach, note: notes.reach || 'مستخدمين فريدين', cls: 'is-blue' },
    { label: 'مرات الظهور', icon: 'layers', v: m.impressions, note: notes.impressions || '', cls: '' },
    { label: 'التفاعل', icon: 'heart', v: m.engagement, note: notes.engagement || '', cls: 'is-red' },
    { label: 'التعليقات', icon: 'comment', v: m.comments, note: notes.comments || '', cls: '' },
    { label: 'محادثات ماسنجر', icon: 'chat', v: m.messages, note: notes.messages || '', cls: 'is-blue' }
  ];
  $('#kpiGrid').innerHTML = items.map(it => `
    <div class="kpi ${it.cls}">
      <div class="k-label"><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[it.icon]}</svg>${it.label}</div>
      <div class="k-value">${num(it.v)}</div>
      <div class="k-note">${esc(it.note)}</div>
    </div>`).join('');

  /* extra chips */
  const chips = [];
  if (m.reel_views != null) chips.push(`<span class="chip">مشاهدات الفيديو <b>${num(m.reel_views)}</b></span>`);
  if (m.page_views != null) chips.push(`<span class="chip">زيارات الصفحة <b>${num(m.page_views)}</b></span>`);
  if (d.window) chips.push(`<span class="chip">${esc(d.window)}</span>`);
  $('#chips').innerHTML = chips.join('');

  /* 7-day bars */
  const daily = Array.isArray(d.daily) ? d.daily : [];
  const bars = $('#bars');
  if (daily.length) {
    const max = Math.max(1, ...daily.map(x => x.reach || 0));
    bars.innerHTML = daily.map((x, i) => {
      const v = x.reach || 0;
      const h = Math.max(6, Math.round(v / max * 52));
      const day = (x.date || '').slice(8) + '/' + (x.date || '').slice(5, 7);
      return `<div class="b ${i === daily.length - 1 ? 'today' : ''}"><b>${num(v)}</b><i style="height:${h}px"></i><span>${day}</span></div>`;
    }).join('');
    const sum = daily.reduce((a, x) => a + (x.reach || 0), 0);
    $('#reachSum').textContent = 'إجمالي ' + num(sum);
  } else {
    bars.innerHTML = '<span class="mut small">مفيش بيانات يومية</span>';
    $('#reachSum').textContent = '';
  }

  /* posts */
  const posts = Array.isArray(d.posts) ? d.posts.slice(0, 5) : [];
  $('#postsList').innerHTML = posts.length ? posts.map(p => {
    const isReel = /\/reel\//.test(p.url || '');
    return `<li>
      <span class="badge ${isReel ? 'reel' : ''}">${isReel ? 'ريل' : 'بوست'}</span>
      <span class="txt"><span class="title">${isReel ? 'ريل على الصفحة' : 'بوست على الصفحة'}</span>
        <span class="when">${timeAr(p.created)} · ${ago(p.created)}</span></span>
      <a class="open" href="${esc(p.url)}" target="_blank" rel="noopener">افتح</a>
    </li>`;
  }).join('') : '<li class="empty">مفيش بوستات في البيانات</li>';

  /* reels */
  const reels = Array.isArray(d.reels) ? d.reels : [];
  $('#reelsList').innerHTML = reels.length ? reels.map(r => {
    const url = /^https?:/.test(r.url || '') ? r.url : 'https://www.facebook.com' + (r.url || '');
    return `<li>
      <span class="txt"><span class="title">${esc(r.title || 'ريل')}</span>
        <span class="when">${timeAr(r.created_time)} · ${ago(r.created_time)}</span></span>
      <a class="open" href="${esc(url)}" target="_blank" rel="noopener">شوف</a>
    </li>`;
  }).join('') : '<li class="empty">مفيش ريلز في البيانات</li>';

  /* footer */
  $('#foot').textContent = (d.source || 'Graph API') + ' · أي رقم مش ظاهر مش صفر.';
}

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/* ---------------- compose ---------------- */
const PREFIX = {
  rephrase: 'أعد صياغة البوست ده وتجيبه لي للموافقة:\n\n',
  asis: 'انشر البوست ده زي ما هو (بعد موافقتي):\n\n'
};
const HINTS = {
  rephrase: 'هبعت النص على واتساب، وأعيد صياغته، وأرجعهولك توافق عليه قبل النشر.',
  asis: 'هيتبعت زي ما هو، وأرجعهولك للموافقة قبل النشر.'
};

function composeText() {
  return PREFIX[mode] + $('#draft').value.trim();
}

function nativeShareAvailable() {
  if (window.KNShare && typeof window.KNShare.sharePicked === 'function') return true;
  return !!(navigator.canShare && navigator.share);
}

function canShareFiles(files) {
  try { return !!(navigator.canShare && navigator.canShare({ files })); } catch (e) { return false; }
}

function syncSend() {
  const text = $('#draft').value.trim();
  $('#counter').textContent = num($('#draft').value.length) + ' حرف';

  const btn = $('#sendBtn');
  const ready = !!(text || attachments.length);
  btn.classList.toggle('is-off', !ready);
  if (ready) btn.removeAttribute('aria-disabled');
  else btn.setAttribute('aria-disabled', 'true');

  const note = $('#shareNote');
  if (attachments.length && !nativeShareAvailable()) {
    note.hidden = false;
    note.textContent = 'واتساب من المتصفح بياخد الكلام بس. لما الشات يفتح، اضغط 📎 وارفع الملف من عندك.';
  } else {
    note.hidden = true;
  }

  syncPublish();
}

function renderFiles() {
  const ul = $('#fileList');
  ul.innerHTML = attachments.map((a, i) => `
    <li class="file">
      <span class="thumb">${a.kind === 'video'
        ? `<video src="${a.url}" muted playsinline preload="metadata"></video>`
        : `<img src="${a.url}" alt="">`}</span>
      <span class="fmeta"><span class="fname">${esc(a.file.name)}</span>
        <span class="fsize">${fmtSize(a.file.size)} · ${a.kind === 'video' ? 'ريل' : 'صورة'}</span></span>
      <button type="button" class="rm" data-i="${i}" aria-label="امسح الملف">✕</button>
    </li>`).join('');
  ul.querySelectorAll('.rm').forEach(b => b.addEventListener('click', () => removeFile(+b.dataset.i)));
  $('#limitNote').hidden = attachments.length >= MAX_FILES;
}

function addFiles(list) {
  let problem = '';
  for (const f of list) {
    if (attachments.length >= MAX_FILES) { problem = 'الحد ' + num(MAX_FILES) + ' ملفات'; break; }
    const kind = (f.type || '').startsWith('video/') ? 'video' : (f.type || '').startsWith('image/') ? 'image' : '';
    if (!kind) { problem = 'النوع ده مش مدعوم — صور وفيديو بس'; continue; }
    if (f.size > MAX_BYTES) { problem = f.name + ' أكبر من ١٦ ميجا'; continue; }
    attachments.push({ file: f, url: URL.createObjectURL(f), kind });
  }
  renderFiles();
  syncSend();
  if (problem) toast(problem);
}

function removeFile(i) {
  const a = attachments[i];
  if (!a) return;
  try { URL.revokeObjectURL(a.url); } catch (e) {}
  attachments.splice(i, 1);
  renderFiles();
  syncSend();
}

async function sendPost() {
  const text = $('#draft').value.trim();
  const msg = composeText();
  const files = attachments.map(a => a.file);
  if (!text && !files.length) return;

  /* 1) تطبيق الأندرويد: المشاركة بتتم من جوه التطبيق */
  if (files.length && window.KNShare && typeof window.KNShare.sharePicked === 'function') {
    try {
      if (window.KNShare.sharePicked(msg)) { toast('اختار واتساب من قائمة المشاركة'); return; }
    } catch (e) {}
  }

  /* 2) Web Share API (كروم أندرويد / سفاري) */
  if (files.length && canShareFiles(files)) {
    try {
      await navigator.share({ files, text: msg });
      toast('اختار واتساب من قائمة المشاركة');
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }

  /* 3) الاحتياطي: واتساب بالكلام + تنبيه إن الملف يترفع من الشات */
  if (files.length) $('#shareNote').hidden = false;
  window.location.href = 'https://wa.me/' + WA_NUMBER + '?text=' + encodeURIComponent(msg);
}

/* ---------------- النشر المباشر على الصفحة ---------------- */
let publishing = false;
let rewriting = false;

function getPubKey() {
  try { return localStorage.getItem(LS_PUBKEY) || ''; } catch (e) { return ''; }
}
function setPubKey(v) {
  try {
    if (v) localStorage.setItem(LS_PUBKEY, v);
    else localStorage.removeItem(LS_PUBKEY);
  } catch (e) {}
  renderKeyState();
  syncPublish();
  syncMedia();
  if (v && typeof loadData === 'function') loadData(false);
}
function renderKeyState() {
  const row = $('#pubKeyRow');
  const state = $('#pubKeyState');
  const has = !!getPubKey();
  if (row) row.hidden = has;
  if (state) {
    state.innerHTML = has
      ? 'الكود محفوظ على الجهاز · <button type="button" class="link-btn" id="pubKeyChange">تغيير</button>'
      : 'لسه محتاج كود النشر';
    const ch = $('#pubKeyChange');
    if (ch) ch.addEventListener('click', () => {
      setPubKey('');
      const i = $('#pubKey');
      if (i) { i.value = ''; i.focus(); }
    });
  }
}

function pubStatus(text, kind, link) {
  const el = $('#pubStatus');
  if (!el) return;
  if (!text) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.className = 'pub-status' + (kind ? ' is-' + kind : '');
  el.innerHTML = esc(text) +
    (link ? ' · <a href="' + esc(link) + '" target="_blank" rel="noopener">افتح البوست</a>' : '');
}

function pubLabel() {
  const el = $('#pubBtnLabel');
  if (el) el.textContent = mode === 'rephrase' ? 'أعد صياغته' : 'انشر على الصفحة';
}

function syncPublish() {
  const btn = $('#publishBtn');
  if (!btn) return;
  pubLabel();
  const ready = !publishing && !rewriting && !!getPubKey() && !!$('#draft').value.trim();
  btn.classList.toggle('is-off', !ready);
  if (ready) btn.removeAttribute('aria-disabled');
  else btn.setAttribute('aria-disabled', 'true');
}

async function publishText(text) {
  const key = getPubKey();
  const img = (($('#pubImage') && $('#pubImage').value) || '').trim();
  if (!text) return toast('مفيش نص ينشر');
  if (!key) { const i = $('#pubKey'); if (i) i.focus(); return toast('حط كود النشر الأول'); }
  if (attachments.length && !img) return toast('الصور من الجهاز مش بتترفع مباشرة — حط رابط صورة أو ابعتها على واتساب');
  if (publishing) return;

  publishing = true;
  syncPublish();
  pubStatus('بيتنشر على الصفحة…', 'busy');

  try {
    const body = img ? { key: key, text: text, image_url: img } : { key: key, text: text };
    showRetry('pubRetry', false);
    const res = await tfetch(PUBLISH_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }, T_WRITE);
    let data = {};
    try { data = await res.json(); } catch (e) {}

    if (res.status === 401) {
      pubStatus('كود النشر غلط — اضغط «تغيير» وحط الكود الصح.', 'err');
      return;
    }
    if (!res.ok || !data.ok) {
      pubStatus('فشل النشر: ' + (data.message || data.error || ('HTTP ' + res.status)), 'err');
      return;
    }
    pubStatus('اتنشر على الصفحة', 'ok', data.post_url);
    toast('اتنشر على الصفحة');
  } catch (err) {
    if (isTimeout(err)) {
      pubStatus(MSG_PUB_UNSURE, 'err');
      showRetry('pubRetry', true, () => publishText(text));
      return;
    }
    pubStatus('فشل النشر: مش قادر أوصل للسيرفر' + (err && err.message ? ' (' + err.message + ')' : ''), 'err');
  } finally {
    publishing = false;
    syncPublish();
  }
}

function publishNow() {
  const text = $('#draft').value.trim();
  if (!text) return toast('اكتب النص الأول');
  return publishText(text);
}

async function rewriteNow() {
  const text = $('#draft').value.trim();
  const key = getPubKey();
  if (!text) return toast('اكتب النص الأول');
  if (!key) { const i = $('#pubKey'); if (i) i.focus(); return toast('حط كود النشر الأول'); }
  if (rewriting || publishing) return;

  rewriting = true;
  syncPublish();
  pubStatus('بيعيد الصياغة… ثواني', 'busy');

  try {
    showRetry('pubRetry', false);
    const res = await tfetch(REWRITE_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: key, text: text })
    }, T_WRITE);
    let data = {};
    try { data = await res.json(); } catch (e) {}

    if (res.status === 401) {
      pubStatus('كود النشر غلط — اضغط «تغيير» وحط الكود الصح.', 'err');
      return;
    }
    if (!res.ok || !data.ok || !data.text) {
      pubStatus('فشلت إعادة الصياغة: ' + (data.message || data.error || ('HTTP ' + res.status)), 'err');
      return;
    }
    $('#rwText').value = data.text;
    $('#rwWrap').hidden = false;
    pubStatus('النسخة الجديدة جاهزة — عدّلها لو عايز وبعدين انشرها.', 'ok');
    const w = $('#rwWrap');
    if (w && w.scrollIntoView) w.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch (err) {
    if (isTimeout(err)) {
      pubStatus(MSG_TIMEOUT, 'err');
      showRetry('pubRetry', true, () => rewriteNow());
      return;
    }
    pubStatus('فشلت إعادة الصياغة: مش قادر أوصل للسيرفر' + (err && err.message ? ' (' + err.message + ')' : ''), 'err');
  } finally {
    rewriting = false;
    syncPublish();
  }
}

function resetRewrite() {
  const w = $('#rwWrap');
  if (w) w.hidden = true;
  const t = $('#rwText');
  if (t) t.value = '';
  pubStatus('');
}

/* ---------------- نشر صورة أو فيديو من الموبايل ---------------- */
const MAX_IMG_BYTES = 10 * 1024 * 1024;    // 10 ميجا للصورة (حد الـ Worker)
const MAX_VID_BYTES = 25 * 1024 * 1024;    // 25 ميجا للفيديو
let mediaFile = null, mediaObjectUrl = null, mediaPublishing = false;

function pmStatus(text, kind, link) {
  const el = $('#pmStatus');
  if (!el) return;
  if (!text) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.className = 'pub-status' + (kind ? ' is-' + kind : '');
  el.innerHTML = esc(text) +
    (link ? ' · <a href="' + esc(link) + '" target="_blank" rel="noopener">افتح البوست</a>' : '');
}

function syncMedia() {
  const btn = $('#pmPublish');
  if (!btn) return;
  const ready = !mediaPublishing && !!mediaFile && !!getPubKey();
  btn.classList.toggle('is-off', !ready);
  if (ready) btn.removeAttribute('aria-disabled');
  else btn.setAttribute('aria-disabled', 'true');
}

function renderMedia() {
  const prev = $('#pmPreview');
  if (!prev) return;
  if (!mediaFile) {
    prev.hidden = true;
    const t = $('#pmThumb'); if (t) t.innerHTML = '';
    syncMedia();
    return;
  }
  const isVid = (mediaFile.type || '').startsWith('video/');
  const thumb = $('#pmThumb');
  if (thumb) {
    thumb.innerHTML = isVid
      ? '<video src="' + mediaObjectUrl + '" muted playsinline preload="metadata"></video>'
      : '<img src="' + mediaObjectUrl + '" alt="">';
  }
  const name = $('#pmName'); if (name) name.textContent = mediaFile.name;
  const info = $('#pmInfo');
  if (info) info.textContent = fmtSize(mediaFile.size) + ' · ' + (isVid ? 'فيديو' : 'صورة');
  prev.hidden = false;
  syncMedia();
}

function setMedia(file) {
  if (!file) return;
  if (!/^(image|video)\//.test(file.type || '')) return toast('صور وفيديو بس');
  const isVid = (file.type || '').startsWith('video/');
  const limit = isVid ? MAX_VID_BYTES : MAX_IMG_BYTES;
  if (file.size > limit) return toast(isVid ? 'الفيديو أكبر من ٢٥ ميجا — قصّره أو اختار فيديو أصغر' : 'الصورة أكبر من ١٠ ميجا — صغّرها أو اختار صورة أصغر');
  clearMedia(true);
  mediaFile = file;
  mediaObjectUrl = URL.createObjectURL(file);
  const cap = $('#pmCaption');
  if (cap && !cap.value.trim()) {
    const d = $('#draft');
    if (d && d.value.trim()) cap.value = d.value.trim();
  }
  pmStatus('');
  renderMedia();
}

function clearMedia(silent) {
  if (mediaObjectUrl) { try { URL.revokeObjectURL(mediaObjectUrl); } catch (e) {} }
  mediaObjectUrl = null;
  mediaFile = null;
  const inp = $('#pmFile');
  if (inp) inp.value = '';
  if (!silent) { pmStatus(''); renderMedia(); }
}

async function publishMedia() {
  if (!mediaFile) return toast('اختار صورة أو فيديو الأول');
  const key = getPubKey();
  if (!key) { const i = $('#pubKey'); if (i) i.focus(); return toast('حط كود النشر الأول'); }
  if (mediaPublishing) return;

  const caption = (($('#pmCaption') && $('#pmCaption').value) || '').trim();
  const kind = (mediaFile.type || '').startsWith('video/') ? 'video' : 'photo';
  const file = mediaFile;

  mediaPublishing = true;
  syncMedia();
  pmStatus('بيرفع الملف وينشر… ممكن ياخد شوية', 'busy');

  try {
    const fd = new FormData();
    fd.append('file', file, file.name);
    fd.append('caption', caption);
    fd.append('kind', kind);

    showRetry('pmRetry', false);
    const res = await tfetch(MEDIA_URL, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + key },
      body: fd
    }, T_WRITE);

    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch (e) {}
    const msg = data.message || data.error || data.detail ||
      (raw && raw.length < 300 ? raw : '') || ('HTTP ' + res.status);

    if (res.status === 401 || res.status === 403) {
      pmStatus('كود النشر غلط — اضغط «تغيير» وحط الكود الصح.', 'err');
      return;
    }
    if (!res.ok || !data.ok) {
      pmStatus('فشل النشر: ' + msg, 'err');
      return;
    }
    const link = data.post_url || data.url || data.permalink || data.link || '';
    pmStatus('اتنشر على الصفحة', 'ok', link);
    toast('اتنشر على الصفحة');
  } catch (err) {
    if (isTimeout(err)) {
      pmStatus(MSG_PUB_UNSURE, 'err');
      showRetry('pmRetry', true, () => publishMedia());
      return;
    }
    pmStatus('فشل النشر: مش قادر أوصل للسيرفر' + (err && err.message ? ' (' + err.message + ')' : ''), 'err');
  } finally {
    mediaPublishing = false;
    syncMedia();
  }
}

/* ---------------- الرسايل والتعليقات ---------------- */
let inboxKind = 'comments';   // comments | conversations
let inbox = null;
let inboxBusy = false;
let replyOpen = null;         // { type, id }
let replying = false;

function agoText(t) {
  const ms = Date.parse(t || '');
  if (!ms) return '';
  const d = Date.now() - ms;
  if (d < 60000) return 'دلوقتي';
  const m = Math.round(d / 60000);
  if (m < 60) return 'قبل ' + num(m) + ' دقيقة';
  const h = Math.round(m / 60);
  if (h < 24) return 'قبل ' + num(h) + ' ساعة';
  const days = Math.round(h / 24);
  if (days < 30) return 'قبل ' + num(days) + ' يوم';
  return clock(ms);
}

function inboxSay(text, cls) {
  const el = $('#inboxStatus');
  if (!el) return;
  el.className = 'status' + (cls ? ' is-' + cls : '');
  $('#inboxStatusText').textContent = text;
}

function inboxBanner(text) {
  const b = $('#inboxBanner');
  if (!b) return;
  if (!text) { b.hidden = true; b.textContent = ''; return; }
  b.className = 'banner err';
  b.textContent = text;
  b.hidden = false;
}

function inboxItems() {
  if (!inbox) return [];
  return inboxKind === 'comments' ? (inbox.comments || []) : (inbox.conversations || []);
}

function renderInbox() {
  const list = $('#inboxList');
  if (!list) return;
  const items = inboxItems();
  const cc = $('#ibCountC'), cm = $('#ibCountM');
  if (cc) cc.textContent = inbox && inbox.comments ? '(' + num(inbox.comments.length) + ')' : '';
  if (cm) cm.textContent = inbox && inbox.conversations ? '(' + num(inbox.conversations.length) + ')' : '';
  $$('.ib-tab').forEach(t => {
    const on = t.dataset.kind === inboxKind;
    t.classList.toggle('is-on', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });

  if (!inbox) { list.innerHTML = ''; return; }
  if (!items.length) {
    list.innerHTML = '<li class="ib-empty">مفيش حاجة هنا دلوقتي.</li>';
    return;
  }

  list.innerHTML = items.map((it) => {
    const type = inboxKind === 'comments' ? 'comment' : 'message';
    const name = inboxKind === 'comments' ? (it.from_name || 'متابع') : (it.name || 'محادثة');
    const text = inboxKind === 'comments' ? (it.message || '') : (it.last_message || '');
    const when = inboxKind === 'comments' ? it.created_time : it.updated_time;
    const unread = inboxKind === 'conversations' && it.unread;
    const open = replyOpen && replyOpen.type === type && replyOpen.id === it.id;
    return '<li class="ib-item' + (unread ? ' is-unread' : '') + '">' +
      '<div class="ib-head"><span class="ib-name">' + esc(name) + '</span>' +
      '<span class="ib-time mut small">' + esc(agoText(when)) + '</span></div>' +
      '<p class="ib-text">' + esc(text) + '</p>' +
      (inboxKind === 'comments' && it.permalink_url
        ? '<a class="ib-link" href="' + esc(it.permalink_url) + '" target="_blank" rel="noopener">افتح البوست</a>' : '') +
      (open
        ? '<div class="ib-reply">' +
            '<textarea class="ib-input" id="ibText" rows="3" placeholder="اكتب الرد…" aria-label="نص الرد"></textarea>' +
            '<div class="ib-actions">' +
              '<button type="button" class="btn-pub' + (replying ? ' is-off' : '') + '" id="ibSend">' +
                (replying ? 'بيبعت…' : 'ابعت الرد') + '</button>' +
              '<button type="button" class="link-btn" id="ibCancel">إلغاء</button>' +
            '</div>' +
            '<p class="pub-status" id="ibStatus" hidden></p>' +
          '</div>'
        : '<button type="button" class="ib-reply-btn" data-type="' + type + '" data-id="' + esc(it.id) + '">رد</button>') +
      '</li>';
  }).join('');

  list.querySelectorAll('.ib-reply-btn').forEach(b => b.addEventListener('click', () => openReply(b.dataset.type, b.dataset.id)));
  const cancel = $('#ibCancel');
  if (cancel) cancel.addEventListener('click', () => { replyOpen = null; replying = false; renderInbox(); });
  const send = $('#ibSend');
  if (send) send.addEventListener('click', sendReply);
  const box = $('#ibText');
  if (box) {
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendReply(); }
    });
  }
}

function openReply(type, id) {
  replyOpen = { type: type, id: id };
  replying = false;
  renderInbox();
  const box = $('#ibText');
  if (box) {
    box.focus();
    if (box.scrollIntoView) box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function ibStatus(text, cls) {
  const el = $('#ibStatus');
  if (!el) return;
  if (!text) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.className = 'pub-status' + (cls ? ' is-' + cls : '');
  el.textContent = text;
}

async function sendReply() {
  const box = $('#ibText');
  const text = ((box && box.value) || '').trim();
  if (!text) return toast('اكتب الرد الأول');
  const key = getPubKey();
  if (!key) return toast('حط كود النشر الأول');
  if (!replyOpen || replying) return;

  const target = replyOpen;
  replying = true;
  const btn = $('#ibSend');
  if (btn) { btn.classList.add('is-off'); btn.textContent = 'بيبعت…'; }
  ibStatus('بيبعت الرد…', 'busy');

  try {
    const res = await tfetch(REPLY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify({ type: target.type, id: target.id, text: text })
    }, T_WRITE);
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch (e) {}
    const msg = data.message || data.error || (raw && raw.length < 300 ? raw : '') || ('HTTP ' + res.status);

    if (res.status === 401 || res.status === 403) {
      ibStatus('كود النشر غلط — اضغط «تغيير» في «بوست جديد» وحط الكود الصح.', 'err');
      return;
    }
    if (!res.ok || !data.ok) {
      ibStatus('فشل الرد: ' + msg, 'err');
      return;
    }
    ibStatus('اتبعت الرد', 'ok');
    toast('اتبعت الرد');
    if (inbox) {
      const arr = target.type === 'comment' ? inbox.comments : inbox.conversations;
      if (arr) inbox = Object.assign({}, inbox, target.type === 'comment'
        ? { comments: arr.filter(x => x.id !== target.id) }
        : { conversations: arr.filter(x => x.id !== target.id) });
    }
    replyOpen = null;
    setTimeout(() => { renderInbox(); }, 900);
  } catch (err) {
    if (isTimeout(err)) {
      ibStatus(MSG_REPLY_UNSURE, 'err');
      const b2 = $('#ibSend');
      if (b2) { b2.classList.remove('is-off'); b2.textContent = 'إعادة المحاولة'; }
      return;
    }
    ibStatus('فشل الرد: مش قادر أوصل للسيرفر' + (err && err.message ? ' (' + err.message + ')' : ''), 'err');
  } finally {
    replying = false;
  }
}

async function loadInbox(manual) {
  if (inboxBusy) return;
  const key = getPubKey();
  if (!key) {
    inboxSay('حط كود النشر عشان تشوف التعليقات والرسايل.', 'old');
    inboxBanner('التعليقات والرسايل محتاجة كود النشر — حطه مرة واحدة في شاشة «بوست جديد».');
    return;
  }
  inboxBusy = true;
  inboxBanner('');
  inboxSay('بيجيب الجديد…', '');
  const btn = $('#inboxRefresh');
  if (btn) btn.disabled = true;

  try {
    showRetry('inboxRetry', false);
    const res = await tfetch(INBOX_URL, { headers: { Authorization: 'Bearer ' + key }, cache: 'no-store' }, T_READ);
    const raw = await res.text();
    let data = {};
    try { data = JSON.parse(raw); } catch (e) {}

    if (res.status === 401 || res.status === 403) {
      inboxSay('كود النشر غلط — اضغط «تغيير» في «بوست جديد».', 'err');
      return;
    }
    if (!res.ok || !data.ok) {
      const msg = data.message || data.error || (raw && raw.length < 300 ? raw : '') || ('HTTP ' + res.status);
      inboxSay('فشل التحميل: ' + msg, 'err');
      return;
    }
    inbox = { comments: data.comments || [], conversations: data.conversations || [] };
    replyOpen = null;
    renderInbox();
    inboxSay('آخر تحديث ' + clock(Date.now()), 'ok');
    if (manual) toast('اتحدثت');
  } catch (err) {
    if (isTimeout(err)) {
      inboxSay(MSG_TIMEOUT, 'err');
      showRetry('inboxRetry', true, () => loadInbox(true));
      return;
    }
    inboxSay('مش قادر أوصل للسيرفر' + (err && err.message ? ' (' + err.message + ')' : ''), 'err');
    inboxBanner('اتأكد من النت وجرب «تحديث».');
  } finally {
    inboxBusy = false;
    if (btn) btn.disabled = false;
  }
}

/* ---------------- ui plumbing ---------------- */
let toastT;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => t.classList.remove('show'), 2200);
}

function screenFromHash() {
  const h = location.hash || '';
  if (h === '#/new') return 'new';
  if (h === '#/inbox') return 'inbox';
  return 'home';
}

function go(screen) {
  $$('.screen').forEach(s => { s.hidden = s.id !== 'screen-' + screen; });
  $$('.tab').forEach(t => t.classList.toggle('is-on', t.dataset.screen === screen));
  const want = screen === 'home' ? '#/' : '#/' + screen;
  if (location.hash !== want) history.replaceState(null, '', want);
  window.scrollTo({ top: 0 });
  if (screen === 'inbox') loadInbox(false);
}

function init() {
  /* tabs + hash routing */
  $$('.tab').forEach(t => t.addEventListener('click', () => go(t.dataset.screen)));
  go(screenFromHash());
  window.addEventListener('hashchange', () => {
    const target = screenFromHash();
    const el = document.getElementById('screen-' + target);
    if (el && el.hidden) go(target);
  });

  /* refresh */
  $('#refreshBtn').addEventListener('click', () => loadData(true));
  const sr = $('#statusRefresh');
  if (sr) sr.addEventListener('click', () => loadData(true));

  /* compose */
  const draft = $('#draft');
  try {
    const saved = localStorage.getItem(LS_DRAFT);
    if (saved) draft.value = saved;
  } catch (e) {}
  syncSend();

  let saveT;
  draft.addEventListener('input', () => {
    syncSend();
    syncPublish();
    clearTimeout(saveT);
    saveT = setTimeout(() => { try { localStorage.setItem(LS_DRAFT, draft.value); } catch (e) {} }, 300);
  });

  /* files */
  const input = $('#fileInput');
  $('#pickBtn').addEventListener('click', () => input.click());
  input.addEventListener('change', () => {
    addFiles(Array.from(input.files || []));
    input.value = '';
  });

  /* modes */
  $$('.mode').forEach(btn => btn.addEventListener('click', () => {
    mode = btn.dataset.mode;
    $$('.mode').forEach(b => {
      const on = b === btn;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    $('#modeHint').textContent = HINTS[mode];
    resetRewrite();
    syncPublish();
    syncSend();
  }));

  /* direct publish */
  renderKeyState();
  const keySave = $('#pubKeySave');
  if (keySave) keySave.addEventListener('click', () => {
    const v = ($('#pubKey').value || '').trim();
    if (!v) return toast('الصق كود النشر الأول');
    setPubKey(v);
    $('#pubKey').value = '';
    toast('اتحفظ الكود على الجهاز');
  });
  const keyInput = $('#pubKey');
  if (keyInput) keyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const b = $('#pubKeySave'); if (b) b.click(); }
  });
  const pubBtn = $('#publishBtn');
  if (pubBtn) pubBtn.addEventListener('click', () => {
    if (mode === 'rephrase') rewriteNow();
    else publishNow();
  });
  const pmPick = $('#pmPick');
  const pmInput = $('#pmFile');
  if (pmPick && pmInput) {
    pmPick.addEventListener('click', () => pmInput.click());
    pmInput.addEventListener('change', () => {
      const f = pmInput.files && pmInput.files[0];
      if (f) setMedia(f);
    });
  }
  const pmRemove = $('#pmRemove');
  if (pmRemove) pmRemove.addEventListener('click', () => clearMedia());
  const pmBtn = $('#pmPublish');
  if (pmBtn) pmBtn.addEventListener('click', publishMedia);
  const pmCap = $('#pmCaption');
  if (pmCap) pmCap.addEventListener('input', syncMedia);
  renderMedia();

  const rwPub = $('#rwPublish');
  if (rwPub) rwPub.addEventListener('click', () => {
    const t = ($('#rwText').value || '').trim();
    if (!t) return toast('النسخة الجديدة فاضية');
    publishText(t);
  });
  const rwReset = $('#rwReset');
  if (rwReset) rwReset.addEventListener('click', resetRewrite);

  $$('.ib-tab').forEach(t => t.addEventListener('click', () => {
    inboxKind = t.dataset.kind;
    replyOpen = null;
    renderInbox();
  }));
  const ibRef = $('#inboxRefresh');
  if (ibRef) ibRef.addEventListener('click', () => loadInbox(true));

  $('#sendBtn').addEventListener('click', sendPost);

  $('#clearBtn').addEventListener('click', () => {
    if (!draft.value.trim() && !attachments.length) return;
    if (confirm('تمسح النص والملفات؟')) {
      draft.value = '';
      attachments.slice().forEach((a, i) => removeFile(0));
      try { localStorage.removeItem(LS_DRAFT); } catch (e) {}
      syncSend();
      draft.focus();
    }
  });

  $('#copyBtn').addEventListener('click', async () => {
    const text = draft.value.trim();
    if (!text) return toast('اكتب حاجة الأول');
    try {
      await navigator.clipboard.writeText(text);
      toast('النص اتنسخ');
    } catch (e) {
      draft.select();
      document.execCommand && document.execCommand('copy');
      toast('النص اتنسخ');
    }
  });

  /* iOS install hint */
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (isIOS && !standalone) $('#iosHint').hidden = false;

  /* install prompt (Android/Chrome) */
  let deferred = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    $('#installBtn').hidden = false;
  });
  $('#installBtn').addEventListener('click', async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice;
    deferred = null;
    $('#installBtn').hidden = true;
  });
  window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; });

  /* service worker */
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  loadData(false);
}

document.addEventListener('DOMContentLoaded', init);
