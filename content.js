// YouTube 优化助手 v2.0.0 - 内容脚本
// 只改你本机浏览器里看到的页面：过滤关键词/频道/Shorts、不感兴趣学习、
// 本地机器学习兴趣聚类与探索、本地洞察（垃圾评论折叠/视频速览/画面特征）、
// 并与 WebGL 8K HDR 画质增强模块联动。全程本机运行，不调用 Google API。
(function () {
  'use strict';

  // ============ 幂等守卫 ============
  if (typeof window !== 'undefined' && window.__ytoptLoaded__) {
    let alive = false;
    try {
      alive = typeof window.__ytoptPing === 'function' && window.__ytoptPing() === true;
    } catch (e) { alive = false; }
    if (alive) return;
  }
  if (typeof window !== 'undefined') {
    try {
      Object.defineProperty(window, '__ytoptLoaded__', {
        value: true, configurable: true, writable: true, enumerable: false
      });
    } catch (e) { window.__ytoptLoaded__ = true; }
    window.__ytoptPing = function () {
      try { return !!(chrome && chrome.runtime && chrome.runtime.id); }
      catch (e) { return false; }
    };
  }

  const LOG = '[YT优化]';
  const CARD_SELECTORS =
    'ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ' +
    'yt-lockup-view-model, ytd-grid-video-renderer, ' +
    'ytm-rich-item-renderer, ytm-video-with-context-renderer, ytm-compact-video-renderer';
  const SHORTS_SELECTORS =
    'ytd-rich-shelf-renderer[is-shorts], ytd-reel-shelf-renderer, ytd-reel-item-renderer, ' +
    'ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ' +
    'ytm-reel-shelf-renderer, ytm-reel-item-renderer';
  const COMMENT_SELECTORS = 'ytd-comment-thread-renderer, ytd-comment-view-model';

  const MIN_SUPPRESS_WEIGHT = 4;   // 主题词要 ≥4（点两次）才隐藏
  const LIKE_PROTECT_WEIGHT = 7;   // 标题关键词：喜欢权重 ≥7 才覆盖
  const FAV_WEIGHT_DEFAULT = 4;
  const FAV_WEIGHT_MAX = 10;

  const InterestML = (typeof self !== 'undefined' && self.YtInterestML)
    ? self.YtInterestML
    : (typeof window !== 'undefined' && window.YtInterestML ? window.YtInterestML : null);
  const Insight = (typeof self !== 'undefined' && self.YtInsight)
    ? self.YtInsight
    : (typeof window !== 'undefined' && window.YtInsight ? window.YtInsight : null);
  const Enhancer = (typeof self !== 'undefined' && self.YtEnhancer)
    ? self.YtEnhancer
    : (typeof window !== 'undefined' && window.YtEnhancer ? window.YtEnhancer : null);
  const SubtitleRoast = (typeof self !== 'undefined' && self.YtSubtitleRoast)
    ? self.YtSubtitleRoast
    : (typeof window !== 'undefined' && window.YtSubtitleRoast ? window.YtSubtitleRoast : null);
  const PageTranslate = (typeof self !== 'undefined' && self.YtPageTranslate)
    ? self.YtPageTranslate
    : (typeof window !== 'undefined' && window.YtPageTranslate ? window.YtPageTranslate : null);

  function getI18n() {
    if (typeof globalThis !== 'undefined' && globalThis.XI18N) return globalThis.XI18N;
    if (typeof self !== 'undefined' && self.XI18N) return self.XI18N;
    if (typeof window !== 'undefined' && window.XI18N) return window.XI18N;
    return null;
  }

  function _t(key, params, fallback) {
    const i18n = getI18n();
    if (i18n && typeof i18n.t === 'function') return i18n.t(key, params);
    let s = fallback != null ? String(fallback) : key;
    if (params && typeof params === 'object') {
      s = s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) && params[k] != null ? String(params[k]) : m));
    }
    return s;
  }

  let settings = null;
  const processed = new WeakSet();
  const hiddenCards = new Set();
  const dismissedKeys = new Set();
  const exploredKeys = new Set();
  let toastEl = null;
  let toastTimer = null;
  let scanTimer = null;
  let watchTimer = null;
  let summaryTimer = null;
  let lastWatchVid = '';
  let similarSpace = null;
  let similarSpaceKey = '';
  let pushTermsCache = null;
  let pushTermsKey = '';
  let appealWordsCache = null;
  let appealWordsKey = '';
  let pausedUntilNav = false;
  let initialLandingVid = '';

  // ============ 工具 ============
  function normalize(s) {
    return String(s == null ? '' : s)
      .normalize('NFKC')
      .replace(/[\u200b-\u200f\u2028-\u202f\ufeff]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  }

  function normalizeForMatch(s) {
    return normalize(s).replace(/[\s\-_·•|/\\,，.。!！?？:：;；"'“”‘’()（）[\]【】<>《》]/g, '');
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function extractVideoId(href) {
    const s = String(href || '');
    const m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    const ms = s.match(/\/shorts\/([A-Za-z0-9_-]{11})/);
    return ms ? ms[1] : '';
  }

  initialLandingVid = extractVideoId(location.href);

  function safeSend(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function savePatch(patch) {
    if (!settings) return Promise.resolve(null);
    Object.assign(settings, patch || {});
    return safeSend({ type: 'saveSettings', settings: patch || {} });
  }

  function showToast(text) {
    if (!document.body) return;
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'ytopt-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (toastEl) toastEl.classList.remove('show'); }, 2600);
  }

  // ============ 卡片信息 ============
  function findCards(root) {
    const scope = root && root.querySelectorAll ? root : document;
    const matched = [];
    const seen = new Set();
    scope.querySelectorAll(CARD_SELECTORS).forEach(c => {
      if (!seen.has(c)) { seen.add(c); matched.push(c); }
    });
    return matched.filter(card => {
      let p = card.parentElement;
      while (p) {
        if (seen.has(p) || (typeof p.matches === 'function' && p.matches(CARD_SELECTORS))) {
          return false;
        }
        p = p.parentElement;
      }
      return true;
    });
  }

  function extractInfo(card) {
    if (!card || !card.querySelector) return null;
    // 兼容传统卡片、新版 yt-lockup-view-model 与移动端 ytm-* 卡片
    const titleEl = card.querySelector(
      '#video-title, a#video-title-link, yt-formatted-string#video-title, ' +
      '.yt-lockup-metadata-view-model-wiz__title, a.yt-lockup-metadata-view-model__title, ' +
      'h3.media-item-headline, .media-item-headline, h3 a'
    );
    let title = titleEl ? (titleEl.getAttribute('title') || titleEl.textContent || '').trim() : '';
    if (!title) {
      const link = card.querySelector('a#thumbnail[title], a[href*="/watch"][title]');
      if (link) title = (link.getAttribute('title') || '').trim();
    }
    if (!title) {
      const anyLink = card.querySelector('a[href*="/watch"]');
      if (anyLink) title = (anyLink.getAttribute('title') || anyLink.textContent || '').trim();
    }
    if (!title) return null;

    const chanEl = card.querySelector(
      'ytd-channel-name a, #channel-name a, .ytd-channel-name a, ' +
      'yt-content-metadata-view-model a[href*="/@"], yt-content-metadata-view-model a[href*="/channel/"], ' +
      'yt-content-metadata-view-model a, ' +
      'ytm-badge-and-byline-renderer .ytm-badge-and-byline-item-byline, ' +
      'ytm-badge-and-byline-renderer a'
    );
    let channel = chanEl ? (chanEl.textContent || '').trim() : '';
    let channelHref = chanEl ? (chanEl.getAttribute('href') || '') : '';
    if (!channel && card.querySelector) {
      const metaSpan = card.querySelector('.yt-content-metadata-view-model-wiz__metadata-text, ytm-badge-and-byline-renderer');
      if (metaSpan) channel = (metaSpan.textContent || '').trim();
    }

    let handle = '';
    let channelId = '';
    const mh = channelHref.match(/\/(@[^/?#]+)/);
    if (mh) handle = mh[1];
    const mc = channelHref.match(/\/channel\/(UC[\w-]+)/);
    if (mc) channelId = mc[1];

    let href = '';
    const link = card.querySelector('a[href*="/watch?v="]');
    if (link) href = link.getAttribute('href') || '';
    const vid = extractVideoId(href);

    return { title, channel, handle, channelId, href, vid, key: href };
  }

  // ============ 隐藏 / 还原 / 网格自动补位 ============
  let lastNudgeAt = 0;

  function clearGridReflow() {
    if (typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('ytd-rich-grid-renderer.ytopt-grid-reflow').forEach(grid => {
      if (grid.classList && typeof grid.classList.remove === 'function') {
        grid.classList.remove('ytopt-grid-reflow');
      }
    });
    document.querySelectorAll('[data-ytopt-order]').forEach(el => {
      if (el.style) el.style.order = '';
      if (typeof el.removeAttribute === 'function') el.removeAttribute('data-ytopt-order');
    });
  }

  function isElementHiddenForGrid(el) {
    if (!el) return true;
    if (el.getAttribute && el.getAttribute('data-ytopt-hidden')) return true;
    if (el.hasAttribute && el.hasAttribute('hidden')) return true;
    if (el.style && el.style.display === 'none') return true;
    return false;
  }

  function detectGridColumns(grid) {
    try {
      if (typeof getComputedStyle === 'function') {
        const raw = getComputedStyle(grid).getPropertyValue('--ytd-rich-grid-items-per-row');
        const n = parseInt(String(raw || '').trim(), 10);
        if (Number.isFinite(n) && n >= 1) return Math.min(8, n);
      }
    } catch (_e) { /* ignore */ }
    try {
      if (grid.getAttribute) {
        const n = parseInt(String(grid.getAttribute('items-per-row') || '').trim(), 10);
        if (Number.isFinite(n) && n >= 1) return Math.min(8, n);
      }
    } catch (_e) { /* ignore */ }
    return 3;
  }

  function findGridContents(grid) {
    if (!grid || typeof grid.querySelector !== 'function') return null;
    let c = null;
    try { c = grid.querySelector(':scope > #contents'); } catch (_e) { c = null; }
    if (!c) {
      try { c = grid.querySelector('#contents.ytd-rich-grid-renderer'); } catch (_e) { c = null; }
    }
    if (!c) {
      try { c = grid.querySelector('#contents'); } catch (_e) { c = null; }
    }
    return c || null;
  }

  function collectGridStream(container, out) {
    const kids = container && container.children ? Array.from(container.children) : [];
    kids.forEach(el => {
      if (isElementHiddenForGrid(el)) return;
      const tag = String(el.tagName || '').toLowerCase();
      if (tag === 'ytd-rich-grid-row') {
        let inner = null;
        if (typeof el.querySelector === 'function') {
          try { inner = el.querySelector('#contents'); } catch (_e) { inner = null; }
        }
        collectGridStream(inner || el, out);
        return;
      }
      if (tag === 'ytd-rich-item-renderer') {
        out.push({ kind: 'card', el });
      } else if (tag === 'ytd-rich-section-renderer') {
        out.push({ kind: 'barrier', el });
      } else if (tag === 'ytd-continuation-item-renderer') {
        out.push({ kind: 'tail', el });
      } else {
        out.push({ kind: 'other', el });
      }
    });
  }

  function reflowHomeGrid() {
    if (typeof document.querySelectorAll !== 'function') return;
    const grids = document.querySelectorAll('ytd-rich-grid-renderer');
    if (!grids || !grids.length) return;
    grids.forEach(grid => {
      const contents = findGridContents(grid);
      if (!contents) return;

      if (typeof grid.querySelectorAll === 'function') {
        grid.querySelectorAll('[data-ytopt-order]').forEach(el => {
          if (el.style) el.style.order = '';
          if (typeof el.removeAttribute === 'function') el.removeAttribute('data-ytopt-order');
        });
      }

      const hasHidden = !!(typeof grid.querySelector === 'function' && grid.querySelector('[data-ytopt-hidden]'));
      const hasRows = !!(typeof contents.querySelector === 'function' && contents.querySelector('ytd-rich-grid-row'));
      if (grid.classList) {
        if (hasHidden && hasRows) {
          if (typeof grid.classList.add === 'function') grid.classList.add('ytopt-grid-reflow');
        } else {
          if (typeof grid.classList.remove === 'function') grid.classList.remove('ytopt-grid-reflow');
        }
      }
      if (!hasHidden) return;

      const stream = [];
      collectGridStream(contents, stream);
      const cols = detectGridColumns(grid);
      const hasBarrier = stream.some(x => x.kind === 'barrier');

      if (cols > 1 && hasBarrier) {
        const allCards = stream.filter(x => x.kind === 'card').map(x => x.el);
        const tails = stream.filter(x => x.kind === 'tail').map(x => x.el);
        const placed = new Set();
        const ordered = [];
        let cardsInRun = 0;

        stream.forEach(item => {
          if (item.kind === 'card') {
            if (placed.has(item.el)) return;
            ordered.push(item.el);
            placed.add(item.el);
            cardsInRun += 1;
          } else if (item.kind === 'barrier') {
            const rem = cardsInRun % cols;
            if (rem !== 0) {
              const need = cols - rem;
              let pulled = 0;
              for (let i = 0; i < allCards.length && pulled < need; i++) {
                const candidate = allCards[i];
                if (placed.has(candidate)) continue;
                ordered.push(candidate);
                placed.add(candidate);
                pulled += 1;
              }
              cardsInRun += pulled;
            }
            ordered.push(item.el);
            cardsInRun = 0;
          } else if (item.kind === 'other') {
            ordered.push(item.el);
            cardsInRun = 0;
          }
        });

        allCards.forEach(c => {
          if (!placed.has(c)) {
            ordered.push(c);
            placed.add(c);
          }
        });
        tails.forEach(t => ordered.push(t));

        ordered.forEach((el, idx) => {
          if (el && el.style) el.style.order = String(idx + 1);
          if (el && typeof el.setAttribute === 'function') el.setAttribute('data-ytopt-order', '1');
        });
      }

      // 隐藏缩减网格高度后，若续页哨兵接近视口，节流触发一次 scroll 让 YouTube 拉取更多视频
      try {
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' &&
            typeof grid.querySelector === 'function' && Date.now() - lastNudgeAt > 1500) {
          const cont = grid.querySelector('ytd-continuation-item-renderer');
          if (cont && !isElementHiddenForGrid(cont) && typeof cont.getBoundingClientRect === 'function') {
            const rect = cont.getBoundingClientRect();
            const vh = window.innerHeight || 900;
            if (rect && rect.top <= vh + 400) {
              lastNudgeAt = Date.now();
              if (typeof Event === 'function') {
                window.dispatchEvent(new Event('scroll'));
              }
            }
          }
        }
      } catch (_e) { /* ignore */ }
    });
  }

  function hideCard(card, reason, detail) {
    if (!card || !card.style) return;
    card.setAttribute('data-ytopt-hidden', reason);
    if (detail) card.setAttribute('data-ytopt-detail', String(detail).slice(0, 60));
    card.style.display = 'none';
    hiddenCards.add(card);
  }

  function unhideAll() {
    hiddenCards.forEach(c => {
      if (!c || !c.style) return;
      c.style.display = '';
      c.removeAttribute('data-ytopt-hidden');
      c.removeAttribute('data-ytopt-detail');
    });
    hiddenCards.clear();
    document.querySelectorAll('[data-ytopt-hidden]').forEach(c => {
      c.style.display = '';
      c.removeAttribute('data-ytopt-hidden');
      c.removeAttribute('data-ytopt-detail');
    });
    clearGridReflow();
  }

  // ============ Shorts 过滤 ============
  function maybeHideEmptyShortsSection(el) {
    if (!el || typeof el.closest !== 'function') return;
    const sec = el.closest('ytd-rich-section-renderer');
    if (!sec || (sec.getAttribute && sec.getAttribute('data-ytopt-hidden'))) return;
    if (typeof sec.querySelector !== 'function') return;
    const hasNonShortsShelf = !!sec.querySelector('ytd-rich-shelf-renderer:not([is-shorts])');
    const hasVisibleVideoItem = !!sec.querySelector('ytd-rich-item-renderer:not([data-ytopt-hidden])');
    if (!hasNonShortsShelf && !hasVisibleVideoItem) {
      hideCard(sec, 'shorts', 'Shorts');
    }
  }

  function processShorts() {
    if (!settings || !settings.enabled || !settings.hideShorts || pausedUntilNav) return;
    if (!inFilterScope({ closest: () => null })) return;
    document.querySelectorAll(SHORTS_SELECTORS).forEach(el => {
      const tag = String(el.tagName || '').toLowerCase();
      if ((tag === 'ytd-reel-item-renderer' || tag === 'ytm-shorts-lockup-view-model' || tag === 'ytm-shorts-lockup-view-model-v2') &&
          typeof el.closest === 'function') {
        const hostItem = el.closest('ytd-rich-item-renderer');
        if (hostItem && !(hostItem.getAttribute && hostItem.getAttribute('data-ytopt-hidden'))) {
          hideCard(hostItem, 'shorts', 'Shorts');
        }
      }
      if (!el.getAttribute('data-ytopt-hidden')) {
        hideCard(el, 'shorts', 'Shorts');
      }
      if (tag === 'ytd-rich-shelf-renderer' || tag === 'ytd-reel-shelf-renderer') {
        maybeHideEmptyShortsSection(el);
      }
    });
    // 兼容新版 Shorts 货架：grid-shelf-view-model 内含 Shorts 项
    document.querySelectorAll('grid-shelf-view-model').forEach(el => {
      if (typeof el.querySelector !== 'function') return;
      const isShortsShelf = !!el.querySelector('ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, a[href^="/shorts/"]');
      if (!isShortsShelf) return;
      if (!(el.getAttribute && el.getAttribute('data-ytopt-hidden'))) {
        hideCard(el, 'shorts', 'Shorts');
      }
      maybeHideEmptyShortsSection(el);
    });
  }

  // ============ 匹配规则 ============
  function favWeightOf(tag) {
    const key = normalize(tag);
    if (!key) return FAV_WEIGHT_DEFAULT;
    for (const [k, v] of Object.entries(settings.favWeights || {})) {
      if (normalize(k) !== key) continue;
      const n = Math.round(Number(v));
      return Number.isFinite(n) && n > 0 ? Math.min(FAV_WEIGHT_MAX, Math.max(1, n)) : FAV_WEIGHT_DEFAULT;
    }
    return FAV_WEIGHT_DEFAULT;
  }

  function favMatch(info) {
    const text = normalize((info.title || '') + ' ' + (info.channel || ''));
    let weight = 0;
    const tags = [];
    (settings.favTags || []).forEach(t => {
      const k = normalize(t);
      if (!k || !text.includes(k)) return;
      const w = favWeightOf(t);
      if (w < FAV_WEIGHT_DEFAULT) return;
      tags.push(t);
      if (w > weight) weight = w;
    });
    return { weight, tags };
  }

  function matchTitleKeywords(info) {
    const t = normalize(info.title || '');
    for (const kw of (settings.titleBlockKeywords || [])) {
      const k = normalize(kw);
      if (k && t.includes(k)) return kw;
    }
    return null;
  }

  function matchChannels(info) {
    const names = [info.channel, info.handle, info.channelId].filter(Boolean).map(normalize);
    for (const ch of (settings.blockChannels || [])) {
      const k = normalize(ch).replace(/^@/, '');
      if (!k) continue;
      if (names.some(n => n === k || n.replace(/^@/, '') === k)) return ch;
    }
    return null;
  }

  function matchDisTags(info) {
    const text = normalize((info.title || '') + ' ' + (info.channel || ''));
    for (const tag of (settings.disTags || [])) {
      const k = normalize(tag);
      if (k && text.includes(k)) return tag;
    }
    return null;
  }

  // ============ 内置中国大陆建政 / 时政评论屏蔽引擎（三层评分 + 防误伤） ============
  const POLITICS_CHANNELS = [
    '文昭谈古论今', '文昭思绪飞扬', '江峰时刻', '江峰漫谈', '王志安', '王局拍案', '王局志安',
    '公子沈', '悉尼奶爸', '多伦多方脸', '多倫多方臉', '李老师不是你老师', '李老師不是你老師',
    '不明白播客', '小岛大浪吹', '小島大浪吹', '政经孙老师', '政經孫老師', '财经冷眼', '財經冷眼',
    '陈破空', '陳破空', '明居正',
    '观察者网', '觀察者網', '沈逸', '金灿荣', '金燦榮', '张维为', '張維為', '司马南', '司馬南',
    '陈平不等式', '陳平不等式', '胡锡进', '胡錫進', '占豪', '磊哥聊政经', '磊哥聊政經',
    '眉山论剑', '眉山論劍', '这就是中国', '這就是中國', '环球时报', '環球時報',
    '五岳散人', '袁腾飞', '袁騰飛', '方舟子', '徐某人', '摄徒日记', '攝徒日記',
    '波特王', '新闻拍案惊奇', '新聞拍案驚奇', '大宇拍案惊奇',
    '老北京茶馆', '老北京茶館', '看中国', '看中國', '新唐人', '大纪元', '大紀元',
    '希望之声', '希望之聲', '美国之音', '美國之音', '自由亚洲', '自由亞洲',
    '德国之声', '德國之聲', 'bbc中文', '法广', '法廣', 'voa中文', 'dw中文',
    'cctv中文国际', '海峡两岸', '海峽兩岸', '新闻联播', '新聞聯播', '焦点访谈', '焦點訪談',
    'lt视界', 'lt視界', '萧茗', '蕭茗', '秦鹏', '秦鵬',
    '章天亮', '天亮时分', '天亮時分', '薇羽看世间', '薇羽看世間', '老灯开讲', '老燈開講',
    '苏小和', '蘇小和', '周周侃', '建民论推墙', '建民論推牆', '吴建民', '吳建民',
    '乐乐法利', '樂樂法利', 'mhyyyy', '马督工', '馬督工',
    '睡前消息', '观视频', '觀視頻', '真实荒漠', '真實荒漠', '柴静', '柴靜',
    '路德社', '郭文贵', '郭文貴', '爆料革命'
  ];

  const POLITICS_CHANNELS_EN_RE = /\b(china uncensored|china insights|china observer|advchina|serpentza|laowhy86|voa chinese)\b/i;

  const POLITICS_STRONG_ZH = [
    '建政', '键政', '鍵政', '中共', '共党', '共黨', '共匪', '党史', '黨史',
    '中南海', '两会', '兩會', '人大代表', '政治局', '政治局常委', '党魁', '黨魁',
    '小粉红', '小粉紅', '粉红', '粉紅', '反贼', '反賊', '润学', '潤學',
    '听床', '聽床', '中南海听床', '中南海聽床', '大外宣', '大内宣', '大內宣',
    '党媒', '黨媒', '官媒', '维稳', '維穩', '白纸运动', '白紙運動', '白纸抗议', '白紙抗議',
    '六四', '天安门事件', '天安門事件', '法轮功', '法輪功', '文革', '文化大革命',
    '战狼外交', '戰狼外交', '东升西降', '東升西降', '中国崩溃', '中國崩潰', '崩溃论', '崩潰論',
    '统战', '統戰', '武统', '武統', '攻台', '台海战争', '台海戰爭', '两岸统一', '兩岸統一', '统一台湾', '統一台灣',
    '中国时政', '中國時政', '大陆时政', '大陸時政', '中国政局', '中國政局',
    '高层内斗', '高層內鬥', '中南海权斗', '中南海權鬥', '修宪连任', '修憲連任',
    '一党专政', '一黨專政', '中国体制', '中國體制', '墙内', '牆內', '墙外', '牆外',
    '支黑', '岁静', '歲靜', '目田', '神友', '兔友',
    '中美博弈', '中美对抗', '中美對抗', '美中对抗', '美中對抗',
    '中美贸易战', '中美貿易戰', '中美关税战', '中美關稅戰', '脱钩断链', '脫鉤斷鏈', '芯片制裁', '晶片制裁'
  ];

  const POLITICS_STRONG_EN_RE = /\b(ccp|chinese communist party|xi jinping|china collapse|china politics|beijing regime|zhongnanhai|tiananmen|taiwan strait|wolf warrior diplomacy|us[- ]china trade war|china sanctions?)\b/gi;

  const POLITICS_STRONG_JP = [
    '中国崩壊', '中国共産党', '習近平', '中国政治', '中国経済崩壊',
    '米中対立', '台湾有事', '戦狼外交', '天安門事件', '中共'
  ];

  const POLITICS_ACTORS_ZH = [
    '习近平', '習近平', '李强', '李強', '蔡奇', '王沪宁', '王滬寧', '王毅',
    '胡锦涛', '胡錦濤', '江泽民', '江澤民', '温家宝', '溫家寶', '李克强', '李克強',
    '毛泽东', '毛澤東', '邓小平', '鄧小平',
    '中国政府', '中國政府', '北京当局', '北京當局', '大陆当局', '大陸當局', '中共当局', '中共當局',
    '国务院', '國務院', '外交部', '国防部', '國防部', '中宣部', '中纪委', '中紀委',
    '国台办', '國台辦', '国安部', '國安部', '解放军', '解放軍',
    '中国', '中國', '大陆', '大陸', '北京', '中美', '美中', '两岸', '兩岸', '台海', '南海', '香港'
  ];

  const POLITICS_ACTORS_EN_RE = /\b(china|chinese|beijing|prc|pla)\b/gi;

  const POLITICS_ACTORS_JP = ['中国', '北京', '中国政府', '人民解放軍'];

  const POLITICS_FRAMES_ZH = [
    '时政', '時政', '政论', '政論', '政经', '政經', '时评', '時評', '政评', '政評',
    '政局', '政坛', '政壇', '官场', '官場', '权斗', '權鬥', '内斗', '內鬥',
    '执政', '執政', '下台', '倒台', '垮台', '独裁', '獨裁', '专制', '專制',
    '极权', '極權', '威权', '威權', '政变', '政變', '反腐', '落马', '落馬',
    '整肃', '整肅', '清洗', '修宪', '修憲', '连任', '連任', '审查', '審查',
    '言论自由', '言論自由', '人权', '人權', '意识形态', '意識形態', '洗脑', '洗腦',
    '制裁', '反制', '关税', '關稅', '贸易战', '貿易戰', '关税战', '關稅戰',
    '外交', '军演', '軍演', '围台', '圍台', '核威慑', '核威懾', '霸权', '霸權',
    '国运', '國運', '体制', '體制', '镇压', '鎮壓', '抗议', '抗議', '示威',
    '民族主义', '民族主義', '共产主义', '共產主義', '社会主义', '社會主義', '马克思主义', '馬克思主義',
    '主权', '主權', '领土', '領土', '台独', '台獨', '港独', '港獨', '国安法', '國安法', '局势', '局勢'
  ];

  const POLITICS_FRAMES_EN_RE = /\b(regime|dictatorship|authoritarian(?:ism)?|totalitarian(?:ism)?|censorship|propaganda|human rights|crackdown|dissidents?|purge|sanctions?|tariffs?|trade war|geopolitics|geopolitical|military drill|communist|communism|ideology|sovereignty)\b/gi;

  const POLITICS_FRAMES_JP = [
    '独裁', '言論統制', '人権', '制裁', '関税', '軍演', '覇権', '政権', '粛清', '弾圧', 'プロパガンダ'
  ];

  const POLITICS_SAFE_GUARD_RE = /钢铁雄心|鋼鐵雄心|\bhoi4\b|维多利亚3|維多利亞3|欧陆风云|歐陸風雲|\beu4\b|群星|\bstellaris\b|文明6|文明7|\bcivilization\b|全面战争|全面戰爭|total war|十字军之王|\bck3\b|\bminecraft\b|\bgenshin\b|原神|星穹铁道|鸣潮|明日方舟|碧蓝档案|蔚蓝档案|\bamv\b|\bmad\b|\bmmd\b|\bost\b|\blive2d\b|\bvtuber\b|\bhololive\b|\bnijisanji\b|翻唱|歌ってみた|手书|手書|鬼畜|实况|實況|通关|通關|攻略|\bmod\b|\bdlc\b/i;

  function findRegexUnique(re, text, limit) {
    const out = [];
    const seen = new Set();
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      const k = normalize(m[0]);
      if (k && !seen.has(k)) {
        seen.add(k);
        out.push(m[0]);
        if (limit && out.length >= limit) break;
      }
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    return out;
  }

  function scorePolitics(info) {
    const titleRaw = String((info && info.title) || '');
    const channelRaw = String((info && info.channel) || '');
    const handleRaw = String((info && info.handle) || '');
    const titleNorm = normalize(titleRaw);
    const chNorm = normalize(channelRaw + ' ' + handleRaw);
    const combinedRaw = titleRaw + ' ' + channelRaw;
    const combinedNorm = normalize(combinedRaw);
    if (!combinedNorm) return { score: 0, tier: 'none', hits: [], label: '' };

    const hits = [];
    let channelHit = '';
    for (const ch of POLITICS_CHANNELS) {
      const nk = normalize(ch);
      if (nk && (chNorm.includes(nk) || titleNorm.includes(nk))) {
        channelHit = ch;
        break;
      }
    }
    if (!channelHit) {
      const mCh = (channelRaw + ' ' + handleRaw + ' ' + titleRaw).match(POLITICS_CHANNELS_EN_RE);
      if (mCh) channelHit = mCh[0];
    }
    if (channelHit) hits.push(channelHit);

    const strongHits = [];
    const seenStrong = new Set();
    for (const kw of POLITICS_STRONG_ZH) {
      const nk = normalize(kw);
      if (nk && titleNorm.includes(nk) && !seenStrong.has(nk)) {
        seenStrong.add(nk);
        strongHits.push(kw);
      }
    }
    for (const kw of POLITICS_STRONG_JP) {
      const nk = normalize(kw);
      if (nk && titleNorm.includes(nk) && !seenStrong.has(nk)) {
        seenStrong.add(nk);
        strongHits.push(kw);
      }
    }
    findRegexUnique(POLITICS_STRONG_EN_RE, combinedRaw, 4).forEach(w => {
      const nk = normalize(w);
      if (!seenStrong.has(nk)) {
        seenStrong.add(nk);
        strongHits.push(w);
      }
    });
    strongHits.slice(0, 3).forEach(h => { if (!hits.includes(h)) hits.push(h); });

    const actorHits = [];
    for (const kw of POLITICS_ACTORS_ZH) {
      const nk = normalize(kw);
      if (nk && titleNorm.includes(nk)) { actorHits.push(kw); break; }
    }
    if (!actorHits.length) {
      for (const kw of POLITICS_ACTORS_JP) {
        const nk = normalize(kw);
        if (nk && titleNorm.includes(nk)) { actorHits.push(kw); break; }
      }
    }
    if (!actorHits.length) {
      const mA = findRegexUnique(POLITICS_ACTORS_EN_RE, titleRaw, 1);
      if (mA.length) actorHits.push(mA[0]);
    }
    const actorHit = actorHits.length > 0;
    if (actorHit && !hits.includes(actorHits[0])) hits.push(actorHits[0]);

    // Layer B 严格限定：仅当命中中国大陆相关人物/机构/地域时，才统计政治框架词
    const frameHits = [];
    if (actorHit) {
      const seenFrame = new Set();
      for (const kw of POLITICS_FRAMES_ZH) {
        const nk = normalize(kw);
        if (nk && titleNorm.includes(nk) && !seenFrame.has(nk)) {
          seenFrame.add(nk);
          frameHits.push(kw);
          if (frameHits.length >= 3) break;
        }
      }
      if (frameHits.length < 3) {
        for (const kw of POLITICS_FRAMES_JP) {
          const nk = normalize(kw);
          if (nk && titleNorm.includes(nk) && !seenFrame.has(nk)) {
            seenFrame.add(nk);
            frameHits.push(kw);
            if (frameHits.length >= 3) break;
          }
        }
      }
      if (frameHits.length < 3) {
        findRegexUnique(POLITICS_FRAMES_EN_RE, titleRaw, 3 - frameHits.length).forEach(w => {
          const nk = normalize(w);
          if (!seenFrame.has(nk)) {
            seenFrame.add(nk);
            frameHits.push(w);
          }
        });
      }
      frameHits.slice(0, 2).forEach(h => { if (!hits.includes(h)) hits.push(h); });
    }

    const comboScore = actorHit ? (2 + Math.min(frameHits.length, 3) * 2) : 0;
    const safePenalty = (!channelHit && strongHits.length === 0 && POLITICS_SAFE_GUARD_RE.test(titleRaw)) ? 2 : 0;
    const score = (channelHit ? 5 : 0)
      + (strongHits.length ? 4 : 0)
      + comboScore
      - safePenalty;

    const tier = channelHit ? 'channel' : (strongHits.length ? 'strong' : (score >= 4 ? 'combo' : 'none'));
    const label = hits.slice(0, 2).join('+');
    return { score, tier, hits, label };
  }

  function matchPolitics(info) {
    const res = scorePolitics(info);
    return res.score >= 4 ? res : null;
  }

  function isPoliticsEnabled() {
    if (!settings || settings.hidePolitics === false) return false;
    const i18n = getI18n();
    if (i18n && typeof i18n.getLang === 'function' && i18n.getLang() !== 'zh-CN') return false;
    return true;
  }

  function unhidePoliticsCards() {
    const restore = (c) => {
      if (!c || !c.style) return;
      if (c.getAttribute && c.getAttribute('data-ytopt-hidden') !== 'politics') return;
      c.style.display = '';
      if (c.removeAttribute) {
        c.removeAttribute('data-ytopt-hidden');
        c.removeAttribute('data-ytopt-detail');
      }
      hiddenCards.delete(c);
    };
    Array.from(hiddenCards).forEach(restore);
    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-ytopt-hidden="politics"]').forEach(restore);
    }
    reflowHomeGrid();
  }

  function processPoliticsShorts() {
    if (!settings || !settings.enabled || !isPoliticsEnabled() || settings.hideShorts || pausedUntilNav) return;
    if (!inFilterScope({ closest: () => null })) return;
    if (typeof document.querySelectorAll !== 'function') return;
    document.querySelectorAll('ytm-shorts-lockup-view-model, ytm-shorts-lockup-view-model-v2, ytd-reel-item-renderer').forEach(el => {
      if (el.getAttribute && el.getAttribute('data-ytopt-hidden')) return;
      const tEl = el.querySelector ? el.querySelector('a[title], #video-title, h3, span.yt-core-attributed-string') : null;
      const title = tEl ? (tEl.getAttribute && tEl.getAttribute('title') || tEl.textContent || '').trim() : '';
      if (!title) return;
      const pol = matchPolitics({ title, channel: '' });
      if (pol) hideCard(el, 'politics', pol.label);
    });
  }

  function matchSuppressedTopic(info) {
    if (!settings.dislikeSuppress) return null;
    const title = normalizeForMatch(info.title || '');
    if (!title) return null;
    let best = null;
    for (const [k, v] of Object.entries(settings.dislikeTopics || {})) {
      const weight = Number(v) || 0;
      if (weight < MIN_SUPPRESS_WEIGHT) continue;
      const nk = normalizeForMatch(k);
      if (nk.length < 2 || !title.includes(nk)) continue;
      if (!best || weight > best.weight) best = { key: k, weight };
    }
    return best;
  }

  function matchSuppressedChannel(info) {
    if (!settings.dislikeSuppress) return null;
    const keys = [info.handle, info.channel, info.channelId].filter(Boolean);
    for (const [k, v] of Object.entries(settings.dislikeChannels || {})) {
      if ((Number(v) || 0) < 2) continue;
      const nk = normalize(k).replace(/^@/, '');
      if (keys.some(x => normalize(x).replace(/^@/, '') === nk)) return k;
    }
    return null;
  }

  function markCard(card, favWeight) {
    if (!settings.markFav) return;
    if (card.querySelector('.ytopt-badge')) return;
    ensureRelative(card);
    const badge = document.createElement('span');
    badge.className = 'ytopt-badge';
    badge.textContent = _t('card.favBadge', null, '❤ 为你推荐');
    if (favWeight) badge.title = _t('card.favBadgeTitle', { weight: favWeight }, '喜欢的标签权重 ' + favWeight);
    card.appendChild(badge);
  }

  function ensureRelative(card) {
    try {
      if (typeof getComputedStyle === 'function' && getComputedStyle(card).position === 'static') {
        card.style.position = 'relative';
      }
    } catch (e) { /* ignore */ }
  }

  // ============ 兴趣聚类打标 + UCB 探索 ============
  function getActivePushTerms() {
    if (!InterestML || !settings) return [];
    const model = settings.interestModel;
    const edits = settings.interestEdits || {};
    const extra = settings.interestExtra || [];
    const custom = settings.interestCustomClusters || [];
    const key = [
      model ? model.updatedAt || model.k || 0 : 0,
      Object.keys(edits).length,
      extra.join(','),
      custom.length
    ].join('|');
    if (pushTermsCache && pushTermsKey === key) return pushTermsCache;
    try {
      const terms = InterestML.pushTerms(model, edits, extra);
      pushTermsCache = Array.isArray(terms) ? terms : [];
      pushTermsKey = key;
    } catch (e) {
      pushTermsCache = [];
    }
    return pushTermsCache;
  }

  function markInterestCard(card, info, explorePlan) {
    if (!InterestML || !settings || settings.markInterest === false) return;
    if (card.querySelector('.ytopt-badge-interest, .ytopt-badge-explore')) return;
    const docObj = {
      title: info.title || '',
      tags: extractHashtags(info.title).concat(extractBracketTopics(info.title)),
      author: info.channel || '',
      tname: ''
    };

    // 1) 推送词条直接命中
    const pTerms = getActivePushTerms();
    if (pTerms.length) {
      try {
        const res = InterestML.matchTerms(docObj, pTerms);
        const hits = (res && Array.isArray(res.hits)) ? res.hits : [];
        if (hits.length) {
          ensureRelative(card);
          const badge = document.createElement('span');
          badge.className = 'ytopt-badge-interest';
          badge.textContent = '🎯 ' + String(hits[0]).slice(0, 10);
          badge.title = _t('card.interestTermTitle', { terms: hits.slice(0, 4).join('、') }, '命中兴趣词条：' + hits.slice(0, 4).join('、'));
          card.appendChild(badge);
          return;
        }
      } catch (e) { /* ignore */ }
    }

    // 2) 模型打分
    const model = settings.interestModel;
    if (!model) return;
    let sc = null;
    try {
      sc = InterestML.scoreVideo(model, docObj);
    } catch (e) {
      return;
    }
    if (!sc) return;

    const minScore = Number.isFinite(Number(settings.interestMinScore)) ? Number(settings.interestMinScore) : 0.45;
    // UCB 探索位：命中欠曝光兴趣簇且预算未用完
    if (explorePlan && explorePlan.ok && explorePlan.budget > 0 &&
        sc.cluster === explorePlan.exploreCluster && exploredKeys.size < explorePlan.budget) {
      const k = info.key || info.title;
      if (!exploredKeys.has(k)) {
        exploredKeys.add(k);
        ensureRelative(card);
        const badge = document.createElement('span');
        badge.className = 'ytopt-badge-explore';
        badge.textContent = _t('card.exploreBadge', null, '🧭 探索');
        const labelPart = sc.label ? _t('card.exploreLabelWrap', { label: sc.label }, '（' + sc.label + '）') : '';
        badge.title = _t('card.exploreBadgeTitle', { cluster: sc.cluster, label: labelPart }, '冷门兴趣探索簇 #' + sc.cluster + labelPart);
        card.appendChild(badge);
        card.setAttribute('data-ytopt-explore-cluster', String(sc.cluster));
        bumpExploreStat(sc.cluster, 'n');
        return;
      }
    }

    if (sc.score >= minScore) {
      ensureRelative(card);
      const pct = Math.round(sc.score * 100);
      const badge = document.createElement('span');
      badge.className = 'ytopt-badge-interest';
      badge.textContent = _t('card.interestBadge', { pct }, '🎯 兴趣 ' + pct + '%');
      const detail = [];
      if (sc.label) detail.push(_t('card.interestCluster', { label: sc.label }, '簇：' + sc.label));
      if (Array.isArray(sc.terms) && sc.terms.length) detail.push(_t('card.interestTerms', { terms: sc.terms.slice(0, 4).join('、') }, '词：' + sc.terms.slice(0, 4).join('、')));
      if (detail.length) badge.title = detail.join(' · ');
      card.appendChild(badge);
    }
  }

  function bumpExploreStat(clusterId, kind) {
    if (!InterestML || !settings) return;
    const stats = InterestML.bumpStat(Object.assign({}, settings.exploreStats || {}), clusterId, kind);
    settings.exploreStats = stats;
    safeSend({ type: 'saveSettings', settings: { exploreStats: stats } });
  }

  function currentExplorePlan() {
    if (!InterestML || !settings || !settings.interestModel) return null;
    const rate = settings.insight && Number.isFinite(Number(settings.insight.explore))
      ? Number(settings.insight.explore) : 0.2;
    if (rate <= 0) return null;
    try {
      return InterestML.planExplore(settings.interestModel, settings.exploreStats || {}, { rate });
    } catch (e) {
      return null;
    }
  }

  // ============ 主判定 ============
  function processCard(card, explorePlan) {
    if (!settings || !settings.enabled) return;
    if (!card || !card.isConnected) return;
    if (card.getAttribute('data-ytopt-hidden')) return;

    const info = extractInfo(card);
    if (!info) return;
    const dismissKey = info.key || info.title;

    if (!inFilterScope(card)) return;

    // 0) 这一页已经手动点过「不感兴趣」：保持隐藏
    if (dismissedKeys.has(dismissKey)) {
      hideCard(card, 'manual');
      return;
    }

    // 1) 屏蔽频道
    if (settings.hideBlack !== false) {
      const chHit = matchChannels(info);
      if (chHit) {
        hideCard(card, 'channel', chHit);
        return;
      }
    }

    const fav = favMatch(info);

    // 2) 不喜欢的标签
    if (settings.hideDis !== false && settings.disTags && settings.disTags.length) {
      const disHit = matchDisTags(info);
      if (disHit && fav.weight < LIKE_PROTECT_WEIGHT) {
        hideCard(card, 'distag', disHit);
        return;
      }
    }

    // 3) 不感兴趣学习：主题词权重 > 喜欢权重才隐藏
    const topic = matchSuppressedTopic(info);
    if (topic && topic.weight > fav.weight) {
      hideCard(card, 'topic', topic.key + ' ×' + topic.weight);
      return;
    }

    // 4) 不感兴趣的频道（点过两次）
    const chDis = matchSuppressedChannel(info);
    if (chDis && fav.weight < LIKE_PROTECT_WEIGHT) {
      hideCard(card, 'dischannel', chDis);
      return;
    }

    // 5) 标题屏蔽关键词（喜欢权重 ≥7 时保留）
    if (settings.hideTitleBlock !== false) {
      const kw = matchTitleKeywords(info);
      if (kw && fav.weight < LIKE_PROTECT_WEIGHT) {
        hideCard(card, 'keyword', kw);
        return;
      }
    }

    // 5.5) 内置建政 / 时政屏蔽（仅限简体中文界面，喜欢权重 ≥7 时保留）
    if (isPoliticsEnabled()) {
      const pol = matchPolitics(info);
      if (pol && fav.weight < LIKE_PROTECT_WEIGHT) {
        hideCard(card, 'politics', pol.label);
        return;
      }
    }

    // 6) 打标（喜欢 + 兴趣聚类/探索）
    if (fav.weight > 0) markCard(card, fav.weight);
    markInterestCard(card, info, explorePlan);
  }

  function inFilterScope(card) {
    const path = location.pathname;
    if (path === '/' || path === '') return true;
    if (path.startsWith('/results')) return true;
    if (path.startsWith('/feed/')) return true;
    if (path.startsWith('/watch')) {
      return !!settings.hideRelated && !!(card && card.closest && card.closest(
        '#secondary, ytd-watch-next-secondary-results-renderer, ' +
        'ytm-watch-next-secondary-results-renderer, ytm-item-section-renderer'
      ));
    }
    return false;
  }

  function processAll(root) {
    if (!settings || !settings.enabled || pausedUntilNav) return;
    processShorts();
    processPoliticsShorts();
    const explorePlan = currentExplorePlan();
    findCards(root).forEach(card => {
      if (processed.has(card) && card.getAttribute('data-ytopt-hidden')) return;
      processed.add(card);
      processCard(card, explorePlan);
    });
    reflowHomeGrid();
  }

  // ============ 不感兴趣学习 ============
  const TOPIC_STOPWORDS = new Set(['视频', '官方', '完整版', '合集', '直播', '预告', '花絮', '字幕',
    '中字', '双语', '高清', '4k', '1080p', 'shorts', 'short', 'video', 'official', 'live', 'mv']);

  const EN_TOPIC_STOP = new Set([
    'the', 'and', 'for', 'with', 'from', 'this', 'that', 'your', 'have', 'will',
    'what', 'when', 'where', 'which', 'their', 'there', 'about', 'would', 'could',
    'should', 'into', 'over', 'after', 'before', 'just', 'very', 'more', 'some',
    'such', 'only', 'also', 'than', 'then', 'them', 'they', 'been', 'were', 'being',
    'does', 'dont', 'cant', 'wont', 'here', 'most', 'much', 'many', 'even', 'back',
    'down', 'make', 'made', 'like', 'time', 'year', 'years', 'world', 'first', 'last',
    'every', 'still', 'never', 'really', 'actually', 'things', 'thing', 'people',
    'someone', 'something', 'video', 'official', 'full', 'live', 'shorts', 'youtube',
    'how', 'why', 'who', 'are', 'was', 'not', 'but', 'all', 'out', 'new', 'now',
    'day', 'one', 'two', 'top', 'best', 'part', 'you', 'our', 'his', 'her', 'its'
  ]);

  function isWeakTopic(k) {
    const s = String(k || '').trim();
    if (!s) return true;
    if (/^第[一二三四五六七八九十百0-9]{1,3}[集期话回季章节]/.test(s)) return true;
    if (/^[0-9]+$/.test(s)) return true;
    if (TOPIC_STOPWORDS.has(normalize(s))) return true;
    return false;
  }

  function isDeletedWord(word) {
    const key = normalize(word);
    if (!key) return false;
    return Object.keys(settings.deletedDislikeWords || {}).some(k => normalize(k) === key);
  }

  function markWordDeleted(word) {
    const name = String(word == null ? '' : word).trim();
    if (!name) return;
    if (!settings.deletedDislikeWords) settings.deletedDislikeWords = {};
    const key = normalize(name);
    const existing = Object.keys(settings.deletedDislikeWords).find(k => normalize(k) === key);
    settings.deletedDislikeWords[existing || name] = Date.now();
  }

  function restoreDeletedWord(word) {
    const key = normalize(word);
    let hit = false;
    Object.keys(settings.deletedDislikeWords || {}).forEach(k => {
      if (normalize(k) === key) { delete settings.deletedDislikeWords[k]; hit = true; }
    });
    return hit;
  }

  function extractHashtags(text) {
    const out = [];
    const re = /#([\u4e00-\u9fa5A-Za-z0-9_\-]{2,20})#?/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const t = m[1].trim();
      if (t && !out.includes(t)) out.push(t);
      if (out.length >= 8) break;
    }
    return out;
  }

  function extractBracketTopics(text) {
    const out = [];
    const re = /[【\[《（(「]([^【】\[\]《》（）()「」]{2,16})[】\]》）)」]/g;
    let m;
    while ((m = re.exec(String(text || '')))) {
      const t = m[1].trim();
      if (t && t.length >= 2 && t.length <= 16 && !out.includes(t)) out.push(t);
      if (out.length >= 6) break;
    }
    return out;
  }

  function recordDislikeTags(tags, delta) {
    const tagsMap = settings.dislikeTags || (settings.dislikeTags = {});
    const added = {};
    for (const raw of (tags || [])) {
      const t = String(raw == null ? '' : raw).trim().replace(/^#|#$/g, '');
      if (!t || t.length > 20) continue;
      if (isWeakTopic(t) || isDeletedWord(t)) continue;
      const key = Object.keys(tagsMap).find(k => normalize(k) === normalize(t)) || t;
      tagsMap[key] = (Number(tagsMap[key]) || 0) + 1;
      added[key] = (added[key] || 0) + 1;
    }
    if (delta) Object.entries(added).forEach(([k, w]) => { delta[k] = (delta[k] || 0) + w; });
    return added;
  }

  function learnTopicsFromTitle(title, delta) {
    const learned = [];
    const add = (word, weight) => {
      const k = String(word || '').trim();
      if (k.length < 2 || k.length > 20) return;
      if (isWeakTopic(k) || isDeletedWord(k)) return;
      if (learned.includes(k)) return;
      settings.dislikeTopics[k] = (Number(settings.dislikeTopics[k]) || 0) + weight;
      delta.topics[k] = (delta.topics[k] || 0) + weight;
      learned.push(k);
    };
    extractHashtags(title).forEach(t => add(t, 2));
    extractBracketTopics(title).forEach(t => add(t, 2));

    // YouTube 标题通常不带 # 或【】，没有抽到主题词时回退到有意义的英文词/中文短语（最多 3 个）
    if (learned.length === 0) {
      const rawTitle = String(title || '');
      const fallback = [];
      const pushFallback = (w) => {
        const s = String(w || '').trim();
        if (!s || fallback.length >= 3) return;
        if (fallback.some(x => normalize(x) === normalize(s))) return;
        if (isWeakTopic(s) || isDeletedWord(s)) return;
        fallback.push(s);
      };

      const enMatches = rawTitle.match(/[A-Za-z][A-Za-z0-9+#.-]{2,19}/g) || [];
      for (const rawW of enMatches) {
        const w = rawW.replace(/[.-]+$/, '');
        if (w.length < 3) continue;
        if (EN_TOPIC_STOP.has(normalize(w))) continue;
        pushFallback(w);
        if (fallback.length >= 3) break;
      }

      if (fallback.length < 3) {
        const parts = rawTitle.split(/[\s\-_|/\\:：·•,，.。!！?？()（）[\]【】《》「」"'“”‘’]+/);
        for (const p of parts) {
          const s = p.trim();
          if (!/^[\u4e00-\u9fa5]{2,10}$/.test(s)) continue;
          pushFallback(s);
          if (fallback.length >= 3) break;
        }
      }

      fallback.forEach(t => add(t, 2));
    }

    return learned;
  }

  function learnDislike(info) {
    if (!info || !info.title) return null;
    if (!settings.dislikedTitles) settings.dislikedTitles = [];
    if (!settings.recentActions) settings.recentActions = [];
    if (!settings.dislikeTopics) settings.dislikeTopics = {};
    if (!settings.dislikeChannels) settings.dislikeChannels = {};

    const delta = { topics: {}, channels: {}, tags: {} };
    if (!settings.dislikedTitles.includes(info.title)) {
      settings.dislikedTitles.push(info.title);
    }

    const learned = learnTopicsFromTitle(info.title, delta);
    recordDislikeTags(extractHashtags(info.title).concat(extractBracketTopics(info.title)), delta.tags);

    if (info.channel) {
      settings.dislikeChannels[info.channel] = (Number(settings.dislikeChannels[info.channel]) || 0) + 1;
      delta.channels[info.channel] = (delta.channels[info.channel] || 0) + 1;
    }

    const action = {
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
      ts: Date.now(),
      kind: 'dislike',
      title: info.title.slice(0, 120),
      channel: info.channel || '',
      topics: delta.topics,
      channels: delta.channels,
      tags: delta.tags
    };
    settings.recentActions.push(action);
    if (settings.recentActions.length > 50) settings.recentActions = settings.recentActions.slice(-50);

    const suggestions = analyzeCommonWords();
    if (suggestions.length) {
      settings.suggestedKeywords = [...new Set([...(settings.suggestedKeywords || []), ...suggestions])];
    }

    settings.lastLearn = {
      ts: Date.now(),
      title: info.title.slice(0, 60),
      words: learned.slice(0, 4),
      channel: info.channel || ''
    };

    savePatch({
      dislikedTitles: settings.dislikedTitles,
      dislikeTopics: settings.dislikeTopics,
      dislikeChannels: settings.dislikeChannels,
      dislikeTags: settings.dislikeTags,
      recentActions: settings.recentActions,
      suggestedKeywords: settings.suggestedKeywords,
      lastLearn: settings.lastLearn
    });

    const bits = [];
    if (learned.length) bits.push(_t('toast.learnTopics', { words: learned.slice(0, 3).join('、') }, '已记主题：' + learned.slice(0, 3).join('、')));
    if (info.channel) bits.push(_t('toast.learnChannel', { count: settings.dislikeChannels[info.channel] }, '频道 ×' + settings.dislikeChannels[info.channel]));
    return { action, learned, suggestions, text: bits.join('；') || _t('toast.learnDefault', null, '已记录不感兴趣') };
  }

  const COMMON_STOP = new Set(['the', 'and', 'for', 'you', 'your', 'this', 'that', 'with', 'from',
    '视频', '官方', '完整版', '高清', '合集', '直播']);

  function analyzeCommonWords() {
    const titles = (settings.dislikedTitles || []).slice(-40);
    if (titles.length < 3) return [];
    const counts = new Map();
    titles.forEach(t => {
      const seen = new Set();
      // 中文字符紧凑 3..5 字 n-gram（跳过纯英文，避免切出 cry/ryp/ypt 碎片）
      const cjkRuns = normalizeForMatch(t).match(/[\u4e00-\u9fa5]+/g) || [];
      const s = cjkRuns.join('');
      for (let len = 3; len <= 5; len++) {
        for (let i = 0; i + len <= s.length; i++) {
          const sub = s.slice(i, i + len);
          if (seen.has(sub)) continue;
          seen.add(sub);
          counts.set(sub, (counts.get(sub) || 0) + 1);
        }
      }
      // 英文完整词统计，避免跨词拼出碎片
      const words = normalize(t).match(/[a-z][a-z0-9]{3,19}/g) || [];
      words.forEach(w => {
        if (EN_TOPIC_STOP.has(w) || seen.has(w)) return;
        seen.add(w);
        counts.set(w, (counts.get(w) || 0) + 1);
      });
    });
    const min = Math.max(3, Math.ceil(titles.length * 0.5));
    return [...counts.entries()]
      .filter(([w, n]) => n >= min && !COMMON_STOP.has(w) && !EN_TOPIC_STOP.has(w) && !isDeletedWord(w))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([w]) => w);
  }

  function undoAction(id) {
    const list = settings.recentActions || [];
    const idx = list.findIndex(a => a && a.id === id);
    if (idx < 0) return false;
    const a = list[idx];
    Object.entries(a.topics || {}).forEach(([k, w]) => {
      const next = (Number(settings.dislikeTopics[k]) || 0) - Number(w || 0);
      if (next > 0) settings.dislikeTopics[k] = next; else delete settings.dislikeTopics[k];
    });
    Object.entries(a.channels || {}).forEach(([k, w]) => {
      const next = (Number(settings.dislikeChannels[k]) || 0) - Number(w || 0);
      if (next > 0) settings.dislikeChannels[k] = next; else delete settings.dislikeChannels[k];
    });
    Object.entries(a.tags || {}).forEach(([k, w]) => {
      const next = (Number(settings.dislikeTags[k]) || 0) - Number(w || 0);
      if (next > 0) settings.dislikeTags[k] = next; else delete settings.dislikeTags[k];
    });
    list.splice(idx, 1);
    savePatch({
      dislikeTopics: settings.dislikeTopics,
      dislikeChannels: settings.dislikeChannels,
      dislikeTags: settings.dislikeTags,
      recentActions: settings.recentActions
    });
    return true;
  }

  // ============ 观看语料采集与自动训练 ============
  function readFreshMetaKeywords(vid) {
    if (!vid) return [];
    const metaVidEl = document.querySelector('meta[itemprop="videoId"]');
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    let isFresh = false;
    if (metaVidEl || canonicalEl) {
      const metaVid = metaVidEl ? String(metaVidEl.getAttribute('content') || metaVidEl.content || '').trim() : '';
      const canonHref = canonicalEl ? String(canonicalEl.getAttribute('href') || canonicalEl.href || '').trim() : '';
      const canonVid = extractVideoId(canonHref);
      if ((metaVid && metaVid === vid) || (canonVid && canonVid === vid)) {
        isFresh = true;
      }
    } else if (initialLandingVid && initialLandingVid === vid) {
      isFresh = true;
    }
    if (!isFresh) return [];
    const metaKw = document.querySelector('meta[name="keywords"]');
    const raw = metaKw ? (metaKw.getAttribute('content') || metaKw.content || '') : '';
    if (!raw) return [];
    return raw.split(',').map(s => s.trim()).filter(Boolean).slice(0, 12);
  }

  function currentVideoInfo() {
    if (!/^\/watch/.test(location.pathname)) return null;
    const titleEl = document.querySelector('h1 yt-formatted-string, h1.title yt-formatted-string, ytd-watch-metadata h1, .slim-video-information-title');
    const title = titleEl ? (titleEl.textContent || '').trim() : '';
    if (!title) return null;
    const chanEl = document.querySelector('#owner #channel-name a, ytd-channel-name a, ytm-slim-owner-renderer a');
    const channel = chanEl ? (chanEl.textContent || '').trim() : '';
    const href = location.href;
    const vid = extractVideoId(href);

    const domHashtags = [];
    document.querySelectorAll(
      'ytd-watch-metadata a[href^="/hashtag/"], #super-title a[href^="/hashtag/"], ' +
      '#info-strings a[href^="/hashtag/"], #description-inline-expander a[href^="/hashtag/"], ' +
      'ytm-slim-video-metadata-section-renderer a[href^="/hashtag/"]'
    ).forEach(a => {
      const t = (a.textContent || '').trim().replace(/^#+/, '').trim();
      if (t && t.length >= 2 && !domHashtags.includes(t)) domHashtags.push(t);
    });

    const metaTags = readFreshMetaKeywords(vid);
    const tags = [...new Set(domHashtags.concat(metaTags, extractHashtags(title), extractBracketTopics(title)))].slice(0, 16);
    const descEl = document.querySelector('#description-inline-expander, ytd-text-inline-expander #snippet-text, #description');
    const desc = descEl ? (descEl.textContent || '').trim().slice(0, 500) : '';
    return { title, channel, handle: '', channelId: '', href, vid, key: href, tags, desc };
  }

  function scheduleWatchRecord() {
    clearTimeout(watchTimer);
    if (!settings || !settings.enabled || settings.interestLearning === false) return;
    if (!/^\/watch/.test(location.pathname)) return;
    const vid = extractVideoId(location.href);
    if (!vid || vid === lastWatchVid) return;
    watchTimer = setTimeout(async () => {
      const info = currentVideoInfo();
      if (!info || !info.vid || info.vid === lastWatchVid) return;
      lastWatchVid = info.vid;
      const resp = await safeSend({
        type: 'recordWatch',
        record: {
          vid: info.vid,
          title: info.title,
          author: info.channel,
          tags: info.tags,
          tname: '',
          kind: 'watch'
        }
      });
      if (resp && resp.ok) {
        // 同步最新语料并按阈值自动重训
        const fresh = await safeSend({ type: 'getSettings' });
        if (fresh && fresh.ok && fresh.settings) {
          settings.watchLog = fresh.settings.watchLog;
          settings.learnedTags = fresh.settings.learnedTags;
          maybeAutoTrainInterest();
        }
      }
    }, 10000);
  }

  function maybeAutoTrainInterest() {
    if (!InterestML || !settings || !Array.isArray(settings.watchLog)) return;
    const n = settings.watchLog.length;
    if (n < 6) return;
    const prevN = settings.interestModel && settings.interestModel.corpusSize ? settings.interestModel.corpusSize : 0;
    if (prevN > 0 && n - prevN < 5) return;
    try {
      const negatives = (settings.recentActions || []).map(a => ({ title: a.title || '', tags: Object.keys(a.tags || {}), author: a.channel || '' }));
      const built = InterestML.buildProfile(settings.watchLog, { negatives });
      const profile = built && built.ok ? built.profile : null;
      if (profile) {
        profile.corpusSize = n;
        profile.updatedAt = Date.now();
        const custom = settings.interestCustomClusters || [];
        const finalModel = custom.length ? InterestML.mergeCustomClusters(profile, custom) : profile;
        settings.interestModel = finalModel;
        savePatch({ interestModel: finalModel });
        pushTermsCache = null;
      }
    } catch (e) {
      console.warn(LOG, '自动训练兴趣模型失败:', e && e.message);
    }
  }

  // ============ 本地洞察：垃圾评论折叠 ============
  function getAppealWords(appeals) {
    if (!Insight || typeof Insight.learnFromAppeals !== 'function') return [];
    const list = Array.isArray(appeals) ? appeals : [];
    const key = list.length + '|' + (list[list.length - 1] || '');
    if (appealWordsCache && appealWordsKey === key) return appealWordsCache;
    try {
      appealWordsCache = Insight.learnFromAppeals(list);
      appealWordsKey = key;
    } catch (e) {
      appealWordsCache = [];
    }
    return appealWordsCache;
  }

  function scanComments() {
    if (!Insight || !settings || !settings.enabled) return;
    if (!/^\/watch/.test(location.pathname)) return;
    const conf = settings.insight || {};
    if (conf.commentGuard === false) return;
    const foldAt = Number.isFinite(Number(conf.spamFoldAt)) ? Number(conf.spamFoldAt) : 0.55;
    const appeals = Array.isArray(settings.spamAppeals) ? settings.spamAppeals : [];
    const appealWords = getAppealWords(appeals);

    document.querySelectorAll(COMMENT_SELECTORS).forEach(node => {
      if (node.getAttribute('data-ytopt-comment-checked')) return;
      const bodyEl = node.querySelector('#content-text, yt-attributed-string#content-text');
      if (!bodyEl) return;
      const text = (bodyEl.textContent || '').trim();
      if (!text) return;
      node.setAttribute('data-ytopt-comment-checked', '1');
      if (appeals.includes(text)) return;

      let res = null;
      try { res = Insight.scoreComment(text, { foldAt, appealWords }); } catch (e) { return; }
      if (!res || !res.fold) return;

      const reason = (res.hits || []).filter(h => h.weight > 0).map(h => h.note).slice(0, 2).join('、') || _t('card.spamDefaultReason', null, '可疑特征');
      const pct = Math.round(res.score * 100);
      bodyEl.classList.add('ytopt-comment-body-hidden');

      const bar = document.createElement('div');
      bar.className = 'ytopt-spam-fold';
      const label = document.createElement('span');
      label.textContent = _t('card.spamLabel', { reason, pct }, '🚫 疑似广告/刷屏（' + reason + '，' + pct + '%）已折叠');
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.setAttribute('data-act', 'toggle');
      toggleBtn.textContent = _t('common.expand', null, '展开');
      const appealBtn = document.createElement('button');
      appealBtn.type = 'button';
      appealBtn.setAttribute('data-act', 'appeal');
      appealBtn.textContent = _t('card.spamAppeal', null, '不是广告');
      bar.appendChild(label);
      bar.appendChild(toggleBtn);
      bar.appendChild(appealBtn);

      toggleBtn.addEventListener('click', (e) => {
        const hidden = bodyEl.classList.toggle('ytopt-comment-body-hidden');
        e.target.textContent = hidden ? _t('common.expand', null, '展开') : _t('common.collapse', null, '收起');
      });
      appealBtn.addEventListener('click', async () => {
        bodyEl.classList.remove('ytopt-comment-body-hidden');
        bar.remove();
        await safeSend({ type: 'learnSpamAppeal', text });
        if (!Array.isArray(settings.spamAppeals)) settings.spamAppeals = [];
        if (!settings.spamAppeals.includes(text)) settings.spamAppeals.push(text);
        appealWordsCache = null;
        showToast(_t('toast.spamAppealed', null, '已标记为正常评论，后续不再折叠'));
      });
      bodyEl.insertAdjacentElement('beforebegin', bar);
    });
  }

  // ============ 本地洞察：视频速览卡 ============
  function getSimilarSpace() {
    if (!InterestML || !settings || !Array.isArray(settings.watchLog) || settings.watchLog.length < 4) return null;
    const key = settings.watchLog.length + '|' + (settings.watchLog[settings.watchLog.length - 1] || {}).ts;
    if (similarSpace && similarSpaceKey === key) return similarSpace;
    try {
      similarSpace = InterestML.makeSpace(settings.watchLog);
      similarSpaceKey = key;
    } catch (e) {
      similarSpace = null;
    }
    return similarSpace;
  }

  function safeSampleFrameTags() {
    if (!Insight || !settings || !settings.insight || settings.insight.frameType === false) return null;
    const video = document.querySelector('#movie_player video.html5-main-video, video.html5-main-video');
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return null;
    try {
      const c = document.createElement('canvas');
      c.width = 64; c.height = 36;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(video, 0, 0, c.width, c.height);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      const feat = Insight.frameFeatures({ data, width: c.width, height: c.height });
      return Insight.describeFrames([feat]);
    } catch (e) {
      return null;
    }
  }

  function removeSummaryCard() {
    const old = document.querySelector('.ytopt-summary-card');
    if (old) old.remove();
  }

  function renderSummaryCard() {
    if (!Insight || !settings || !settings.enabled) return;
    if (!/^\/watch/.test(location.pathname)) { removeSummaryCard(); return; }
    if (settings.insight && settings.insight.summary === false) { removeSummaryCard(); return; }

    const host = document.querySelector('#secondary-inner');
    if (!host) return;
    const info = currentVideoInfo();
    if (!info) return;

    const existing = host.querySelector('.ytopt-summary-card');
    if (existing && existing.getAttribute('data-vid') === info.vid) return;
    if (existing) existing.remove();

    const comments = [];
    document.querySelectorAll('#content-text').forEach((el, i) => {
      if (i < 12) {
        const t = (el.textContent || '').trim();
        if (t) comments.push(t);
      }
    });

    const summary = Insight.summarizeVideo({
      title: info.title,
      desc: info.desc,
      parts: [],
      comments,
      tags: info.tags
    });

    const space = getSimilarSpace();
    const simVideos = (space && InterestML)
      ? InterestML.similarVideos(space, { vid: info.vid, title: info.title, tags: info.tags, author: info.channel }, 3, { minScore: 0.15 })
      : null;
    const simUps = (space && InterestML)
      ? InterestML.similarUps(space, { vid: info.vid, title: info.title, tags: info.tags, author: info.channel }, 3, { minCount: 2 })
      : null;
    const frameDesc = safeSampleFrameTags();

    const card = document.createElement('div');
    card.className = 'ytopt-summary-card';
    card.setAttribute('data-vid', info.vid || '');

    const head = document.createElement('div');
    head.className = 'ytopt-sum-head';
    const headTitle = document.createElement('span');
    headTitle.textContent = _t('card.summaryTitle', null, '🧠 本机速览');
    const toggleBtn = document.createElement('button');
    toggleBtn.type = 'button';
    toggleBtn.className = 'ytopt-sum-toggle';
    toggleBtn.textContent = _t('common.collapse', null, '收起');
    head.appendChild(headTitle);
    head.appendChild(toggleBtn);

    const body = document.createElement('div');
    body.className = 'ytopt-sum-body';

    const bulletsDiv = document.createElement('div');
    bulletsDiv.className = 'ytopt-sum-bullets';
    summary.bullets.forEach(b => {
      const line = document.createElement('div');
      line.textContent = '• ' + b;
      bulletsDiv.appendChild(line);
    });
    body.appendChild(bulletsDiv);

    if (frameDesc && frameDesc.tags && frameDesc.tags.length) {
      const tagsDiv = document.createElement('div');
      tagsDiv.className = 'ytopt-sum-tags';
      frameDesc.tags.forEach(t => {
        const sp = document.createElement('span');
        sp.textContent = t;
        tagsDiv.appendChild(sp);
      });
      body.appendChild(tagsDiv);
    }

    if (simVideos && simVideos.ok && simVideos.items.length) {
      const sub = document.createElement('div');
      sub.className = 'ytopt-sum-sub';
      sub.textContent = _t('card.summarySimVideos', null, '相似观看');
      body.appendChild(sub);

      const ul = document.createElement('ul');
      ul.className = 'ytopt-sum-list';
      simVideos.items.forEach(it => {
        const li = document.createElement('li');
        const a = document.createElement('a');
        a.href = it.rec.vid ? 'https://www.youtube.com/watch?v=' + encodeURIComponent(it.rec.vid) : '#';
        a.textContent = String(it.rec.title || '').slice(0, 32);
        const b = document.createElement('b');
        b.textContent = Math.round(it.score * 100) + '%';
        li.appendChild(a);
        li.appendChild(b);
        ul.appendChild(li);
      });
      body.appendChild(ul);
    }

    if (simUps && simUps.ok && simUps.items.length) {
      const sub = document.createElement('div');
      sub.className = 'ytopt-sum-sub';
      sub.textContent = _t('card.summarySimChannels', null, '相似频道');
      body.appendChild(sub);

      const tagsDiv = document.createElement('div');
      tagsDiv.className = 'ytopt-sum-tags';
      simUps.items.forEach(it => {
        const sp = document.createElement('span');
        sp.textContent = it.name + ' · ' + Math.round(it.score * 100) + '%';
        tagsDiv.appendChild(sp);
      });
      body.appendChild(tagsDiv);
    }

    const note = document.createElement('div');
    note.className = 'ytopt-sum-note';
    note.textContent = summary.note;
    body.appendChild(note);

    card.appendChild(head);
    card.appendChild(body);

    toggleBtn.addEventListener('click', (e) => {
      const collapsed = card.classList.toggle('collapsed');
      e.target.textContent = collapsed ? _t('common.expand', null, '展开') : _t('common.collapse', null, '收起');
    });
    host.insertAdjacentElement('afterbegin', card);
  }

  function scheduleSummaryCard() {
    clearTimeout(summaryTimer);
    if (!/^\/watch/.test(location.pathname)) { removeSummaryCard(); return; }
    summaryTimer = setTimeout(renderSummaryCard, 1800);
  }

  // ============ 卡片上的「不感兴趣」按钮 ============
  function addDislikeButton(card) {
    if (!card || card.querySelector('.ytopt-dislike')) return;
    ensureRelative(card);
    const btn = document.createElement('button');
    btn.className = 'ytopt-dislike';
    btn.type = 'button';
    btn.title = _t('card.dislikeTitle', null, '不感兴趣（YouTube 优化助手）');
    btn.textContent = '✕';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const info = extractInfo(card);
      if (!info) { showToast(_t('toast.noTitle', null, '没认出这条视频的标题')); return; }
      dismissedKeys.add(info.key || info.title);
      const r = learnDislike(info);
      hideCard(card, 'manual');
      reflowHomeGrid();
      showToast(_t('toast.disliked', { text: r ? r.text : '' }, '已记录不感兴趣：' + (r ? r.text : '')));
      updatePanel();
    });
    card.appendChild(btn);
  }

  // ============ 页面右下角悬浮小窗 ============
  let panel = null;

  function aliveHiddenCount() {
    let n = 0;
    document.querySelectorAll('[data-ytopt-hidden]').forEach(c => { if (c.style.display === 'none') n++; });
    return n;
  }

  function updatePanel() {
    if (!panel) return;
    const set = (id, v) => { const el = panel.querySelector('#' + id); if (el) el.textContent = String(v); };
    set('ytopt-hidden-count', aliveHiddenCount());
    set('ytopt-topic-count', Object.keys((settings && settings.dislikeTopics) || {}).length);
    set('ytopt-channel-count', ((settings && settings.blockChannels) || []).length);

    const titleTextEl = panel.querySelector('#ytopt-panel-title-text');
    if (titleTextEl) {
      try {
        const ver = chrome.runtime.getManifest().version;
        titleTextEl.textContent = _t('panel.titleVer', { version: ver }, 'YT 优化 v' + ver);
      } catch (e) {
        titleTextEl.textContent = _t('panel.title', null, 'YT 优化');
      }
    }
    const countSpan = panel.querySelector('.ytopt-panel-count');
    if (countSpan && countSpan.setAttribute) {
      countSpan.setAttribute('data-paused-label', _t('panel.pausedSuffix', null, ' · 暂停'));
    }

    const sw = panel.querySelector('#ytopt-enabled');
    if (sw) sw.checked = !!(settings && settings.enabled);
    const enhSw = panel.querySelector('#ytopt-enh-enabled');
    const enh = (settings && settings.enhancer) || {};
    if (enhSw) enhSw.checked = !!enh.enabled;
    const enhPresetKeyMap = {
      off: 'preset.off.short',
      repair: 'preset.repair.short',
      dolby: 'preset.dolby.short',
      ai: 'preset.ai.short'
    };
    panel.querySelectorAll('.ytopt-enh-pill[data-preset]').forEach(btn => {
      const pKey = btn.getAttribute('data-preset');
      btn.classList.toggle('active', !!enh.enabled && enh.preset === pKey);
      if (enhPresetKeyMap[pKey]) btn.textContent = _t(enhPresetKeyMap[pKey]);
    });
    panel.classList.toggle('ytopt-paused', pausedUntilNav);
    panel.classList.toggle('ytopt-disabled', !(settings && settings.enabled));

    const enhInfoEl = panel.querySelector('#ytopt-enh-info');
    if (enhInfoEl && Enhancer) {
      const st = Enhancer.getStatus();
      if (st.active && st.canvasWidth > 0) {
        enhInfoEl.textContent = st.canvasWidth + '×' + st.canvasHeight + ' · ' + st.preset;
      } else if (st.drmBlocked) {
        enhInfoEl.textContent = _t('panel.enhDrmOff', null, 'DRM 已停用');
      } else if (enh.enabled && !st.onWatchPage) {
        enhInfoEl.textContent = _t('panel.enhWatchAuto', null, '视频页自动生效');
      } else {
        enhInfoEl.textContent = enh.enabled ? _t('panel.enhPending', null, '待就绪') : _t('panel.enhOff', null, '已关闭');
      }
    }

    const trSw = panel.querySelector('#ytopt-tr-enabled');
    const trCfg = (settings && settings.translate) || {};
    if (trSw) trSw.checked = trCfg.enabled !== false;

    const subInfoEl = panel.querySelector('#ytopt-sub-info');
    const subBtns = panel.querySelectorAll('.ytopt-sub-pill');
    if (SubtitleRoast) {
      const sst = SubtitleRoast.getStatus();
      const pst = PageTranslate ? PageTranslate.getStatus() : null;
      const modeLabel = sst.displayMode === 'zh'
        ? _t('display.zh', null, '仅中文')
        : (sst.displayMode === 'off' ? _t('display.off', null, '已隐') : _t('display.bilingual', null, '双语'));
      subBtns.forEach(btn => {
        const act = btn.getAttribute('data-sub-act');
        if (act === 'full') {
          btn.classList.toggle('active', sst.mode === 'full');
          btn.textContent = sst.mode === 'full' ? _t('panel.subStop', null, '停止') : _t('panel.subFull', null, '整片烤');
        } else if (act === 'live') {
          btn.classList.toggle('active', sst.mode === 'live');
          btn.textContent = sst.mode === 'live' ? _t('panel.subStopLive', null, '停同传') : _t('panel.subLive', null, '同传');
        } else if (act === 'display') {
          btn.textContent = modeLabel;
          btn.classList.toggle('active', sst.displayMode !== 'off');
        }
      });
      if (subInfoEl) {
        const offTxt = sst.offsetSec ? _t('panel.subOffset', { sign: sst.offsetSec > 0 ? '+' : '', sec: sst.offsetSec }, ' · 偏移 ' + (sst.offsetSec > 0 ? '+' : '') + sst.offsetSec + 's') : '';
        if (sst.progressText) subInfoEl.textContent = sst.progressText + offTxt;
        else if (!sst.onWatchPage) {
          subInfoEl.textContent = (pst && pst.translatedCount > 0)
            ? _t('panel.subWatchTranslated', { count: pst.translatedCount }, '已译 ' + pst.translatedCount + ' 处 · 视频页可烤肉')
            : _t('panel.subWatchOnly', null, '视频页可用');
        } else if (sst.cueCount > 0) {
          const srcLabel = sst.source === 'lrc' ? _t('popup.sub.srcLrc', null, '歌词 ')
            : (sst.source === 'yt-cc' ? _t('popup.sub.srcCc', null, '自带字幕 ')
              : (sst.source === 'local-asr' ? _t('popup.sub.srcLocal', null, '本机识别 ') : (sst.cached ? _t('popup.sub.srcCached', null, '缓存 ') : '')));
          subInfoEl.textContent = _t('popup.sub.cues', { src: srcLabel, count: sst.cueCount }, srcLabel + sst.cueCount + ' 条') + offTxt;
        } else if (pst && pst.captionState === 'loading') {
          subInfoEl.textContent = _t('panel.subLoadingCc', null, '拉取自带字幕中…');
        } else if (pst && pst.captionState === 'lrc-loading') {
          subInfoEl.textContent = _t('panel.subLoadingLrc', null, '匹配免费同步歌词中…');
        } else if (pst && pst.captionState === 'none') {
          subInfoEl.textContent = sst.engine === 'local'
            ? _t('panel.subNoneLocal', null, '无内置字幕 · 点「搜歌词/整片烤」')
            : (sst.hasApiKey ? _t('panel.subNoneKey', null, '无内置字幕 · 点「整片烤」') : _t('panel.subNoneNoKey', null, '无内置字幕 · 可「搜歌词」或填 Key'));
        } else if (pst && pst.translatedCount > 0) {
          subInfoEl.textContent = sst.engine === 'local'
            ? _t('panel.subTranslatedLocal', { count: pst.translatedCount }, '已译 ' + pst.translatedCount + ' 处 · 免 Key 就绪')
            : _t('panel.subTranslatedIdle', { count: pst.translatedCount }, '已译 ' + pst.translatedCount + ' 处 · 待烤肉');
        } else if (sst.engine === 'local') {
          subInfoEl.textContent = _t('panel.subLocalReady', null, '免 Key · 歌词/本机就绪');
        } else if (!sst.hasApiKey) {
          subInfoEl.textContent = _t('panel.subNoKeyHint', null, '可搜歌词 / 开启本机离线或填 Key');
        } else {
          subInfoEl.textContent = _t('panel.subIdle', null, '待烤肉');
        }
      }
      const styleBtn = panel.querySelector('#ytopt-sub-style-btn');
      if (styleBtn) {
        const smKeyMap = {
          auto: 'style.auto.short',
          acg: 'style.acg.short',
          song: 'style.song.short',
          en: 'style.en.short',
          yue: 'style.yue.short',
          nan: 'style.nan.short',
          general: 'style.general.short'
        };
        styleBtn.textContent = _t(smKeyMap[sst.styleMode] || 'style.auto.short', null, '自动');
      }
    }

    const last = settings && settings.lastLearn;
    const diagEl = panel.querySelector('#ytopt-diag');
    if (diagEl) {
      if (selfCheckText) {
        diagEl.textContent = selfCheckText;
      } else if (last) {
        const wordsPart = (last.words && last.words.length)
          ? _t('panel.diagWords', { words: last.words.slice(0, 3).join('、') }, '（' + last.words.slice(0, 3).join('、') + '）')
          : '';
        diagEl.textContent = _t('panel.diagLast', { title: String(last.title || '').slice(0, 16), words: wordsPart }, '最近学习：' + String(last.title || '').slice(0, 16) + wordsPart);
      } else {
        diagEl.textContent = _t('panel.diagEmpty', null, '还没有学习记录');
      }
    }
    const rec = panel.querySelector('#ytopt-record');
    if (rec) rec.disabled = !/^\/watch/.test(location.pathname);
  }

  function applyQuickPreset(preset) {
    if (!settings || !Enhancer) return;
    const res = Enhancer.applyPreset(preset);
    settings.enhancer = Object.assign({}, settings.enhancer || {}, {
      enabled: res.enabled,
      preset: res.preset,
      paramsVersion: 7,
      params: res.params
    });
    savePatch({ enhancer: settings.enhancer });
    showToast(res.enabled
      ? _t('toast.enhSwitched', { preset }, '画质增强已切到：' + preset)
      : _t('toast.enhOff', null, '已关闭画质增强'));
    updatePanel();
  }

  function createPanel() {
    if (panel && panel.isConnected) return;
    if (!document.body) return;
    const i18n = getI18n();
    const root = document.createElement('div');
    root.className = 'ytopt-panel';

    const head = document.createElement('div');
    head.className = 'ytopt-panel-head';
    const titleSpan = document.createElement('span');
    titleSpan.className = 'ytopt-panel-title';
    let panelIconUrl = '';
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.getURL === 'function') {
        panelIconUrl = chrome.runtime.getURL('icons/icon48.png');
      }
    } catch (_) {}
    if (panelIconUrl) {
      const iconImg = document.createElement('img');
      iconImg.className = 'ytopt-panel-icon';
      iconImg.src = panelIconUrl;
      iconImg.alt = '';
      titleSpan.appendChild(iconImg);
    }
    const titleText = document.createElement('span');
    titleText.id = 'ytopt-panel-title-text';
    titleText.textContent = _t('panel.title', null, 'YT 优化');
    titleSpan.appendChild(titleText);
    const countSpan = document.createElement('span');
    countSpan.className = 'ytopt-panel-count';
    countSpan.setAttribute('data-paused-label', _t('panel.pausedSuffix', null, ' · 暂停'));
    const hiddenCountB = document.createElement('b');
    hiddenCountB.id = 'ytopt-hidden-count';
    hiddenCountB.textContent = '0';
    const hiddenSuffixSpan = document.createElement('span');
    hiddenSuffixSpan.setAttribute('data-i18n', 'panel.hiddenSuffix');
    hiddenSuffixSpan.textContent = _t('panel.hiddenSuffix', null, ' 隐藏');
    countSpan.appendChild(hiddenCountB);
    countSpan.appendChild(hiddenSuffixSpan);
    const foldSpan = document.createElement('span');
    foldSpan.className = 'ytopt-panel-fold';
    foldSpan.setAttribute('data-i18n-title', 'panel.foldTitle');
    foldSpan.title = _t('panel.foldTitle', null, '收起 / 展开');
    foldSpan.textContent = '▾';
    head.appendChild(titleSpan);
    head.appendChild(countSpan);
    head.appendChild(foldSpan);

    const body = document.createElement('div');
    body.className = 'ytopt-panel-body';

    const langRow = document.createElement('div');
    langRow.className = 'ytopt-lang-row';
    const langLbl = document.createElement('span');
    langLbl.setAttribute('data-i18n', 'panel.language');
    langLbl.textContent = _t('panel.language', null, '语言');
    langRow.appendChild(langLbl);
    if (i18n && typeof i18n.buildLangPills === 'function') {
      langRow.appendChild(i18n.buildLangPills('ytopt-lang-pills'));
    }

    const enableRow = document.createElement('label');
    enableRow.className = 'ytopt-panel-row';
    const enableText = document.createElement('span');
    enableText.setAttribute('data-i18n', 'panel.enableFilter');
    enableText.textContent = _t('panel.enableFilter', null, '启用过滤');
    const enableInput = document.createElement('input');
    enableInput.type = 'checkbox';
    enableInput.id = 'ytopt-enabled';
    enableRow.appendChild(enableText);
    enableRow.appendChild(enableInput);

    const stats = document.createElement('div');
    stats.className = 'ytopt-panel-stats';
    const topicStat = document.createElement('div');
    const topicB = document.createElement('b');
    topicB.id = 'ytopt-topic-count';
    topicB.textContent = '0';
    const topicLbl = document.createElement('span');
    topicLbl.setAttribute('data-i18n', 'panel.statTopics');
    topicLbl.textContent = _t('panel.statTopics', null, '不感兴趣词');
    topicStat.appendChild(topicB);
    topicStat.appendChild(topicLbl);
    const chanStat = document.createElement('div');
    const chanB = document.createElement('b');
    chanB.id = 'ytopt-channel-count';
    chanB.textContent = '0';
    const chanLbl = document.createElement('span');
    chanLbl.setAttribute('data-i18n', 'panel.statChannels');
    chanLbl.textContent = _t('panel.statChannels', null, '屏蔽频道');
    chanStat.appendChild(chanB);
    chanStat.appendChild(chanLbl);
    stats.appendChild(topicStat);
    stats.appendChild(chanStat);

    const enhBox = document.createElement('div');
    enhBox.className = 'ytopt-enh-box';
    const enhRow = document.createElement('label');
    enhRow.className = 'ytopt-panel-row';
    enhRow.style.padding = '0 0 5px';
    const enhText = document.createElement('span');
    enhText.setAttribute('data-i18n', 'panel.enhTitle');
    enhText.textContent = _t('panel.enhTitle', null, '8K HDR 画质');
    const enhInput = document.createElement('input');
    enhInput.type = 'checkbox';
    enhInput.id = 'ytopt-enh-enabled';
    enhRow.appendChild(enhText);
    enhRow.appendChild(enhInput);

    const enhPills = document.createElement('div');
    enhPills.className = 'ytopt-enh-pills';
    const pillButtons = [];
    [['off', 'preset.off.short', '关'], ['repair', 'preset.repair.short', '修复'], ['dolby', 'preset.dolby.short', '杜比'], ['ai', 'preset.ai.short', 'AI']].forEach(([preset, key, fallback]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ytopt-enh-pill';
      btn.setAttribute('data-preset', preset);
      btn.setAttribute('data-i18n', key);
      btn.textContent = _t(key, null, fallback);
      btn.addEventListener('click', () => applyQuickPreset(preset));
      enhPills.appendChild(btn);
      pillButtons.push(btn);
    });

    const enhInfo = document.createElement('div');
    enhInfo.className = 'ytopt-enh-info';
    enhInfo.id = 'ytopt-enh-info';
    enhInfo.textContent = _t('panel.enhOff', null, '已关闭');
    enhBox.appendChild(enhRow);
    enhBox.appendChild(enhPills);
    enhBox.appendChild(enhInfo);

    const subBox = document.createElement('div');
    subBox.className = 'ytopt-enh-box ytopt-sub-panel-box';
    const trRow = document.createElement('label');
    trRow.className = 'ytopt-panel-row';
    trRow.style.padding = '0 0 5px';
    const trText = document.createElement('span');
    trText.setAttribute('data-i18n', 'panel.autoTranslate');
    trText.textContent = _t('panel.autoTranslate', null, '自动谷歌翻译');
    const trInput = document.createElement('input');
    trInput.type = 'checkbox';
    trInput.id = 'ytopt-tr-enabled';
    trRow.appendChild(trText);
    trRow.appendChild(trInput);

    const subRow = document.createElement('div');
    subRow.className = 'ytopt-panel-row';
    subRow.style.padding = '0 0 5px';
    const subTitle = document.createElement('span');
    subTitle.setAttribute('data-i18n', 'panel.subTitle');
    subTitle.textContent = _t('panel.subTitle', null, 'AI 烤肉字幕');
    const subStyleBtn = document.createElement('button');
    subStyleBtn.type = 'button';
    subStyleBtn.id = 'ytopt-sub-style-btn';
    subStyleBtn.className = 'ytopt-enh-pill';
    subStyleBtn.setAttribute('data-i18n-title', 'panel.subStyleTitle');
    subStyleBtn.title = _t('panel.subStyleTitle', null, '切换烤肉风格（自动 / 二次元 / 日曲 / 英文 / 粤语 / 闽南 / 通用）');
    subStyleBtn.style.cssText = 'margin-left:auto;padding:1px 7px;width:auto;';
    subStyleBtn.textContent = _t('style.auto.short', null, '自动');
    subStyleBtn.addEventListener('click', () => {
      if (!SubtitleRoast || typeof SubtitleRoast.cycleStyleMode !== 'function') return;
      const nextStyle = SubtitleRoast.cycleStyleMode();
      if (settings) {
        settings.subtitle = Object.assign({}, settings.subtitle || {}, { styleMode: nextStyle });
        savePatch({ subtitle: settings.subtitle });
      }
      const styleFullMap = {
        auto: 'style.auto.full',
        acg: 'style.acg.full',
        song: 'style.song.full',
        en: 'style.en.full',
        yue: 'style.yue.full',
        nan: 'style.nan.full',
        general: 'style.general.full'
      };
      const styleName = styleFullMap[nextStyle] ? _t(styleFullMap[nextStyle], null, nextStyle) : nextStyle;
      showToast(_t('toast.styleChanged', { style: styleName }, '烤肉风格：' + styleName));
      updatePanel();
    });
    subRow.appendChild(subTitle);
    subRow.appendChild(subStyleBtn);

    const subPills = document.createElement('div');
    subPills.className = 'ytopt-enh-pills ytopt-sub-pills';
    [['full', 'panel.subFull', '整片烤'], ['live', 'panel.subLive', '同传'], ['display', 'display.bilingual', '双语'], ['srt', '', 'SRT']].forEach(([act, key, fallback]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ytopt-enh-pill ytopt-sub-pill';
      btn.setAttribute('data-sub-act', act);
      btn.textContent = key ? _t(key, null, fallback) : fallback;
      btn.addEventListener('click', () => {
        if (!SubtitleRoast) { showToast(_t('toast.subNotLoaded', null, '烤肉模块未加载')); return; }
        const sst = SubtitleRoast.getStatus();
        if (act === 'full') {
          if (sst.mode === 'full') SubtitleRoast.stopAll();
          else SubtitleRoast.startFullRoast();
        } else if (act === 'live') {
          if (sst.mode === 'live') SubtitleRoast.stopLiveRoast();
          else SubtitleRoast.startLiveRoast();
        } else if (act === 'display') {
          const nextMode = SubtitleRoast.cycleDisplayMode();
          if (settings) {
            settings.subtitle = Object.assign({}, settings.subtitle || {}, { displayMode: nextMode });
            savePatch({ subtitle: settings.subtitle });
          }
          const dmLabel = nextMode === 'zh'
            ? _t('display.zh', null, '仅中文')
            : (nextMode === 'off' ? _t('display.offFull', null, '已隐藏') : _t('display.bilingual', null, '双语'));
          showToast(_t('toast.displayChanged', { mode: dmLabel }, '字幕显示：' + dmLabel));
        } else if (act === 'srt') {
          SubtitleRoast.downloadSrt();
        }
        updatePanel();
      });
      subPills.appendChild(btn);
    });

    const subTools = document.createElement('div');
    subTools.className = 'ytopt-enh-pills';
    subTools.style.cssText = 'grid-template-columns:repeat(3,1fr);margin-top:4px;';
    [['lyrics', 'panel.toolLyrics', '搜歌词'], ['off-', '', '-0.5s'], ['off+', '', '+0.5s']].forEach(([act, key, fallback]) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ytopt-enh-pill';
      btn.setAttribute('data-sub-tool', act);
      if (key) btn.setAttribute('data-i18n', key);
      btn.textContent = key ? _t(key, null, fallback) : fallback;
      btn.addEventListener('click', async () => {
        if (act === 'lyrics') {
          if (!PageTranslate || typeof PageTranslate.loadAndTranslateLyrics !== 'function') {
            showToast(_t('toast.lyricsNotLoaded', null, '歌词模块未加载'));
            return;
          }
          showToast(_t('toast.lyricsSearching', null, '正在 LRCLIB 搜索免费同步歌词…'));
          const res = await PageTranslate.loadAndTranslateLyrics(undefined, { force: true });
          if (res && res.ok) showToast(_t('toast.lyricsLoaded', { count: res.cueCount, track: res.trackName || '' }, '已加载歌词（' + res.cueCount + ' 条）：' + (res.trackName || '')));
          else showToast(_t('toast.lyricsNotFound', null, 'LRCLIB 暂未找到匹配同步歌词'));
        } else if (SubtitleRoast && typeof SubtitleRoast.nudgeOffset === 'function') {
          const next = SubtitleRoast.nudgeOffset(act === 'off-' ? -0.5 : 0.5);
          showToast(_t('toast.offsetChanged', { sign: next > 0 ? '+' : '', sec: next }, '字幕时间偏移：' + (next > 0 ? '+' : '') + next + 's'));
        }
        updatePanel();
      });
      subTools.appendChild(btn);
    });

    const subInfo = document.createElement('div');
    subInfo.className = 'ytopt-enh-info';
    subInfo.id = 'ytopt-sub-info';
    subInfo.textContent = _t('panel.subIdle', null, '待烤肉');
    subBox.appendChild(trRow);
    subBox.appendChild(subRow);
    subBox.appendChild(subPills);
    subBox.appendChild(subTools);
    subBox.appendChild(subInfo);

    const actions1 = document.createElement('div');
    actions1.className = 'ytopt-panel-actions';
    const restoreBtn = document.createElement('button');
    restoreBtn.type = 'button';
    restoreBtn.id = 'ytopt-restore';
    restoreBtn.setAttribute('data-i18n', 'panel.restorePage');
    restoreBtn.textContent = _t('panel.restorePage', null, '恢复本页');
    const optionsBtn = document.createElement('button');
    optionsBtn.type = 'button';
    optionsBtn.id = 'ytopt-options';
    optionsBtn.setAttribute('data-i18n', 'panel.settings');
    optionsBtn.textContent = _t('panel.settings', null, '设置');
    actions1.appendChild(restoreBtn);
    actions1.appendChild(optionsBtn);

    const actions2 = document.createElement('div');
    actions2.className = 'ytopt-panel-actions';
    actions2.style.marginTop = '6px';
    const recordBtn = document.createElement('button');
    recordBtn.type = 'button';
    recordBtn.id = 'ytopt-record';
    recordBtn.setAttribute('data-i18n', 'panel.recordCurrent');
    recordBtn.textContent = _t('panel.recordCurrent', null, '记录当前视频');
    const diagBtn = document.createElement('button');
    diagBtn.type = 'button';
    diagBtn.id = 'ytopt-diag-btn';
    diagBtn.setAttribute('data-i18n', 'panel.selfCheck');
    diagBtn.textContent = _t('panel.selfCheck', null, '自检');
    actions2.appendChild(recordBtn);
    actions2.appendChild(diagBtn);

    const diagDiv = document.createElement('div');
    diagDiv.className = 'ytopt-panel-diag';
    diagDiv.id = 'ytopt-diag';

    body.appendChild(langRow);
    body.appendChild(enableRow);
    body.appendChild(stats);
    body.appendChild(enhBox);
    body.appendChild(subBox);
    body.appendChild(actions1);
    body.appendChild(actions2);
    body.appendChild(diagDiv);

    root.appendChild(head);
    root.appendChild(body);

    enableInput.addEventListener('change', (e) => {
      if (!settings) return;
      settings.enabled = e.target.checked;
      savePatch({ enabled: settings.enabled });
      if (!settings.enabled) { unhideAll(); showToast(_t('toast.filterOff', null, '已关闭过滤')); }
      else { pausedUntilNav = false; scanSoon(); showToast(_t('toast.filterOn', null, '已启用过滤')); }
      updatePanel();
    });
    enhInput.addEventListener('change', (e) => {
      if (!settings || !Enhancer) return;
      const cur = settings.enhancer || {};
      const nextPreset = e.target.checked ? (cur.preset && cur.preset !== 'off' ? cur.preset : 'balanced') : 'off';
      applyQuickPreset(nextPreset);
    });
    trInput.addEventListener('change', (e) => {
      if (!settings) return;
      settings.translate = Object.assign({}, settings.translate || {}, { enabled: e.target.checked });
      savePatch({ translate: settings.translate });
      syncPageTranslate();
      if (e.target.checked && PageTranslate) PageTranslate.scanPage();
      showToast(e.target.checked ? _t('toast.trOn', null, '已开启自动谷歌翻译') : _t('toast.trOff', null, '已关闭自动谷歌翻译'));
      updatePanel();
    });
    restoreBtn.addEventListener('click', () => {
      pausedUntilNav = true;
      dismissedKeys.clear();
      unhideAll();
      updatePanel();
      showToast(_t('toast.pageRestored', null, '本页已恢复显示（刷新或切换页面后继续过滤）'));
    });
    optionsBtn.addEventListener('click', () => {
      safeSend({ type: 'openOptions' });
    });
    recordBtn.addEventListener('click', () => recordCurrentVideo());
    diagBtn.addEventListener('click', () => runSelfCheck());
    foldSpan.addEventListener('click', () => {
      root.classList.toggle('ytopt-collapsed');
      try { localStorage.setItem('ytoptPanelCollapsed', root.classList.contains('ytopt-collapsed') ? '1' : '0'); } catch (e) { /* 忽略 */ }
    });

    let drag = null;
    head.addEventListener('mousedown', (e) => {
      if (e.target.closest && e.target.closest('.ytopt-panel-fold')) return;
      const r = root.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      root.style.right = 'auto';
      root.style.bottom = 'auto';
      e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!drag) return;
      const x = Math.max(0, Math.min(window.innerWidth - 80, e.clientX - drag.dx));
      const y = Math.max(0, Math.min(window.innerHeight - 40, e.clientY - drag.dy));
      root.style.left = x + 'px';
      root.style.top = y + 'px';
    });
    document.addEventListener('mouseup', () => {
      if (!drag) return;
      drag = null;
      try {
        localStorage.setItem('ytoptPanelPos', JSON.stringify({ left: root.style.left, top: root.style.top }));
      } catch (e) { /* 忽略 */ }
    });

    try {
      const pos = JSON.parse(localStorage.getItem('ytoptPanelPos') || 'null');
      if (pos && pos.left != null && pos.top != null) {
        const rawX = parseFloat(pos.left);
        const rawY = parseFloat(pos.top);
        if (Number.isFinite(rawX) && Number.isFinite(rawY)) {
          const maxX = Math.max(0, (window.innerWidth || 1280) - 80);
          const maxY = Math.max(0, (window.innerHeight || 720) - 40);
          root.style.left = Math.max(0, Math.min(maxX, rawX)) + 'px';
          root.style.top = Math.max(0, Math.min(maxY, rawY)) + 'px';
          root.style.right = 'auto';
          root.style.bottom = 'auto';
        }
      }
      if (localStorage.getItem('ytoptPanelCollapsed') === '1') root.classList.add('ytopt-collapsed');
    } catch (e) { /* 忽略 */ }

    document.body.appendChild(root);
    panel = root;
    // 轻量聚光灯 + 点击涟漪（不影响 YouTube 观看与拖拽）
    root.addEventListener('mousemove', (e) => {
      const r = root.getBoundingClientRect();
      root.style.setProperty('--mx', Math.round(e.clientX - r.left) + 'px');
      root.style.setProperty('--my', Math.round(e.clientY - r.top) + 'px');
      root.classList.add('spot-on');
    });
    root.addEventListener('mouseleave', () => root.classList.remove('spot-on'));
    root.addEventListener('pointerdown', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!btn || btn.disabled) return;
      const r = btn.getBoundingClientRect();
      const size = Math.max(r.width, r.height) * 0.6;
      const rip = document.createElement('span');
      rip.className = 'ytopt-panel-ripple';
      rip.style.width = size + 'px';
      rip.style.height = size + 'px';
      rip.style.left = (e.clientX - r.left - size / 2) + 'px';
      rip.style.top = (e.clientY - r.top - size / 2) + 'px';
      btn.classList.add('ytopt-panel-ripple-host');
      btn.appendChild(rip);
      setTimeout(() => { if (rip.parentElement) rip.parentElement.removeChild(rip); }, 650);
    });
    updatePanel();
  }

  // ============ YouTube 原生菜单「不感兴趣」 + 探索点击统计 ============
  const NI_TEXT_RE = /不感兴趣|not interested|不要推荐|don'?t recommend|interesse nicht/i;
  const MENU_ITEM_SEL = 'tp-yt-paper-item, ytd-menu-service-item-renderer, [role="menuitem"], ' +
    'yt-list-item-view-model, ytd-compact-link-renderer, yt-formatted-string';
  let lastMenuCard = null;
  let lastMenuAt = 0;
  let lastMenuClick = '';

  function eventPath(e) {
    const p = (e && e.composedPath && e.composedPath()) || [];
    return p.filter(n => n && n.nodeType === 1);
  }

  function inCardMenu(el) {
    if (!el || !el.closest) return false;
    return !!el.closest('ytd-menu-renderer, ytd-menu-popup-renderer, #menu, #button-shape, yt-button-shape');
  }

  document.addEventListener('pointerdown', (e) => {
    const path = eventPath(e);
    const menuBtn = path.find(n => inCardMenu(n));
    if (!menuBtn) return;
    const card = path.find(n => n.matches && n.matches(CARD_SELECTORS)) || (menuBtn.closest && menuBtn.closest(CARD_SELECTORS));
    if (card) {
      lastMenuCard = card;
      lastMenuAt = Date.now();
      pushDiag('记录 ⋮ 卡片：' + ((extractInfo(card) || {}).title || '').slice(0, 20));
    } else {
      pushDiag('点了 ⋮ 但没找到卡片');
    }
  }, true);

  document.addEventListener('click', (e) => {
    const path = eventPath(e);
    if (!path.length) return;

    // 探索卡片点击回传
    const expCard = path.find(n => n.getAttribute && n.getAttribute('data-ytopt-explore-cluster'));
    if (expCard && path.some(n => n.matches && n.matches('a[href*="/watch"]'))) {
      const cid = Number(expCard.getAttribute('data-ytopt-explore-cluster'));
      if (Number.isFinite(cid)) bumpExploreStat(cid, 'click');
    }

    const item = path.find(n => n.matches && n.matches(MENU_ITEM_SEL));
    if (!item) return;
    const text = (item.textContent || '').trim();
    if (!text || text.length > 40) return;

    lastMenuClick = item.tagName.toLowerCase() + ' · ' + text.slice(0, 20);
    if (!NI_TEXT_RE.test(text)) return;
    pushDiag('菜单点击：' + lastMenuClick);

    let card = path.find(n => n.matches && n.matches(CARD_SELECTORS));
    if (!card && lastMenuCard && Date.now() - lastMenuAt < 30000) card = lastMenuCard;
    if (!card) {
      showToast(_t('toast.nativeNoCard', null, '检测到「不感兴趣」，但没关联到视频：请改用卡片上的「✕」记录一次'));
      pushDiag('native-menu: 菜单项找不到对应卡片');
      return;
    }
    const info = extractInfo(card);
    if (!info) {
      showToast(_t('toast.nativeNoTitle', null, '没认出这条视频的标题，换成卡片上的「✕」试试'));
      pushDiag('native-menu: 取不到标题');
      return;
    }
    dismissedKeys.add(info.key || info.title);
    const r = learnDislike(info);
    hideCard(card, 'manual');
    reflowHomeGrid();
    if (r) showToast(_t('toast.disliked', { text: r.text }, '已记录不感兴趣：' + r.text));
    else pushDiag('native-menu: learnDislike 返回空');
    updatePanel();
  }, true);

  function recordCurrentVideo() {
    const info = currentVideoInfo();
    if (!info) { showToast(_t('toast.notWatchPage', null, '当前不是视频页，或没取到标题')); return; }
    const r = learnDislike(info);
    showToast(_t('toast.currentRecorded', { text: r ? r.text : '' }, '已记录当前视频：' + (r ? r.text : '')));
    updatePanel();
  }

  // ============ 诊断 ============
  const diagLines = [];
  let selfCheckText = '';
  function pushDiag(line) {
    diagLines.push(new Date().toTimeString().slice(0, 8) + ' ' + line);
    if (diagLines.length > 5) diagLines.shift();
    console.log(LOG, line);
  }

  function runSelfCheck() {
    const lines = [];
    try { lines.push(_t('selfCheck.version', { version: chrome.runtime.getManifest().version }, '版本 v' + chrome.runtime.getManifest().version)); }
    catch (e) { lines.push(_t('selfCheck.versionErr', null, '版本读取失败')); }
    lines.push(settings ? _t('selfCheck.settingsLoaded', null, '设置已加载') : _t('selfCheck.settingsUnloaded', null, '设置未加载'));
    lines.push(_t('selfCheck.cards', { count: findCards().length }, '卡片 ' + findCards().length + ' 张'));
    lines.push(_t('selfCheck.hidden', { count: aliveHiddenCount() }, '已隐藏 ' + aliveHiddenCount() + ' 张'));
    lines.push(_t('selfCheck.corpus', { count: ((settings && settings.watchLog) || []).length }, '语料 ' + ((settings && settings.watchLog) || []).length + ' 条'));
    if (Enhancer) {
      const st = Enhancer.getStatus();
      lines.push(_t('selfCheck.enh', { info: st.active ? (st.canvasWidth + '×' + st.canvasHeight) : st.preset }, '画质 ' + (st.active ? (st.canvasWidth + '×' + st.canvasHeight) : st.preset)));
    }
    lines.push(_t('selfCheck.lastMenu', { info: lastMenuClick || _t('selfCheck.none', null, '无') }, '上次菜单点击 ' + (lastMenuClick || '无')));
    diagLines.slice(-2).forEach(l => lines.push(l));
    console.log(LOG + ' 自检\n  ' + lines.join('\n  '));
    selfCheckText = lines.join(' · ');
    const diagEl = panel && panel.querySelector('#ytopt-diag');
    if (diagEl) diagEl.textContent = selfCheckText;
    showToast(_t('toast.selfCheckLogged', null, '自检结果已打印到控制台（F12）'));
  }

  // ============ 增强器联动 ============
  function syncEnhancer() {
    if (!Enhancer || !settings) return;
    const enh = settings.enhancer || {};
    Enhancer.applyConfig({
      enabled: !!enh.enabled,
      preset: enh.preset || 'off',
      autoBrightness: enh.autoBrightness !== false,
      params: enh.params || {},
      onToast: showToast
    });
  }

  function syncSubtitleRoast() {
    if (!SubtitleRoast || !settings) return;
    const sub = settings.subtitle || {};
    SubtitleRoast.applyConfig(Object.assign({}, sub, {
      onToast: showToast,
      onStatusChange: () => updatePanel()
    }));
  }

  function syncPageTranslate() {
    if (!PageTranslate || !settings) return;
    const tr = settings.translate || {};
    const sub = settings.subtitle || {};
    PageTranslate.applyConfig(Object.assign({}, tr, {
      styleMode: sub.styleMode || 'auto',
      onStatusChange: () => updatePanel()
    }));
  }

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg || !msg.type) return;
      if (msg.type === 'getEnhancerStatus') {
        sendResponse(Enhancer ? Enhancer.getStatus() : { active: false, enabled: false, preset: 'off', onWatchPage: /^\/watch/.test(location.pathname) });
        return true;
      }
      if (msg.type === 'setEnhancerConfig') {
        if (settings && msg.enhancer) {
          settings.enhancer = Object.assign({}, settings.enhancer || {}, msg.enhancer);
          syncEnhancer();
          updatePanel();
        }
        sendResponse(Enhancer ? Enhancer.getStatus() : { active: false });
        return true;
      }
      if (msg.type === 'applyEnhancerPreset') {
        applyQuickPreset(msg.preset || 'off');
        sendResponse(Enhancer ? Enhancer.getStatus() : { active: false });
        return true;
      }
      if (msg.type === 'getSubtitleStatus') {
        sendResponse(SubtitleRoast ? SubtitleRoast.getStatus() : { onWatchPage: /^\/watch/.test(location.pathname), mode: 'idle', cueCount: 0 });
        return true;
      }
      if (msg.type === 'startFullRoast') {
        if (!SubtitleRoast) { sendResponse({ ok: false, error: 'unavailable' }); return true; }
        SubtitleRoast.startFullRoast({ force: !!msg.force });
        updatePanel();
        sendResponse(SubtitleRoast.getStatus());
        return true;
      }
      if (msg.type === 'startLiveRoast') {
        if (!SubtitleRoast) { sendResponse({ ok: false, error: 'unavailable' }); return true; }
        SubtitleRoast.startLiveRoast();
        updatePanel();
        sendResponse(SubtitleRoast.getStatus());
        return true;
      }
      if (msg.type === 'stopRoast') {
        if (SubtitleRoast) SubtitleRoast.stopAll();
        updatePanel();
        sendResponse(SubtitleRoast ? SubtitleRoast.getStatus() : { mode: 'idle' });
        return true;
      }
      if (msg.type === 'exportSrt') {
        if (SubtitleRoast) SubtitleRoast.downloadSrt(msg.mode);
        sendResponse(SubtitleRoast ? SubtitleRoast.getStatus() : { cueCount: 0 });
        return true;
      }
      if (msg.type === 'cycleSubtitleDisplay') {
        if (SubtitleRoast) {
          const nextMode = SubtitleRoast.cycleDisplayMode();
          if (settings) {
            settings.subtitle = Object.assign({}, settings.subtitle || {}, { displayMode: nextMode });
            savePatch({ subtitle: settings.subtitle });
          }
        }
        updatePanel();
        sendResponse(SubtitleRoast ? SubtitleRoast.getStatus() : { displayMode: 'bilingual' });
        return true;
      }
      if (msg.type === 'searchLyrics') {
        if (!PageTranslate || typeof PageTranslate.loadAndTranslateLyrics !== 'function') {
          sendResponse({ ok: false, error: 'unavailable' });
          return true;
        }
        PageTranslate.loadAndTranslateLyrics(undefined, { force: true }).then(res => {
          updatePanel();
          sendResponse(res || { ok: false });
        });
        return true;
      }
    });
  }

  // ============ 启动 / 监听 ============
  let observer = null;
  let scanDebounce = null;

  function scanSoon() {
    if (scanDebounce) return;
    scanDebounce = setTimeout(() => {
      scanDebounce = null;
      if (!settings) return;
      try { processAll(); } catch (e) { console.warn(LOG, 'processAll 异常', e); }
      try { if (settings.enabled) findCards().forEach(addDislikeButton); } catch (e) { console.warn(LOG, 'addDislikeButton 异常', e); }
      try { scanComments(); } catch (e) { console.warn(LOG, 'scanComments 异常', e); }
      try { if (PageTranslate) PageTranslate.scanPage(); } catch (e) { console.warn(LOG, '页面翻译异常', e); }
      try { createPanel(); updatePanel(); } catch (e) { console.warn(LOG, '面板更新异常', e); }
    }, 300);
  }

  let i18nBound = false;
  function bindI18nLiveSync() {
    const i18n = getI18n();
    if (i18nBound || !i18n || typeof i18n.onChange !== 'function') return;
    i18nBound = true;
    i18n.onChange(() => {
      try {
        if (panel && typeof i18n.applyDom === 'function') i18n.applyDom(panel);
      } catch (_e) { /* ignore */ }
      try {
        if (SubtitleRoast && typeof SubtitleRoast.refreshLocale === 'function') SubtitleRoast.refreshLocale();
      } catch (_e) { /* ignore */ }
      try {
        if (!isPoliticsEnabled()) unhidePoliticsCards();
        else if (settings && settings.enabled && !pausedUntilNav) scanSoon();
      } catch (_e) { /* ignore */ }
      try { updatePanel(); } catch (_e) { /* ignore */ }
    });
  }

  async function loadSettings() {
    const i18n = getI18n();
    if (i18n && typeof i18n.init === 'function') {
      try { await i18n.init(); } catch (_e) { /* ignore */ }
    }
    bindI18nLiveSync();
    const resp = await safeSend({ type: 'getSettings' });
    settings = resp && resp.ok ? resp.settings : null;
    if (!settings) {
      console.warn(LOG, '设置没读到（后台没响应？），过滤不会生效');
      return;
    }
    try {
      console.log(LOG, '已注入 v' + chrome.runtime.getManifest().version,
        '| 卡片', findCards().length, '张 | 关键词', (settings.titleBlockKeywords || []).length,
        '| 不感兴趣词', Object.keys(settings.dislikeTopics || {}).length,
        '| 语料', (settings.watchLog || []).length);
    } catch (e) { /* 忽略 */ }

    syncEnhancer();
    syncSubtitleRoast();
    syncPageTranslate();
    if (SubtitleRoast && /^\/watch/.test(location.pathname)) {
      setTimeout(() => SubtitleRoast.loadCachedForCurrentVideo(), 900);
    }
    scheduleWatchRecord();
    scheduleSummaryCard();
    try { createPanel(); updatePanel(); } catch (e) { console.warn(LOG, '面板初始化异常', e); }

    if (observer) observer.disconnect();
    observer = new MutationObserver(() => scanSoon());
    observer.observe(document.documentElement, { childList: true, subtree: true });

    document.addEventListener('yt-navigate-finish', () => {
      pausedUntilNav = false;
      dismissedKeys.clear();
      exploredKeys.clear();
      lastWatchVid = '';
      unhideAll();
      removeSummaryCard();
      if (Enhancer) Enhancer.onNavigate();
      if (SubtitleRoast) SubtitleRoast.onNavigate();
      if (PageTranslate) PageTranslate.onNavigate();
      scheduleWatchRecord();
      scheduleSummaryCard();
      scanSoon();
    });
    if (!scanTimer) scanTimer = setInterval(scanSoon, 4000);
    scanSoon();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadSettings);
  } else {
    loadSettings();
  }

  if (chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      const manualHidden = [];
      document.querySelectorAll('[data-ytopt-hidden="manual"]').forEach(c => manualHidden.push(c));
      settings = changes.settings.newValue;
      pushTermsCache = null;
      appealWordsCache = null;
      unhideAll();
      manualHidden.forEach(c => hideCard(c, 'manual'));
      syncEnhancer();
      syncSubtitleRoast();
      syncPageTranslate();
      scanSoon();
    });
  }

  // 调试 / 测试入口
  window.__ytoptInternals = {
    getSettings: () => settings,
    setSettings: (s) => { settings = s; pushTermsCache = null; appealWordsCache = null; },
    findCards, extractInfo, processCard, processAll, processShorts, hideCard, unhideAll, reflowHomeGrid,
    matchTitleKeywords, matchChannels, matchSuppressedTopic, matchSuppressedChannel,
    matchPolitics, scorePolitics, isPoliticsEnabled, unhidePoliticsCards,
    favMatch, favWeightOf, learnDislike, undoAction, analyzeCommonWords,
    extractHashtags, extractBracketTopics, recordDislikeTags,
    readFreshMetaKeywords, currentVideoInfo, scanComments, renderSummaryCard, createPanel,
    isDeletedWord, markWordDeleted, restoreDeletedWord,
    MIN_SUPPRESS_WEIGHT, LIKE_PROTECT_WEIGHT, normalizeForMatch
  };
})();
