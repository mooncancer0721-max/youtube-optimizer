/**
 * YouTube 优化助手 - 免 API Key 谷歌自动翻译模块（UMD）
 * 支持自动翻译：
 *   1. 播放页主标题、首页/推荐栏/播放列表卡片标题
 *   2. 播放页简介
 *   3. 评论区正文（跳过已折叠垃圾评论）
 *   4. YouTube 自带外语 CC / 自动字幕（解析 json3/xml 后批量翻译并送入 YtSubtitleRoast 叠层）
 * 全程接入 acg-corpus.js 的二次元 / 日语热歌 / 英文 / 粤语 / 闽南语校准，
 * 纯原生 DOM API 构建，严格兼容 YouTube Trusted Types CSP，不写只读 DOM 属性。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    try {
      Object.defineProperty(root, 'YtPageTranslate', {
        value: api, configurable: true, writable: true, enumerable: false
      });
    } catch (_e) {
      root.YtPageTranslate = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LOG = '[YT优化·翻译]';
  const AcgCorpus = (typeof self !== 'undefined' && self.YtAcgCorpus)
    ? self.YtAcgCorpus
    : (typeof window !== 'undefined' && window.YtAcgCorpus
      ? window.YtAcgCorpus
      : (typeof require === 'function' ? (() => { try { return require('./acg-corpus.js'); } catch (_e) { return null; } })() : null));

  const DEFAULT_CONFIG = {
    enabled: true,
    translateTitles: true,
    translateComments: true,
    translateDesc: true,
    translateCaptions: true,
    autoLyrics: true,
    targetLang: 'zh-CN',
    bilingual: true,
    styleMode: 'auto',
    onStatusChange: null
  };

  const KANA_RE = /[\u3040-\u309f\u30a0-\u30ff]/;
  const HANGUL_RE = /[\uac00-\ud7af\u1100-\u11ff]/;
  const OTHER_SCRIPT_RE = /[\u0400-\u04ff\u0e00-\u0e7f\u0600-\u06ff\u0370-\u03ff]/;
  const CJK_RE = /[\u4e00-\u9fa5]/g;
  const LATIN_LETTER_RE = /[A-Za-z]/g;
  const SINGLE_BRAND_RE = /^(?:youtube|google|github|reddit|twitter|tiktok|bilibili|netflix|spotify|discord|twitch|instagram|facebook|official|music|video|audio|live|cover|remix|shorts?|mv|pv|op|ed|ost|hd|4k|8k|hdr|fps|tv|ver|full|asmr|bgm|vlog|faq|diy|ai|pc|ps5|vip|new|top|vs|feat|ft|ep)$/i;
  const PURE_TIME_OR_URL_RE = /^(?:https?:\/\/\S+|@\S+|\d+[:：]\d+(?:[:：]\d+)?|[\d.,+\-%#*\s\p{P}\p{S}]+)$/u;
  const NOISE_CAPTION_RE = /^[\s♪♫♬🎵\[\]()（）musicapplause음악拍手笑声音楽]+$/i;

  const TITLE_MAIN_SEL = 'ytd-watch-metadata h1 yt-formatted-string, h1.ytd-watch-metadata, .slim-video-information-title';
  const CARD_TITLE_SEL = 'ytd-rich-item-renderer #video-title, ytd-compact-video-renderer #video-title, ytd-video-renderer #video-title, ytd-playlist-panel-video-renderer #video-title, a.yt-lockup-metadata-view-model__title, .yt-lockup-metadata-view-model-wiz__title';
  const DESC_SEL = 'ytd-text-inline-expander #snippet-text, #description-inline-expander yt-attributed-string';
  const COMMENT_SEL = 'ytd-comment-thread-renderer #content-text, ytd-comment-view-model #content-text';

  const MAX_ITEMS_PER_SCAN = 24;
  const CAPTION_BATCH_SIZE = 18;

  // ============ 纯函数（供单元测试与运行时共用） ============
  function needsTranslation(text, opts) {
    const o = opts || {};
    const target = String(o.targetLang || 'zh-CN').toLowerCase();
    if (!/^zh/i.test(target)) {
      const s0 = String(text == null ? '' : text).trim();
      return s0.length >= 2 && !PURE_TIME_OR_URL_RE.test(s0);
    }

    const s = String(text == null ? '' : text).trim();
    if (s.length < 2) return false;
    if (PURE_TIME_OR_URL_RE.test(s)) return false;

    // 1) 优先识别粤语与闽南语/台语（避免被常规汉字占比误判为普通话）
    if (AcgCorpus) {
      if (typeof AcgCorpus.isCantoneseText === 'function' && AcgCorpus.isCantoneseText(s)) return true;
      if (typeof AcgCorpus.detectStyle === 'function' && AcgCorpus.detectStyle({ prevContext: s }) === 'nan') return true;
    }

    // 2) 日文假名 / 韩文谚文 / 西里尔 / 泰文 / 阿拉伯 / 希腊
    if (KANA_RE.test(s) || HANGUL_RE.test(s) || OTHER_SCRIPT_RE.test(s)) return true;

    // 3) 拉丁字母词判断
    const cleaned = s.replace(/https?:\/\/\S+/g, ' ').replace(/@[\w.-]+/g, ' ').trim();
    const latinWords = cleaned.match(/[A-Za-z]{2,}/g) || [];
    if (!latinWords.length) return false;

    const cjkCount = (cleaned.match(CJK_RE) || []).length;
    const latinCount = (cleaned.match(LATIN_LETTER_RE) || []).length;
    const nonBrandWords = latinWords.filter(w => !SINGLE_BRAND_RE.test(w));

    if (nonBrandWords.length === 0 && cjkCount === 0 && latinWords.length <= 2) return false;
    if (latinCount >= 3 && cjkCount / Math.max(1, cjkCount + latinCount) < 0.55) {
      return true;
    }
    return false;
  }

  function extractCaptionTracksFromHtml(html, expectedVid) {
    const src = String(html == null ? '' : html);
    if (!src) return [];

    if (expectedVid) {
      const vdMatch = src.match(/"videoDetails"\s*:\s*\{[^{}]{0,260}"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/);
      if (vdMatch && vdMatch[1] !== expectedVid) return [];
    }

    const marker = '"captionTracks":';
    let pos = src.indexOf(marker);
    while (pos >= 0) {
      let i = pos + marker.length;
      while (i < src.length && /\s/.test(src[i])) i++;
      if (src[i] === '[') {
        const start = i;
        let depth = 0;
        let inStr = false;
        let escaped = false;
        for (; i < src.length; i++) {
          const ch = src[i];
          if (inStr) {
            if (escaped) {
              escaped = false;
            } else if (ch === '\\') {
              escaped = true;
            } else if (ch === '"') {
              inStr = false;
            }
            continue;
          }
          if (ch === '"') {
            inStr = true;
          } else if (ch === '[') {
            depth++;
          } else if (ch === ']') {
            depth--;
            if (depth === 0) {
              const rawJson = src.slice(start, i + 1);
              try {
                const parsed = JSON.parse(rawJson);
                if (Array.isArray(parsed) && parsed.length) return parsed;
              } catch (_e) { /* 继续查找下一个 */ }
              break;
            }
          }
        }
      }
      pos = src.indexOf(marker, pos + marker.length);
    }
    return [];
  }

  function pickBestCaptionTrack(tracks) {
    const list = Array.isArray(tracks) ? tracks : [];
    const usable = list.filter(t => {
      if (!t || !t.baseUrl) return false;
      const lang = String(t.languageCode || '').toLowerCase();
      if (!lang) return false;
      // 跳过纯简体中文轨道，优先找非中文原语言轨道用于双语翻译
      if (/^zh(?:-hans|-cn)?$/i.test(lang)) return false;
      return true;
    });
    if (!usable.length) return null;

    const langRank = (code) => {
      const c = String(code || '').toLowerCase();
      if (c === 'ja' || c.startsWith('ja-')) return 10;
      if (c === 'en' || c.startsWith('en-')) return 9;
      if (c === 'yue' || c === 'zh-hk') return 8;
      if (c === 'ko' || c.startsWith('ko-')) return 7;
      if (c === 'zh-tw' || c.startsWith('nan')) return 6;
      return 1;
    };

    usable.sort((a, b) => {
      const aAuto = a.kind === 'asr' ? 1 : 0;
      const bAuto = b.kind === 'asr' ? 1 : 0;
      if (aAuto !== bAuto) return aAuto - bAuto; // 人工轨道优先于自动 ASR
      return langRank(b.languageCode) - langRank(a.languageCode);
    });
    return usable[0];
  }

  function decodeXmlEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
        const cp = parseInt(hex, 16);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : _m;
      })
      .replace(/&#(\d+);/g, (_m, dec) => {
        const cp = parseInt(dec, 10);
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : _m;
      })
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&amp;/g, '&');
  }

  function cleanCaptionLine(s) {
    const out = String(s == null ? '' : s).replace(/\r?\n/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (!out) return '';
    if (NOISE_CAPTION_RE.test(out)) return '';
    return out;
  }

  function finalizeCaptionList(rawList) {
    const out = [];
    for (const c of rawList) {
      if (!c || !c.orig) continue;
      const prev = out.length ? out[out.length - 1] : null;
      if (prev && prev.orig === c.orig && Math.abs(c.start - prev.end) < 0.8) {
        prev.end = Math.max(prev.end, c.end);
      } else {
        out.push({
          start: Math.round(c.start * 1000) / 1000,
          end: Math.round(c.end * 1000) / 1000,
          orig: c.orig
        });
      }
    }
    return out;
  }

  function parseYoutubeJson3Captions(json) {
    const data = typeof json === 'string'
      ? (() => { try { return JSON.parse(json); } catch (_e) { return null; } })()
      : json;
    if (!data || !Array.isArray(data.events)) return [];

    const raw = [];
    for (let i = 0; i < data.events.length; i++) {
      const ev = data.events[i];
      if (!ev || !Array.isArray(ev.segs)) continue;
      const startMs = Number(ev.tStartMs);
      if (!Number.isFinite(startMs) || startMs < 0) continue;
      const durMs = Number(ev.dDurationMs);
      const orig = cleanCaptionLine(ev.segs.map(seg => (seg && seg.utf8) || '').join(''));
      if (!orig) continue;
      const start = startMs / 1000;
      const end = (Number.isFinite(durMs) && durMs > 0) ? (startMs + durMs) / 1000 : start + 3.0;
      raw.push({ start, end: Math.max(end, start + 0.5), orig });
    }
    return finalizeCaptionList(raw);
  }

  function parseYoutubeXmlCaptions(xml) {
    const src = String(xml == null ? '' : xml);
    if (!src) return [];
    const raw = [];
    const re = /<text\s+([^>]*)>([\s\S]*?)<\/text>/gi;
    let m;
    while ((m = re.exec(src))) {
      const attrs = m[1] || '';
      const sm = attrs.match(/\bstart="([^"]+)"/i);
      const dm = attrs.match(/\bdur="([^"]+)"/i);
      const start = sm ? Number(sm[1]) : NaN;
      const dur = dm ? Number(dm[1]) : 3.0;
      if (!Number.isFinite(start) || start < 0) continue;
      const orig = cleanCaptionLine(decodeXmlEntities(m[2]));
      if (!orig) continue;
      const end = Number.isFinite(dur) && dur > 0 ? start + dur : start + 3.0;
      raw.push({ start, end: Math.max(end, start + 0.5), orig });
    }
    return finalizeCaptionList(raw);
  }

  function parseLrcLyrics(lrcText, maxDuration) {
    const raw = String(lrcText == null ? '' : lrcText);
    if (!raw.trim()) return [];
    let offsetMs = 0;
    const offMatch = raw.match(/\[offset:\s*([+-]?\d+)\s*\]/i);
    if (offMatch) {
      const n = Number(offMatch[1]);
      if (Number.isFinite(n)) offsetMs = n;
    }
    const offsetSec = offsetMs / 1000;
    const entries = [];
    const lines = raw.split(/\r?\n/);
    const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    const metaRe = /^\[(?:ar|ti|al|by|offset|length|re|ve|id):/i;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || metaRe.test(trimmed)) continue;
      const times = [];
      tagRe.lastIndex = 0;
      let m;
      let lastEnd = 0;
      while ((m = tagRe.exec(trimmed))) {
        const mm = Number(m[1]);
        const ss = Number(m[2]);
        const frac = m[3] != null ? Number(m[3]) / Math.pow(10, m[3].length) : 0;
        if (Number.isFinite(mm) && Number.isFinite(ss)) {
          times.push(mm * 60 + ss + frac + offsetSec);
        }
        lastEnd = m.index + m[0].length;
      }
      if (!times.length) continue;
      const orig = trimmed.slice(lastEnd).replace(/\s{2,}/g, ' ').trim();
      if (!orig || /^[♪♫♬🎵\s\-_~.*]+$/.test(orig)) continue;
      for (const t of times) {
        if (t >= 0) entries.push({ start: Math.round(t * 1000) / 1000, orig });
      }
    }

    entries.sort((a, b) => a.start - b.start);
    const maxDur = Number.isFinite(Number(maxDuration)) && Number(maxDuration) > 0 ? Number(maxDuration) : NaN;
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const cur = entries[i];
      if (Number.isFinite(maxDur) && cur.start >= maxDur) continue;
      const nextStart = i + 1 < entries.length ? entries[i + 1].start : cur.start + 4.5;
      let end = nextStart > cur.start ? Math.min(nextStart, cur.start + 8.0) : cur.start + 4.0;
      if (Number.isFinite(maxDur)) end = Math.min(end, maxDur);
      if (end <= cur.start) end = cur.start + 0.8;
      out.push({ start: cur.start, end: Math.round(end * 1000) / 1000, orig: cur.orig });
    }
    return out;
  }

  // ============ 运行时状态与 DOM 翻译引擎 ============
  const STATE = {
    cfg: Object.assign({}, DEFAULT_CONFIG),
    inFlight: new WeakSet(),
    translatedCount: 0,
    captionVid: '',
    captionState: 'idle', // 'idle' | 'loading' | 'ok' | 'none' | 'error'
    captionCueCount: 0,
    runToken: 0,
    scanning: false
  };

  function isWatchPage() {
    try {
      return typeof location !== 'undefined' && /^\/watch/.test(location.pathname || '');
    } catch (_e) {
      return false;
    }
  }

  function extractVid(href) {
    const s = String(href || (typeof location !== 'undefined' ? location.href : ''));
    const m = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);
    if (m) return m[1];
    const ms = s.match(/\/shorts\/([A-Za-z0-9_-]{11})/);
    return ms ? ms[1] : '';
  }

  function currentWatchTitle() {
    if (typeof document === 'undefined') return '';
    const el = document.querySelector(TITLE_MAIN_SEL);
    return el ? String(el.textContent || '').trim().slice(0, 120) : '';
  }

  function currentWatchChannel() {
    if (typeof document === 'undefined') return '';
    const el = document.querySelector('#owner #channel-name a, ytd-channel-name a, ytm-slim-owner-renderer a');
    return el ? String(el.textContent || '').trim().slice(0, 80) : '';
  }

  function currentWatchDuration() {
    if (typeof document === 'undefined') return 0;
    const v = document.querySelector('#movie_player video.html5-main-video, video.html5-main-video, #movie_player video');
    return v && Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 0;
  }

  function isLikelySong(title, channel, pageUrl) {
    if (STATE.cfg.styleMode === 'song') return true;
    if (AcgCorpus && typeof AcgCorpus.detectStyle === 'function') {
      return AcgCorpus.detectStyle({ title: title || '', channel: channel || '', url: pageUrl || '' }) === 'song';
    }
    return /[?&](?:list=RD|start_radio=1)/i.test(String(pageUrl || ''));
  }

  function sendMsg(msg) {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
        return chrome.runtime.sendMessage(msg).catch(e => ({ ok: false, error: e && e.message }));
      }
    } catch (e) {
      return Promise.resolve({ ok: false, error: e && e.message });
    }
    return Promise.resolve({ ok: false, error: 'runtime unavailable' });
  }

  function notifyStatus() {
    if (typeof STATE.cfg.onStatusChange === 'function') {
      try { STATE.cfg.onStatusChange(getStatus()); } catch (_e) { /* ignore */ }
    }
  }

  function removeAllInjected() {
    if (typeof document === 'undefined') return;
    document.querySelectorAll('.ytopt-tr-line').forEach(node => {
      if (node && node.parentElement) node.parentElement.removeChild(node);
    });
    document.querySelectorAll('[data-ytopt-tr-src]').forEach(el => {
      el.removeAttribute('data-ytopt-tr-src');
      el.classList.remove('ytopt-tr-hide-orig');
    });
    STATE.translatedCount = 0;
  }

  function findExistingLine(anchor, cls) {
    if (!anchor) return null;
    const next = anchor.nextElementSibling;
    if (next && next.classList && next.classList.contains(cls)) return next;
    if (anchor.parentElement) {
      const found = anchor.parentElement.querySelector('.' + cls);
      if (found && found.getAttribute('data-ytopt-tr-for') === anchor.getAttribute('data-ytopt-tr-id')) {
        return found;
      }
    }
    return null;
  }

  let nextElId = 1;
  function renderTranslationNode(el, origText, translatedText, kind) {
    if (!el || !el.isConnected || !translatedText) return;
    if (translatedText.trim() === origText.trim()) return;

    const cls = kind === 'title'
      ? 'ytopt-tr-title'
      : (kind === 'card'
        ? 'ytopt-tr-card'
        : (kind === 'desc' ? 'ytopt-tr-desc' : 'ytopt-tr-comment'));

    let trId = el.getAttribute('data-ytopt-tr-id');
    if (!trId) {
      trId = 'tr' + (nextElId++);
      el.setAttribute('data-ytopt-tr-id', trId);
    }

    let node = findExistingLine(el, cls);
    const isNew = !node;
    if (!node) {
      const tag = kind === 'card' ? 'span' : 'div';
      node = document.createElement(tag);
      node.className = 'ytopt-tr-line ' + cls;
      node.setAttribute('data-ytopt-tr-for', trId);
    }
    node.textContent = translatedText;

    if (isNew) {
      if (kind === 'title' && el.parentElement) {
        el.parentElement.appendChild(node);
      } else if (typeof el.insertAdjacentElement === 'function') {
        el.insertAdjacentElement('afterend', node);
      } else if (el.parentElement) {
        el.parentElement.appendChild(node);
      }
      STATE.translatedCount++;
    }

    if (STATE.cfg.bilingual === false) {
      el.classList.add('ytopt-tr-hide-orig');
    } else {
      el.classList.remove('ytopt-tr-hide-orig');
    }
  }

  function isSkippedComment(el) {
    if (!el || !el.closest) return false;
    const thread = el.closest('ytd-comment-thread-renderer, ytd-comment-view-model');
    if (!thread) return false;
    if (thread.getAttribute && thread.getAttribute('data-ytopt-spam-folded') === '1') return true;
    return !!thread.querySelector('.ytopt-spam-fold');
  }

  function collectCandidates() {
    if (typeof document === 'undefined') return [];
    const items = [];
    const seen = new Set();

    const pushEl = (el, kind, limit) => {
      if (!el || seen.has(el) || STATE.inFlight.has(el)) return;
      if (items.length >= limit) return;
      if (el.classList && el.classList.contains('ytopt-tr-line')) return;
      if (kind === 'comment' && isSkippedComment(el)) return;

      const txt = String(el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt || txt.length > 600) return;

      const prevSrc = el.getAttribute('data-ytopt-tr-src');
      if (prevSrc === txt) return;
      if (!needsTranslation(txt, { targetLang: STATE.cfg.targetLang })) return;

      seen.add(el);
      items.push({ el, kind, text: txt });
    };

    if (STATE.cfg.translateTitles !== false) {
      if (isWatchPage()) {
        document.querySelectorAll(TITLE_MAIN_SEL).forEach(el => pushEl(el, 'title', MAX_ITEMS_PER_SCAN));
      }
      document.querySelectorAll(CARD_TITLE_SEL).forEach(el => pushEl(el, 'card', MAX_ITEMS_PER_SCAN));
    }
    if (STATE.cfg.translateDesc !== false && isWatchPage()) {
      document.querySelectorAll(DESC_SEL).forEach(el => pushEl(el, 'desc', MAX_ITEMS_PER_SCAN));
    }
    if (STATE.cfg.translateComments !== false && isWatchPage()) {
      document.querySelectorAll(COMMENT_SEL).forEach(el => pushEl(el, 'comment', MAX_ITEMS_PER_SCAN));
    }
    return items;
  }

  async function scanPage() {
    if (typeof document === 'undefined' || !STATE.cfg.enabled) return;
    if (isWatchPage() && STATE.cfg.translateCaptions !== false) {
      const vid = extractVid();
      if (vid && vid !== STATE.captionVid) {
        loadAndTranslateCaptions(false);
      }
    }
    if (STATE.scanning) return;

    const batch = collectCandidates();
    if (!batch.length) return;

    STATE.scanning = true;
    const token = STATE.runToken;
    batch.forEach(it => STATE.inFlight.add(it.el));

    try {
      const resp = await sendMsg({
        type: 'translateTexts',
        texts: batch.map(it => it.text),
        targetLang: STATE.cfg.targetLang || 'zh-CN',
        sourceLang: 'auto',
        videoTitle: isWatchPage() ? currentWatchTitle() : '',
        pageUrl: typeof location !== 'undefined' ? location.href : '',
        styleMode: STATE.cfg.styleMode || 'auto'
      });
      if (token !== STATE.runToken || !STATE.cfg.enabled) return;
      if (resp && resp.ok && Array.isArray(resp.translations)) {
        for (let i = 0; i < batch.length; i++) {
          const item = batch[i];
          const tr = String(resp.translations[i] || '').trim();
          if (!tr) continue;
          item.el.setAttribute('data-ytopt-tr-src', item.text);
          renderTranslationNode(item.el, item.text, tr, item.kind);
        }
        notifyStatus();
      }
    } catch (e) {
      console.warn(LOG, '页面翻译失败:', e && e.message);
    } finally {
      batch.forEach(it => STATE.inFlight.delete(it.el));
      STATE.scanning = false;
    }
  }

  async function fetchCaptionTracks(vid) {
    if (typeof document !== 'undefined' && document.scripts) {
      for (let i = 0; i < document.scripts.length; i++) {
        const txt = document.scripts[i].textContent || '';
        if (txt.indexOf('"captionTracks"') < 0) continue;
        const tracks = extractCaptionTracksFromHtml(txt, vid);
        if (tracks.length) return tracks;
      }
    }
    if (typeof fetch === 'function') {
      try {
        const resp = await fetch('https://www.youtube.com/watch?v=' + encodeURIComponent(vid), {
          credentials: 'include'
        });
        if (resp && resp.ok) {
          const html = await resp.text();
          return extractCaptionTracksFromHtml(html, vid);
        }
      } catch (_e) { /* ignore */ }
    }
    return [];
  }

  function triggerAutoLocalAsr(vid) {
    const roast = (typeof self !== 'undefined' && self.YtSubtitleRoast)
      ? self.YtSubtitleRoast
      : (typeof window !== 'undefined' ? window.YtSubtitleRoast : null);
    if (roast && typeof roast.maybeAutoStartLocalAsr === 'function') {
      try { roast.maybeAutoStartLocalAsr(vid); } catch (_e) { /* ignore */ }
    }
  }

  async function loadAndTranslateLyrics(vidInput, opts) {
    if (!isWatchPage()) return { ok: false, reason: 'not-watch-page' };
    const vid = vidInput || extractVid();
    if (!vid) return { ok: false, reason: 'no-vid' };
    const o = opts || {};
    const token = STATE.runToken;
    const title = currentWatchTitle();
    const channel = currentWatchChannel();
    const duration = currentWatchDuration();
    const pageUrl = typeof location !== 'undefined' ? location.href : '';

    STATE.captionVid = vid;
    STATE.captionState = 'lrc-loading';
    notifyStatus();

    try {
      const lrcResp = await sendMsg({
        type: 'fetchLrclibLyrics',
        title,
        channel,
        duration
      });
      if (token !== STATE.runToken || vid !== extractVid()) return { ok: false, reason: 'aborted' };
      if (!lrcResp || !lrcResp.ok || !lrcResp.match || !lrcResp.match.syncedLyrics) {
        STATE.captionState = 'none';
        notifyStatus();
        if (!o.force) triggerAutoLocalAsr(vid);
        return { ok: false, reason: (lrcResp && lrcResp.reason) || 'not-found' };
      }

      const parsed = parseLrcLyrics(lrcResp.match.syncedLyrics, duration);
      if (!parsed.length) {
        STATE.captionState = 'none';
        notifyStatus();
        if (!o.force) triggerAutoLocalAsr(vid);
        return { ok: false, reason: 'empty-lrc' };
      }

      const bilingual = [];
      for (let i = 0; i < parsed.length; i += CAPTION_BATCH_SIZE) {
        const chunk = parsed.slice(i, i + CAPTION_BATCH_SIZE);
        const resp = await sendMsg({
          type: 'translateTexts',
          texts: chunk.map(c => c.orig),
          targetLang: STATE.cfg.targetLang || 'zh-CN',
          sourceLang: 'auto',
          isMusic: true,
          videoTitle: title,
          pageUrl,
          styleMode: STATE.cfg.styleMode || 'auto'
        });
        if (token !== STATE.runToken || vid !== extractVid()) return { ok: false, reason: 'aborted' };
        const trs = (resp && resp.ok && Array.isArray(resp.translations)) ? resp.translations : [];
        for (let j = 0; j < chunk.length; j++) {
          bilingual.push({
            start: chunk[j].start,
            end: chunk[j].end,
            orig: chunk[j].orig,
            zh: String(trs[j] || '').trim() || chunk[j].orig
          });
        }
      }

      STATE.captionState = 'lrc';
      STATE.captionCueCount = bilingual.length;

      const roast = (typeof self !== 'undefined' && self.YtSubtitleRoast)
        ? self.YtSubtitleRoast
        : (typeof window !== 'undefined' ? window.YtSubtitleRoast : null);
      if (roast && typeof roast.loadExternalCues === 'function') {
        roast.loadExternalCues(vid, bilingual, {
          source: 'lrc',
          trackName: lrcResp.match.trackName || '',
          artistName: lrcResp.match.artistName || '',
          force: !!o.force
        });
      }
      notifyStatus();
      return {
        ok: true,
        cueCount: bilingual.length,
        trackName: lrcResp.match.trackName || '',
        artistName: lrcResp.match.artistName || ''
      };
    } catch (e) {
      if (token === STATE.runToken) {
        STATE.captionState = 'none';
        console.warn(LOG, 'LRCLIB 歌词匹配失败:', e && e.message);
        notifyStatus();
      }
      return { ok: false, reason: 'error' };
    }
  }

  async function loadAndTranslateCaptions(force) {
    if (!STATE.cfg.enabled || !isWatchPage()) return;
    const vid = extractVid();
    if (!vid) return;
    if (force === 'lyrics') return loadAndTranslateLyrics(vid, { force: true });
    if (STATE.cfg.translateCaptions === false) {
      if (STATE.cfg.autoLyrics !== false && (force || STATE.captionVid !== vid)) {
        const t = currentWatchTitle();
        const ch = currentWatchChannel();
        const pu = typeof location !== 'undefined' ? location.href : '';
        if (isLikelySong(t, ch, pu)) return loadAndTranslateLyrics(vid, { force: false });
      }
      return;
    }
    if (!force && STATE.captionVid === vid) return;

    STATE.captionVid = vid;
    STATE.captionState = 'loading';
    STATE.captionCueCount = 0;
    const token = STATE.runToken;
    notifyStatus();

    const tryLyricsFallback = () => {
      if (STATE.cfg.autoLyrics === false) return false;
      const t = currentWatchTitle();
      const ch = currentWatchChannel();
      const pu = typeof location !== 'undefined' ? location.href : '';
      if (!isLikelySong(t, ch, pu)) return false;
      loadAndTranslateLyrics(vid, { force: false });
      return true;
    };

    try {
      const tracks = await fetchCaptionTracks(vid);
      if (token !== STATE.runToken || vid !== extractVid()) return;

      const best = pickBestCaptionTrack(tracks);
      if (!best || !best.baseUrl) {
        if (!tryLyricsFallback()) {
          STATE.captionState = 'none';
          notifyStatus();
          triggerAutoLocalAsr(vid);
        }
        return;
      }

      const sep = best.baseUrl.indexOf('?') >= 0 ? '&' : '?';
      const capUrl = best.baseUrl.indexOf('fmt=') >= 0 ? best.baseUrl : (best.baseUrl + sep + 'fmt=json3');
      const capResp = await fetch(capUrl, { credentials: 'include' });
      if (!capResp || !capResp.ok) {
        if (!tryLyricsFallback()) {
          STATE.captionState = 'error';
          notifyStatus();
          triggerAutoLocalAsr(vid);
        }
        return;
      }

      const rawText = await capResp.text();
      if (token !== STATE.runToken || vid !== extractVid()) return;

      let parsed = [];
      if (rawText.trim().startsWith('{')) {
        parsed = parseYoutubeJson3Captions(rawText);
      } else {
        parsed = parseYoutubeXmlCaptions(rawText);
      }
      if (!parsed.length) {
        if (!tryLyricsFallback()) {
          STATE.captionState = 'none';
          notifyStatus();
          triggerAutoLocalAsr(vid);
        }
        return;
      }

      const title = currentWatchTitle();
      const pageUrl = typeof location !== 'undefined' ? location.href : '';
      const srcLang = String(best.languageCode || 'auto').toLowerCase();
      const bilingual = [];

      for (let i = 0; i < parsed.length; i += CAPTION_BATCH_SIZE) {
        const chunk = parsed.slice(i, i + CAPTION_BATCH_SIZE);
        const resp = await sendMsg({
          type: 'translateTexts',
          texts: chunk.map(c => c.orig),
          targetLang: STATE.cfg.targetLang || 'zh-CN',
          sourceLang: srcLang || 'auto',
          videoTitle: title,
          pageUrl,
          styleMode: STATE.cfg.styleMode || 'auto'
        });
        if (token !== STATE.runToken || vid !== extractVid()) return;
        const trs = (resp && resp.ok && Array.isArray(resp.translations)) ? resp.translations : [];
        for (let j = 0; j < chunk.length; j++) {
          bilingual.push({
            start: chunk[j].start,
            end: chunk[j].end,
            orig: chunk[j].orig,
            zh: String(trs[j] || '').trim() || chunk[j].orig
          });
        }
      }

      STATE.captionState = 'ok';
      STATE.captionCueCount = bilingual.length;

      const roast = (typeof self !== 'undefined' && self.YtSubtitleRoast)
        ? self.YtSubtitleRoast
        : (typeof window !== 'undefined' ? window.YtSubtitleRoast : null);
      if (roast && typeof roast.loadExternalCues === 'function') {
        roast.loadExternalCues(vid, bilingual, {
          source: 'yt-cc',
          lang: best.languageCode,
          isAuto: best.kind === 'asr'
        });
      }
      notifyStatus();
    } catch (e) {
      if (token === STATE.runToken) {
        STATE.captionState = 'error';
        console.warn(LOG, '自带字幕翻译失败:', e && e.message);
        notifyStatus();
      }
    }
  }

  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    const prevEnabled = STATE.cfg.enabled;
    const prevBilingual = STATE.cfg.bilingual;
    STATE.cfg = Object.assign({}, DEFAULT_CONFIG, STATE.cfg, cfg);
    if (!STATE.cfg.enabled && prevEnabled) {
      STATE.runToken++;
      removeAllInjected();
    } else if (STATE.cfg.enabled && STATE.cfg.bilingual !== prevBilingual && typeof document !== 'undefined') {
      document.querySelectorAll('[data-ytopt-tr-src]').forEach(el => {
        if (STATE.cfg.bilingual === false) el.classList.add('ytopt-tr-hide-orig');
        else el.classList.remove('ytopt-tr-hide-orig');
      });
    }
    notifyStatus();
  }

  function onNavigate() {
    STATE.runToken++;
    STATE.captionVid = '';
    STATE.captionState = 'idle';
    STATE.captionCueCount = 0;
    STATE.scanning = false;
    notifyStatus();
  }

  function getStatus() {
    return {
      enabled: !!STATE.cfg.enabled,
      translatedCount: STATE.translatedCount,
      captionState: STATE.captionState,
      captionCueCount: STATE.captionCueCount,
      vid: STATE.captionVid || extractVid()
    };
  }

  return {
    DEFAULT_CONFIG,
    // 纯函数
    needsTranslation,
    extractCaptionTracksFromHtml,
    pickBestCaptionTrack,
    parseYoutubeJson3Captions,
    parseYoutubeXmlCaptions,
    parseLrcLyrics,
    // 运行时
    applyConfig,
    scanPage,
    loadAndTranslateCaptions,
    loadAndTranslateLyrics,
    onNavigate,
    getStatus
  };
});
