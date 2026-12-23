/* خُلاصة — قارئ بوستات الصفحات (PWA)
   ------------------------------------------------------------------
   طبقة البيانات معزولة في SOURCE تحت. عشان تغيّر منين البوستات بتيجي،
   عدّل SOURCE.load() بس — الواجهة كلها بتشتغل على نفس الشكل:
   { updated_at, demo, pages:[{id,name,slug,avatar,color,url,followers,suggested}],
     posts:[{id,page_id,page_name,text,image,credit,url,time|ago_minutes,demo}] }
   ------------------------------------------------------------------ */
(() => {
  'use strict';

  const CONFIG = {
    feedUrl: 'feed.json',
    pollMs: 30000,
    keySubs: 'khulasa.subs.v2',
    keyCustom: 'khulasa.custom.v2',
    keyCache: 'khulasa.cache.v2'
  };

  const state = {
    posts: [],
    pages: new Map(),
    custom: [],
    subs: new Set(),
    subsLoaded: false,
    demo: false,
    updatedAt: null,
    fetching: false,
    lastOkAt: 0,
    activePost: null,
    view: 'feed',
    booted: false
  };

  const $ = (id) => document.getElementById(id);

  /* ================= data source (swap point) ================= */
  const SOURCE = {
    async load() {
      const res = await fetch(CONFIG.feedUrl + '?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    }
  };

  /* ================= storage ================= */
  const store = {
    get(key, fallback) {
      try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; }
      catch (e) { return fallback; }
    },
    set(key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
    }
  };

  /* ================= helpers ================= */
  const AR = ['صفر','واحد','اتنين','تلاتة','أربعة','خمسة','ستة','سبعة','تمانية','تسعة','عشرة'];

  function relTime(ts) {
    const diff = Date.now() - ts;
    const m = Math.floor(diff / 60000);
    if (m < 1) return 'دلوقتي';
    if (m < 60) return 'قبل ' + m + ' دقيقة';
    const h = Math.floor(m / 60);
    if (h === 1) return 'قبل ساعة';
    if (h === 2) return 'قبل ساعتين';
    if (h < 24) return 'قبل ' + h + ' ساعات';
    const d = Math.floor(h / 24);
    if (d === 1) return 'امبارح';
    if (d === 2) return 'قبل يومين';
    if (d < 11) return 'قبل ' + d + ' أيام';
    try {
      return new Intl.DateTimeFormat('ar-EG', { day: 'numeric', month: 'long' }).format(new Date(ts));
    } catch (e) { return ''; }
  }

  function clockTime(ts) {
    try {
      return new Intl.DateTimeFormat('ar-EG', { hour: 'numeric', minute: '2-digit' }).format(new Date(ts));
    } catch (e) { return ''; }
  }

  function initials(name) {
    const clean = String(name || '').replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
    if (!clean) return '؟';
    const parts = clean.split(/\s+/);
    if (parts.length === 1) {
      const w = parts[0];
      return /[A-Za-z]/.test(w) ? w.slice(0, 4).toUpperCase() : w.slice(0, 2);
    }
    return (parts[0][0] + (parts[1][0] || '')).toUpperCase();
  }

  const AVATAR_COLORS = ['#1D4ED8','#0F766E','#B91C1C','#7C3AED','#B45309','#0E7490','#BE123C','#4D7C0F','#1E40AF','#9D174D'];
  function colorFor(id) {
    let h = 0;
    for (let i = 0; i < String(id).length; i++) h = (h * 31 + String(id).charCodeAt(i)) % 9973;
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }

  function prettyName(slug) {
    if (!slug) return 'صفحة';
    const s = decodeURIComponent(String(slug)).replace(/[-_.]+/g, ' ').trim();
    return s.replace(/\b([a-z])/g, (m) => m.toUpperCase());
  }

  /* placeholder artwork for demo posts */
  const PITCH = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="480" viewBox="0 0 480 480">
      <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#122C5A"/><stop offset=".55" stop-color="#0F2246"/><stop offset="1" stop-color="#0A1730"/>
      </linearGradient></defs>
      <rect width="480" height="480" fill="url(#g)"/>
      <g fill="none" stroke="#3B6BA5" stroke-opacity=".55" stroke-width="3">
        <rect x="40" y="96" width="400" height="288" rx="4"/>
        <line x1="240" y1="96" x2="240" y2="384"/>
        <circle cx="240" cy="240" r="58"/>
        <circle cx="240" cy="240" r="4" fill="#3B6BA5" fill-opacity=".7" stroke="none"/>
        <rect x="40" y="168" width="56" height="144"/>
        <rect x="384" y="168" width="56" height="144"/>
      </g>
    </svg>`);

  function imageFor(post) {
    if (!post.image) return null;
    return post.image === 'pitch' ? PITCH : post.image;
  }

  /* ================= feed normalization ================= */
  function normalize(raw) {
    const now = Date.now();
    const pages = (Array.isArray(raw.pages) ? raw.pages : []).map((p) => ({
      id: String(p.id != null ? p.id : (p.slug || p.name)),
      name: p.name || prettyName(p.slug),
      slug: p.slug || '',
      avatar: p.avatar || null,
      label: p.label || null,
      color: p.color || colorFor(p.id || p.slug || p.name),
      url: p.url || null,
      followers: p.followers || null,
      suggested: !!p.suggested
    }));
    const byId = new Map(pages.map((p) => [p.id, p]));

    const posts = (Array.isArray(raw.posts) ? raw.posts : []).map((p, i) => {
      const page = byId.get(String(p.page_id)) || { id: String(p.page_id || 'x'), name: p.page_name || 'صفحة' };
      let time;
      if (p.time) time = new Date(p.time).getTime();
      else if (typeof p.ago_minutes === 'number') time = now - p.ago_minutes * 60000;
      else time = now;
      if (!isFinite(time)) time = now;
      return {
        id: String(p.id != null ? p.id : 'p' + i),
        page_id: page.id,
        page_name: p.page_name || page.name,
        page_color: page.color || colorFor(page.id),
        page_avatar: p.page_avatar || page.avatar || null,
        text: p.text || '',
        image: p.image || null,
        credit: p.credit || '',
        url: p.url || page.url || '#',
        time,
        demo: !!(p.demo || raw.demo)
      };
    }).sort((a, b) => b.time - a.time);

    return { demo: !!raw.demo, updated_at: raw.updated_at || null, pages, posts };
  }

  /* ================= state application ================= */
  function applyFeed(feed, opts) {
    opts = opts || {};
    const known = new Set(state.posts.map((p) => p.id));
    const wasBooted = state.booted;

    state.posts = feed.posts;
    state.demo = feed.demo;
    state.updatedAt = feed.updated_at;
    feed.pages.forEach((p) => { if (!state.pages.has(p.id)) state.pages.set(p.id, p); });
    state.pages.forEach((p, id) => {
      if (!feed.pages.some((x) => x.id === id) && !state.custom.some((c) => c.id === id)) state.pages.delete(id);
    });

    if (!state.subsLoaded) {
      const saved = store.get(CONFIG.keySubs, null);
      if (Array.isArray(saved)) saved.forEach((id) => state.subs.add(String(id)));
      else feed.pages.filter((p) => !p.suggested).forEach((p) => state.subs.add(p.id));
      state.subsLoaded = true;
      persistSubs();
    }

    if (wasBooted && !opts.initial) {
      const fresh = feed.posts.filter((p) => !known.has(p.id)).length;
      if (fresh > 0) toast(fresh === 1 ? 'بوست جديد' : fresh + ' بوستات جديدة');
    }
    if (!wasBooted) state.booted = true;

    renderAll({ animate: wasBooted && !opts.initial });
    store.set(CONFIG.keyCache, { updated_at: feed.updated_at, demo: feed.demo, pages: feed.pages, posts: feed.posts });
  }

  function persistSubs() { store.set(CONFIG.keySubs, Array.from(state.subs)); }
  function persistCustom() { store.set(CONFIG.keyCustom, state.custom); }

  /* ================= rendering ================= */
  const cards = new Map();

  function renderAll(opts) {
    opts = opts || {};
    renderFeed(opts);
    renderPages();
    renderDemo();
    renderFoot();
  }

  function visiblePosts() {
    if (state.subs.size === 0) return [];
    return state.posts.filter((p) => state.subs.has(p.page_id));
  }

  function buildCard(post) {
    const el = document.createElement('article');
    el.className = 'post-card';
    el.dataset.id = post.id;
    el.innerHTML =
      '<div class="pc-head">' +
        '<span class="avatar"></span>' +
        '<div class="pc-meta">' +
          '<span class="pc-name"><span class="nm"></span>' +
            '<svg class="check" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">' +
            '<circle cx="12" cy="12" r="11" fill="#2563EB"/>' +
            '<path d="M7 12.4l3.2 3.2L17 8.8" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
          '</span>' +
          '<span class="pc-time"></span>' +
        '</div>' +
      '</div>' +
      '<div class="pc-body">' +
        '<p class="pc-text"></p>' +
        '<div class="pc-thumb"><img alt="" loading="lazy" decoding="async"></div>' +
      '</div>';
    el.addEventListener('click', () => openPost(post.id));
    return el;
  }

  function paintCard(el, post) {
    const av = el.querySelector('.avatar');
    const img = post.page_avatar;
    if (img) {
      if (av.dataset.src !== img) {
        av.dataset.src = img;
        av.innerHTML = '';
        const im = document.createElement('img');
        im.src = img; im.alt = ''; im.loading = 'lazy';
        av.appendChild(im);
      }
    } else {
      av.dataset.src = '';
      const page = state.pages.get(post.page_id);
      av.textContent = (page && page.label) || initials(post.page_name);
      av.style.background = post.page_color || colorFor(post.page_id);
    }
    el.querySelector('.nm').textContent = post.page_name;
    el.querySelector('.pc-time').textContent = relTime(post.time);
    el.querySelector('.pc-text').textContent = post.text;
    const src = imageFor(post);
    const thumb = el.querySelector('.pc-thumb img');
    if (src) {
      if (thumb.getAttribute('src') !== src) thumb.src = src;
      el.classList.add('has-image');
    } else {
      el.classList.remove('has-image');
    }
  }

  function renderFeed(opts) {
    const list = $('feedList');
    const posts = visiblePosts();
    const ids = new Set(posts.map((p) => p.id));

    cards.forEach((el, id) => {
      if (!ids.has(id)) { el.remove(); cards.delete(id); }
    });

    let prev = null;
    posts.forEach((post) => {
      let el = cards.get(post.id);
      const isNew = !el;
      if (!el) { el = buildCard(post); cards.set(post.id, el); }
      paintCard(el, post);
      if (isNew && opts.animate) {
        el.classList.add('is-new');
        setTimeout(() => el.classList.remove('is-new'), 500);
      }
      const anchor = prev ? prev.nextSibling : list.firstChild;
      if (anchor !== el) list.insertBefore(el, anchor);
      prev = el;
    });

    $('feedEmpty').hidden = posts.length > 0;
    $('brandSub').textContent = 'آخر البوستات من الصفحات اللي بتتابعها';
  }

  function renderFoot() {
    const foot = $('feedFoot');
    if (state.lastOkAt) {
      foot.classList.remove('err');
      foot.textContent = 'آخر تحديث ' + clockTime(state.lastOkAt) + ' — بيتحدّث كل 30 ثانية';
    } else if (state.booted) {
      foot.classList.add('err');
      foot.textContent = 'مش قادر أحدّث دلوقتي — بجرّب تاني كل 30 ثانية';
    } else {
      foot.textContent = '';
    }
  }

  function renderDemo() {
    $('demoNote').hidden = !state.demo;
  }

  function renderPages() {
    const followed = $('followedList');
    const suggest = $('suggestList');
    const followedIds = Array.from(state.subs);
    followed.innerHTML = '';
    suggest.innerHTML = '';

    const lastPostOf = (pageId) => {
      const p = state.posts.find((x) => x.page_id === pageId);
      return p ? p.time : null;
    };

    followedIds.forEach((id) => {
      const page = state.pages.get(id) || { id, name: prettyName(id), color: colorFor(id) };
      const t = lastPostOf(id);
      const row = pageRow(page, t ? 'آخر بوست ' + relTime(t) : 'مفيش بوستات لسه — هتظهر أول ما توصل');
      const btn = document.createElement('button');
      btn.className = 'pill remove';
      btn.textContent = 'شيل';
      btn.addEventListener('click', () => removePage(id));
      row.appendChild(btn);
      followed.appendChild(row);
    });

    if (followedIds.length === 0) {
      const p = document.createElement('p');
      p.className = 'foot-note';
      p.textContent = 'لسه مش بتتابع صفحات — ضيف واحدة من فوق.';
      followed.appendChild(p);
    }

    const suggestions = Array.from(state.pages.values())
      .filter((p) => !state.subs.has(p.id) && !state.custom.some((c) => c.id === p.id));

    $('suggestLabel').hidden = suggestions.length === 0;
    suggestions.forEach((page) => {
      const sub = page.followers ? page.followers + ' متابع' : 'صفحة في الفيد';
      const row = pageRow(page, sub);
      const btn = document.createElement('button');
      btn.className = 'pill add';
      btn.textContent = 'ضيف';
      btn.addEventListener('click', () => { state.subs.add(page.id); persistSubs(); renderAll(); toast('اتضافت ' + page.name); });
      row.appendChild(btn);
      suggest.appendChild(row);
    });

    $('pagesSub').textContent = followedIds.length + ' صفحات بتتابعها';
  }

  function pageRow(page, subText) {
    const row = document.createElement('div');
    row.className = 'page-row';
    const av = document.createElement('span');
    av.className = 'avatar';
    if (page.avatar) {
      const im = document.createElement('img');
      im.src = page.avatar; im.alt = ''; im.loading = 'lazy';
      av.appendChild(im);
    } else {
      av.textContent = page.label || initials(page.name);
      av.style.background = page.color || colorFor(page.id);
    }
    const meta = document.createElement('div');
    meta.className = 'meta';
    const nm = document.createElement('div');
    nm.className = 'name';
    nm.innerHTML = '<span></span><svg class="check" viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="11" fill="#2563EB"/>' +
      '<path d="M7 12.4l3.2 3.2L17 8.8" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    nm.querySelector('span').textContent = page.name;
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = subText;
    meta.appendChild(nm);
    meta.appendChild(sub);
    row.appendChild(av);
    row.appendChild(meta);
    return row;
  }

  /* ================= pages actions ================= */
  function parsePageLink(input) {
    if (!input) return null;
    let v = String(input).trim();
    if (!v) return null;
    if (!/^https?:\/\//i.test(v) && /(facebook|fb)\.com/i.test(v)) v = 'https://' + v;

    let url = null;
    try { url = new URL(v); } catch (e) { url = null; }

    if (url && /(^|\.)(facebook|fb)\.com$/i.test(url.hostname)) {
      let id = url.searchParams.get('id') || '';
      let slug = '';
      const segs = url.pathname.split('/').filter(Boolean);
      if (!id && segs.length) {
        if (segs[0] === 'pages' && segs.length >= 2) {
          slug = decodeURIComponent(segs[1]);
          id = segs[2] || slug;
        } else if (['groups','watch','reel','reels','share','permalink.php','story.php','photo.php','events','marketplace'].indexOf(segs[0]) === -1) {
          slug = decodeURIComponent(segs[0]);
          id = slug;
        }
      }
      if (!id) return null;
      const clean = String(id).toLowerCase().replace(/[^a-z0-9._-]+/g, '');
      if (!clean) return null;
      return {
        id: clean,
        name: prettyName(slug || clean),
        url: 'https://www.facebook.com/' + clean
      };
    }

    const bare = v.match(/^@?([A-Za-z0-9._-]{2,})$/);
    if (bare) {
      const s = bare[1].toLowerCase().replace(/[^a-z0-9._-]+/g, '');
      return { id: s, name: prettyName(s), url: 'https://www.facebook.com/' + s };
    }
    return null;
  }

  function addPage() {
    const input = $('addInput');
    const parsed = parsePageLink(input.value);
    if (!parsed) {
      const row = input.closest('.add-row');
      row.classList.remove('shake');
      void row.offsetWidth;
      row.classList.add('shake');
      toast('اللينك مش واضح — جرّب لينك صفحة فيسبوك');
      return;
    }
    let page = state.pages.get(parsed.id);
    if (!page) {
      page = {
        id: parsed.id,
        name: parsed.name,
        avatar: null,
        color: colorFor(parsed.id),
        url: parsed.url,
        followers: null
      };
      state.pages.set(page.id, page);
      state.custom.push(page);
      persistCustom();
    }
    state.subs.add(page.id);
    persistSubs();
    input.value = '';
    input.blur();
    renderAll();
    toast('اتضافت ' + page.name);
  }

  function removePage(id) {
    state.subs.delete(id);
    persistSubs();
    const ci = state.custom.findIndex((c) => c.id === id);
    if (ci > -1) {
      state.custom.splice(ci, 1);
      persistCustom();
      state.pages.delete(id);
    }
    renderAll();
  }

  /* ================= post view ================= */
  function openPost(id) {
    const post = state.posts.find((p) => p.id === id);
    if (!post) return;
    state.activePost = post;

    const av = $('pvAvatar');
    if (post.page_avatar) {
      av.innerHTML = '';
      const im = document.createElement('img');
      im.src = post.page_avatar; im.alt = '';
      av.appendChild(im);
    } else {
      const pg = state.pages.get(post.page_id);
      av.textContent = (pg && pg.label) || initials(post.page_name);
      av.style.background = post.page_color || colorFor(post.page_id);
    }
    $('pvName').textContent = post.page_name;
    $('pvTime').textContent = relTime(post.time);
    $('pvText').textContent = post.text;

    const hero = $('pvHero');
    const src = imageFor(post);
    if (src) { hero.src = src; hero.hidden = false; }
    else { hero.removeAttribute('src'); hero.hidden = true; }

    const credit = $('pvCredit');
    credit.textContent = post.credit || '';
    credit.hidden = !post.credit;

    $('pvOpen').href = post.url || '#';

    $('postView').hidden = false;
    $('pvScroll').scrollTop = 0;
    document.body.classList.add('no-scroll');
    history.pushState({ post: id }, '', '#post=' + encodeURIComponent(id));
  }

  function closePost(fromHistory) {
    if (!state.activePost) return;
    state.activePost = null;
    $('postView').hidden = true;
    document.body.classList.remove('no-scroll');
    if (!fromHistory) history.back();
  }

  /* ================= views ================= */
  function setView(view) {
    state.view = view;
    $('viewFeed').hidden = view !== 'feed';
    $('viewPages').hidden = view !== 'pages';
    $('tabFeed').classList.toggle('active', view === 'feed');
    $('tabPages').classList.toggle('active', view === 'pages');
    if (view === 'pages') renderPages();
    window.scrollTo({ top: 0 });
  }

  /* ================= toast ================= */
  let toastTimer = null;
  function toast(msg) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2400);
  }

  /* ================= refresh ================= */
  function setBusy(busy) {
    const btn = $('refreshBtn');
    btn.classList.toggle('spin', busy);
    const ptr = $('ptr');
    if (busy) ptr.classList.add('spinning');
    else if (!ptr.dataset.dragging) ptr.classList.remove('spinning');
  }

  async function refresh(opts) {
    opts = opts || {};
    if (state.fetching) return;
    state.fetching = true;
    setBusy(true);
    const started = Date.now();
    try {
      const raw = await SOURCE.load();
      const feed = normalize(raw);
      const firstPaint = !state.booted;
      applyFeed(feed, { initial: firstPaint && opts.initial !== false });
      state.lastOkAt = Date.now();
    } catch (err) {
      state.lastOkAt = 0;
    } finally {
      const wait = opts.manual ? Math.max(0, 550 - (Date.now() - started)) : 0;
      setTimeout(() => {
        state.fetching = false;
        setBusy(false);
        renderFoot();
        renderPages();
      }, wait);
    }
  }

  /* ================= pull to refresh ================= */
  function setupPull() {
    const ptr = $('ptr');
    let startY = 0, dy = 0, active = false;

    const setPull = (value, armed) => {
      ptr.style.transform = 'translate(-50%,' + (-60 + Math.min(value, 90)) + 'px)';
      ptr.style.opacity = value > 4 ? '1' : '0';
      ptr.classList.toggle('armed', !!armed);
    };

    window.addEventListener('touchstart', (e) => {
      if (state.view !== 'feed' || state.activePost || state.fetching) return;
      if (window.scrollY > 0) return;
      startY = e.touches[0].clientY;
      dy = 0; active = true;
      ptr.dataset.dragging = '1';
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (!active) return;
      const delta = e.touches[0].clientY - startY;
      if (delta <= 0) { active = false; ptr.dataset.dragging = ''; setPull(0); return; }
      dy = Math.min(delta * 0.55, 100);
      setPull(dy, dy > 58);
    }, { passive: true });

    window.addEventListener('touchend', () => {
      if (!active) return;
      active = false;
      ptr.dataset.dragging = '';
      const go = dy > 58;
      setPull(0, false);
      if (go) refresh({ manual: true });
    }, { passive: true });
  }

  /* ================= boot ================= */
  function bind() {
    $('refreshBtn').addEventListener('click', () => refresh({ manual: true }));
    $('tabFeed').addEventListener('click', () => setView('feed'));
    $('tabPages').addEventListener('click', () => setView('pages'));
    $('postBack').addEventListener('click', () => closePost(false));
    $('addBtn').addEventListener('click', addPage);
    $('addInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') addPage(); });

    window.addEventListener('popstate', () => {
      if (state.activePost) {
        state.activePost = null;
        $('postView').hidden = true;
        document.body.classList.remove('no-scroll');
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && Date.now() - state.lastOkAt > CONFIG.pollMs) refresh({});
    });
  }

  function boot() {
    bind();
    setupPull();

    state.custom = store.get(CONFIG.keyCustom, []);
    state.custom.forEach((p) => state.pages.set(p.id, p));

    const cached = store.get(CONFIG.keyCache, null);
    if (cached) {
      try { applyFeed(normalize(cached), { initial: true }); } catch (e) {}
    }

    refresh({ initial: true });
    setInterval(() => refresh({}), CONFIG.pollMs);
    setInterval(() => { if (!state.activePost) renderFeed({}); }, 30000);

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js').catch(() => {});
      });
    }

    if (location.hash === '#pages') setView('pages');

    if (location.hash.indexOf('#post=') === 0) {
      setTimeout(() => openPost(decodeURIComponent(location.hash.slice(6))), 600);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
