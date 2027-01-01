/**
 * YouTube 优化助手 - AI 生肉烤熟肉双语字幕模块（UMD）
 * 支持两种模式：
 *   1. 一键整片烤时间轴字幕（Gemini API 直读公开 YouTube 链接，按段并行，自动本地缓存）
 *   2. 边播边烤实时同传（captureStream + MediaRecorder 独立切片，base64 音轨送 Gemini API）
 * 全程使用原生 DOM API 构建字幕叠层，兼容 YouTube 严格 Trusted Types CSP。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    try {
      Object.defineProperty(root, 'YtSubtitleRoast', {
        value: api, configurable: true, writable: true, enumerable: false
      });
    } catch (_e) {
      root.YtSubtitleRoast = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const LOG = '[YT优化·烤肉]';
  const AcgCorpus = (typeof self !== 'undefined' && self.YtAcgCorpus)
    ? self.YtAcgCorpus
    : (typeof window !== 'undefined' && window.YtAcgCorpus
      ? window.YtAcgCorpus
      : (typeof require === 'function' ? (() => { try { return require('./acg-corpus.js'); } catch (_e) { return null; } })() : null));
  const DEFAULT_CONFIG = {
    enabled: true,
    engine: 'auto', // 'auto' | 'local' | 'gemini'
    localAsrEnabled: true,
    autoLocalAsr: true,
    localAsrUrl: 'http://127.0.0.1:8091',
    apiKey: '',
    baseUrl: 'https://generativelanguage.googleapis.com',
    model: 'gemini-3.5-flash-lite',
    apiMode: 'auto',
    displayMode: 'bilingual',
    styleMode: 'auto',
    customGlossary: '',
    segmentSec: 300,
    liveChunkSec: 8,
    audioOnly: true,
    autoFallbackLive: true,
    fontSize: 20,
    onToast: null,
    onStatusChange: null
  };

  // ============ 纯函数（供单元测试与核心管线共用） ============
  function parseTimestampToSec(val) {
    if (typeof val === 'number') {
      return Number.isFinite(val) && val >= 0 ? val : NaN;
    }
    if (val == null) return NaN;
    let s = String(val).trim();
    if (!s) return NaN;
    // 纯数字或 "12.5s"
    const numMatch = s.match(/^(\d+(?:\.\d+)?)s?$/i);
    if (numMatch) {
      const n = Number(numMatch[1]);
      return Number.isFinite(n) && n >= 0 ? n : NaN;
    }
    // MM:SS(.mmm) 或 HH:MM:SS(,mmm)
    s = s.replace(',', '.');
    const parts = s.split(':');
    if (parts.length === 2 || parts.length === 3) {
      const nums = parts.map(Number);
      if (nums.some(n => !Number.isFinite(n) || n < 0)) return NaN;
      if (parts.length === 2) return nums[0] * 60 + nums[1];
      return nums[0] * 3600 + nums[1] * 60 + nums[2];
    }
    return NaN;
  }

  function parseModelJson(text) {
    const raw = String(text == null ? '' : text).trim();
    if (!raw) return [];
    const cleaned = raw
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();

    const extractCues = (parsed) => {
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.cues)) return parsed.cues;
      if (parsed && Array.isArray(parsed.subtitles)) return parsed.subtitles;
      if (parsed && Array.isArray(parsed.segments)) return parsed.segments;
      return null;
    };

    try {
      const res = extractCues(JSON.parse(cleaned));
      if (res) return res;
    } catch (_e) { /* 回退到截取首段 JSON */ }

    const firstObj = cleaned.indexOf('{');
    const lastObj = cleaned.lastIndexOf('}');
    if (firstObj >= 0 && lastObj > firstObj) {
      try {
        const res = extractCues(JSON.parse(cleaned.slice(firstObj, lastObj + 1)));
        if (res) return res;
      } catch (_e) { /* ignore */ }
    }
    const firstArr = cleaned.indexOf('[');
    const lastArr = cleaned.lastIndexOf(']');
    if (firstArr >= 0 && lastArr > firstArr) {
      try {
        const res = extractCues(JSON.parse(cleaned.slice(firstArr, lastArr + 1)));
        if (res) return res;
      } catch (_e) { /* ignore */ }
    }
    return [];
  }

  function normalizeCueText(v) {
    return String(v == null ? '' : v).replace(/\r\n/g, '\n').trim();
  }

  function normalizeSegmentCues(rawCues, segStart, segEnd, opts) {
    const o = opts || {};
    const list = Array.isArray(rawCues) ? rawCues : [];
    const startBase = Number.isFinite(Number(segStart)) ? Math.max(0, Number(segStart)) : 0;
    const endBound = Number.isFinite(Number(segEnd)) && Number(segEnd) > startBase ? Number(segEnd) : NaN;
    const segLen = Number.isFinite(endBound) ? (endBound - startBase) : NaN;
    const maxDur = Number.isFinite(Number(o.maxDuration)) && Number(o.maxDuration) > 0
      ? Number(o.maxDuration) : NaN;

    const prelim = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const start = parseTimestampToSec(item.startSec != null ? item.startSec : (item.start != null ? item.start : item.start_time));
      const end = parseTimestampToSec(item.endSec != null ? item.endSec : (item.end != null ? item.end : item.end_time));
      const orig = normalizeCueText(item.orig != null ? item.orig : (item.original != null ? item.original : (item.src != null ? item.src : item.text)));
      const zh = normalizeCueText(item.zh != null ? item.zh : (item.cn != null ? item.cn : (item.translation != null ? item.translation : item.zh_cn)));
      if (!Number.isFinite(start)) continue;
      if (!orig && !zh) continue;
      prelim.push({ start, end, orig, zh });
    }
    if (!prelim.length) return [];

    // 智能判断是否需要按段起点重基准（相对时间 vs 绝对时间）
    let needRebase = false;
    if (startBase > 0) {
      if (o.forceRelative) {
        needRebase = true;
      } else if (startBase > 5) {
        const relCeiling = Number.isFinite(segLen) ? (segLen + 15) : Infinity;
        const looksRelativeCount = prelim.filter(c => c.start < startBase - 2 && c.start <= relCeiling).length;
        if (looksRelativeCount >= Math.ceil(prelim.length * 0.6)) {
          needRebase = true;
        }
      }
    }

    const out = [];
    for (const c of prelim) {
      let s = needRebase ? (c.start + startBase) : c.start;
      let e = Number.isFinite(c.end) ? (needRebase ? (c.end + startBase) : c.end) : NaN;
      if (!Number.isFinite(e) || e <= s) {
        e = s + 3.5;
        if (Number.isFinite(endBound)) e = Math.min(e, endBound);
      }
      if (s < 0) s = 0;
      if (Number.isFinite(maxDur)) {
        if (s >= maxDur) continue;
        e = Math.min(e, maxDur);
      }
      if (e <= s) e = s + 0.5;
      let finalZh = c.zh;
      if (AcgCorpus && typeof AcgCorpus.postProcessTranslation === 'function' && c.orig && finalZh) {
        finalZh = AcgCorpus.postProcessTranslation(c.orig, finalZh, {
          target: 'zh-CN',
          sourceLang: 'auto',
          isMusic: o.styleMode === 'song' || o.domain === 'song' || o.domain === 'music',
          videoTitle: o.title || '',
          domain: (o.styleMode && o.styleMode !== 'auto') ? o.styleMode : (o.domain || '')
        });
      }
      out.push({
        start: Math.round(s * 1000) / 1000,
        end: Math.round(e * 1000) / 1000,
        orig: c.orig,
        zh: finalZh
      });
    }

    out.sort((a, b) => a.start - b.start || a.end - b.end);
    return out;
  }

  function cueKey(s) {
    return String(s || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  }

  function cueScore(c) {
    return (c.zh ? c.zh.length + 100 : 0) + (c.orig ? c.orig.length : 0);
  }

  function mergeCueLists(existing, incoming) {
    const combined = (Array.isArray(existing) ? existing : [])
      .concat(Array.isArray(incoming) ? incoming : [])
      .filter(c => c && Number.isFinite(Number(c.start)) && Number.isFinite(Number(c.end)) && (c.zh || c.orig))
      .map(c => ({
        start: Math.round(Number(c.start) * 1000) / 1000,
        end: Math.round(Number(c.end) * 1000) / 1000,
        orig: normalizeCueText(c.orig),
        zh: normalizeCueText(c.zh)
      }))
      .sort((a, b) => a.start - b.start || a.end - b.end);

    const out = [];
    for (const c of combined) {
      let merged = false;
      for (let i = out.length - 1; i >= 0; i--) {
        const prev = out[i];
        if (c.start - prev.start > 0.6) break;
        const zhMatch = c.zh && prev.zh && cueKey(c.zh) && cueKey(c.zh) === cueKey(prev.zh);
        const origMatch = c.orig && prev.orig && cueKey(c.orig) && cueKey(c.orig) === cueKey(prev.orig);
        if (zhMatch || origMatch) {
          if (cueScore(c) > cueScore(prev)) {
            out[i] = {
              start: Math.min(prev.start, c.start),
              end: Math.max(prev.end, c.end),
              orig: c.orig || prev.orig,
              zh: c.zh || prev.zh
            };
          } else {
            out[i] = {
              start: Math.min(prev.start, c.start),
              end: Math.max(prev.end, c.end),
              orig: prev.orig || c.orig,
              zh: prev.zh || c.zh
            };
          }
          merged = true;
          break;
        }
      }
      if (!merged) out.push(c);
    }
    return out;
  }

  function findActiveCues(cues, currentTime) {
    if (!Array.isArray(cues) || !Number.isFinite(Number(currentTime))) return [];
    const t = Number(currentTime);
    const hits = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (!c) continue;
      if (c.start <= t && t <= c.end) {
        hits.push(c);
        if (hits.length >= 2) break;
      } else if (c.start > t) {
        break;
      }
    }
    return hits;
  }

  function buildSegments(durationSec, segmentSec) {
    const rawSeg = Math.round(Number(segmentSec) || 300);
    const seg = Math.max(60, Math.min(900, rawSeg));
    const dur = Number(durationSec);
    if (!Number.isFinite(dur) || dur <= 0) {
      return [{ start: 0, end: seg }];
    }
    const total = Math.min(dur, 7200);
    const out = [];
    for (let s = 0; s < total; s += seg) {
      const e = Math.min(total, s + seg);
      if (out.length && (e - s) < 20) {
        out[out.length - 1].end = e;
      } else {
        out.push({ start: Math.round(s * 100) / 100, end: Math.round(e * 100) / 100 });
      }
    }
    return out.length ? out : [{ start: 0, end: Math.round(total * 100) / 100 }];
  }

  function formatSrtTime(sec) {
    const safe = Math.max(0, Number.isFinite(Number(sec)) ? Number(sec) : 0);
    const msTotal = Math.round(safe * 1000);
    const ms = msTotal % 1000;
    const sTotal = (msTotal - ms) / 1000;
    const s = sTotal % 60;
    const mTotal = (sTotal - s) / 60;
    const m = mTotal % 60;
    const h = (mTotal - m) / 60;
    const pad2 = n => String(n).padStart(2, '0');
    const pad3 = n => String(n).padStart(3, '0');
    return pad2(h) + ':' + pad2(m) + ':' + pad2(s) + ',' + pad3(ms);
  }

  function exportSrt(cues, mode) {
    const m = mode === 'zh' || mode === 'orig' ? mode : 'bilingual';
    const list = Array.isArray(cues) ? cues : [];
    const blocks = [];
    let idx = 1;
    for (const c of list) {
      if (!c || (!c.zh && !c.orig)) continue;
      let lines = [];
      if (m === 'zh') {
        lines = [c.zh || c.orig];
      } else if (m === 'orig') {
        lines = [c.orig || c.zh];
      } else {
        if (c.zh) lines.push(c.zh);
        if (c.orig && c.orig !== c.zh) lines.push(c.orig);
      }
      blocks.push(idx + '\r\n' + formatSrtTime(c.start) + ' --> ' + formatSrtTime(c.end) + '\r\n' + lines.join('\r\n'));
      idx++;
    }
    return blocks.join('\r\n\r\n');
  }

  // ============ 运行时状态 ============
  const STATE = {
    cfg: Object.assign({}, DEFAULT_CONFIG),
    vid: '',
    source: '', // 'full' | 'live' | 'local-asr' | 'yt-cc' | 'lrc' | ''
    offsetSec: 0,
    cues: [],
    mode: 'idle', // 'idle' | 'full' | 'live'
    cached: false,
    progressText: '',
    statusSpec: null,
    error: '',
    runToken: 0,
    video: null,
    overlay: null,
    statusEl: null,
    boxEl: null,
    zhEl: null,
    origEl: null,
    lastRenderKey: '',
    syncTimer: null,
    timeUpdateHandler: null,
    liveTimer: null,
    liveRecorder: null,
    liveAudioStream: null,
    liveInFlight: 0,
    pendingAutoPlayHandler: null,
    pendingAutoPlayVideo: null
  };

  function _t(key, params, fallback) {
    const i18n = (typeof globalThis !== 'undefined' && globalThis.XI18N)
      ? globalThis.XI18N
      : ((typeof self !== 'undefined' && self.XI18N)
        ? self.XI18N
        : ((typeof window !== 'undefined' && window.XI18N) ? window.XI18N : null));
    if (i18n && typeof i18n.t === 'function') return i18n.t(key, params);
    let s = fallback != null ? String(fallback) : key;
    if (params && typeof params === 'object') {
      s = s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) && params[k] != null ? String(params[k]) : m));
    }
    return s;
  }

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

  function findVideo() {
    if (typeof document === 'undefined') return null;
    return document.querySelector('#movie_player video.html5-main-video, video.html5-main-video, #movie_player video');
  }

  function currentTitle() {
    if (typeof document === 'undefined') return '';
    const el = document.querySelector('h1 yt-formatted-string, h1.title yt-formatted-string, ytd-watch-metadata h1, .slim-video-information-title');
    return el ? String(el.textContent || '').trim().slice(0, 120) : '';
  }

  function currentChannel() {
    if (typeof document === 'undefined') return '';
    const el = document.querySelector('#owner #channel-name a, ytd-channel-name a, ytm-slim-owner-renderer a');
    return el ? String(el.textContent || '').trim().slice(0, 80) : '';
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

  function toast(msg) {
    if (typeof STATE.cfg.onToast === 'function') {
      try { STATE.cfg.onToast(msg); } catch (_e) { /* ignore */ }
    }
  }

  function notifyStatus() {
    if (typeof STATE.cfg.onStatusChange === 'function') {
      try { STATE.cfg.onStatusChange(getStatus()); } catch (_e) { /* ignore */ }
    }
  }

  function applyStatusElement() {
    if (!STATE.statusEl) return;
    const show = !!(STATE.progressText && (STATE.mode !== 'idle' || STATE.error));
    STATE.statusEl.textContent = show ? STATE.progressText : '';
    STATE.statusEl.style.display = show ? 'inline-block' : 'none';
  }

  function setStatus(text, err) {
    STATE.statusSpec = null;
    STATE.progressText = String(text || '');
    if (err !== undefined) STATE.error = String(err || '');
    applyStatusElement();
    notifyStatus();
  }

  function setStatusKey(key, params, err) {
    STATE.statusSpec = key ? { key, params: params || null } : null;
    STATE.progressText = key ? _t(key, params) : '';
    if (err !== undefined) STATE.error = String(err || '');
    applyStatusElement();
    notifyStatus();
  }

  function refreshLocale() {
    if (STATE.statusSpec && STATE.statusSpec.key) {
      STATE.progressText = _t(STATE.statusSpec.key, STATE.statusSpec.params);
      applyStatusElement();
    }
    notifyStatus();
  }

  // ============ 字幕叠层（纯 DOM API，零字符串模板） ============
  function detachSync() {
    if (STATE.syncTimer) { clearInterval(STATE.syncTimer); STATE.syncTimer = null; }
    if (STATE.video && STATE.timeUpdateHandler) {
      try { STATE.video.removeEventListener('timeupdate', STATE.timeUpdateHandler); } catch (_e) { /* ignore */ }
    }
    STATE.timeUpdateHandler = null;
  }

  function renderAtCurrentTime() {
    if (!STATE.overlay || !STATE.boxEl || !STATE.zhEl || !STATE.origEl) return;
    if (!STATE.cfg.enabled || STATE.cfg.displayMode === 'off' || !isWatchPage()) {
      if (STATE.lastRenderKey !== '__hidden__') {
        STATE.boxEl.style.display = 'none';
        STATE.zhEl.textContent = '';
        STATE.origEl.textContent = '';
        STATE.lastRenderKey = '__hidden__';
      }
      return;
    }
    const v = STATE.video && STATE.video.isConnected ? STATE.video : findVideo();
    if (!v || !STATE.cues.length) {
      if (STATE.lastRenderKey !== '__empty__') {
        STATE.boxEl.style.display = 'none';
        STATE.zhEl.textContent = '';
        STATE.origEl.textContent = '';
        STATE.lastRenderKey = '__empty__';
      }
      return;
    }

    const active = findActiveCues(STATE.cues, v.currentTime - (Number(STATE.offsetSec) || 0));
    if (!active.length) {
      if (STATE.lastRenderKey !== '__none__') {
        STATE.boxEl.style.display = 'none';
        STATE.zhEl.textContent = '';
        STATE.origEl.textContent = '';
        STATE.lastRenderKey = '__none__';
      }
      return;
    }

    let zhText = '';
    let origText = '';
    if (STATE.cfg.displayMode === 'zh') {
      zhText = active.map(c => c.zh || c.orig).filter(Boolean).join('\n');
    } else if (STATE.cfg.displayMode === 'orig') {
      origText = active.map(c => c.orig || c.zh).filter(Boolean).join('\n');
    } else {
      zhText = active.map(c => c.zh).filter(Boolean).join('\n');
      origText = active.map(c => (c.orig && c.orig !== c.zh ? c.orig : '')).filter(Boolean).join('\n');
      if (!zhText && origText) { zhText = origText; origText = ''; }
    }

    const key = STATE.cfg.displayMode + '|' + zhText + '|' + origText;
    if (key === STATE.lastRenderKey) return;
    STATE.lastRenderKey = key;

    STATE.zhEl.textContent = zhText;
    STATE.zhEl.style.display = zhText ? 'block' : 'none';
    STATE.origEl.textContent = origText;
    STATE.origEl.style.display = origText ? 'block' : 'none';
    STATE.boxEl.style.display = (zhText || origText) ? 'inline-block' : 'none';
  }

  function applyOverlayStyle() {
    if (!STATE.overlay) return;
    const size = Math.max(12, Math.min(42, Math.round(Number(STATE.cfg.fontSize) || 20)));
    STATE.overlay.style.setProperty('--ytopt-sub-size', size + 'px');
  }

  function mountOverlay(video) {
    if (typeof document === 'undefined') return null;
    const v = video || findVideo();
    if (!v) return null;
    const player = (v.closest && v.closest('#movie_player')) || document.querySelector('#movie_player') || v.parentElement;
    if (!player) return null;

    if (!STATE.overlay || !STATE.overlay.isConnected || STATE.overlay.parentElement !== player) {
      if (STATE.overlay && STATE.overlay.parentElement) {
        try { STATE.overlay.parentElement.removeChild(STATE.overlay); } catch (_e) { /* ignore */ }
      }
      const overlay = document.createElement('div');
      overlay.className = 'ytopt-sub-overlay';

      const statusEl = document.createElement('div');
      statusEl.className = 'ytopt-sub-status';
      statusEl.style.display = 'none';

      const boxEl = document.createElement('div');
      boxEl.className = 'ytopt-sub-box';
      boxEl.style.display = 'none';

      const zhEl = document.createElement('div');
      zhEl.className = 'ytopt-sub-zh';
      const origEl = document.createElement('div');
      origEl.className = 'ytopt-sub-orig';

      boxEl.appendChild(zhEl);
      boxEl.appendChild(origEl);
      overlay.appendChild(statusEl);
      overlay.appendChild(boxEl);

      try {
        if (typeof getComputedStyle === 'function' && getComputedStyle(player).position === 'static') {
          player.style.position = 'relative';
        }
      } catch (_e) { /* ignore */ }
      player.appendChild(overlay);

      STATE.overlay = overlay;
      STATE.statusEl = statusEl;
      STATE.boxEl = boxEl;
      STATE.zhEl = zhEl;
      STATE.origEl = origEl;
      STATE.lastRenderKey = '';
      applyOverlayStyle();
    }

    if (STATE.video !== v || !STATE.timeUpdateHandler) {
      detachSync();
      STATE.video = v;
      STATE.timeUpdateHandler = () => renderAtCurrentTime();
      v.addEventListener('timeupdate', STATE.timeUpdateHandler);
      STATE.syncTimer = setInterval(() => {
        if (STATE.video && !STATE.video.paused && !STATE.video.ended) {
          renderAtCurrentTime();
        }
      }, 150);
    }

    renderAtCurrentTime();
    return STATE.overlay;
  }

  function unmountOverlay() {
    detachSync();
    if (STATE.overlay && STATE.overlay.parentElement) {
      try { STATE.overlay.parentElement.removeChild(STATE.overlay); } catch (_e) { /* ignore */ }
    }
    STATE.overlay = null;
    STATE.statusEl = null;
    STATE.boxEl = null;
    STATE.zhEl = null;
    STATE.origEl = null;
    STATE.video = null;
    STATE.lastRenderKey = '';
  }

  // ============ 缓存读写 ============
  async function persistCache(vid, source) {
    if (!vid || !STATE.cues.length) return;
    STATE.cached = true;
    await sendMsg({
      type: 'saveSubtitleCache',
      vid,
      entry: {
        vid,
        title: currentTitle(),
        source: source || STATE.mode,
        model: STATE.cfg.model,
        cues: STATE.cues
      }
    });
  }

  async function loadCachedForCurrentVideo() {
    if (!isWatchPage()) return false;
    const vid = extractVid();
    if (!vid) return false;
    STATE.vid = vid;
    const resp = await sendMsg({ type: 'getSubtitleCache', vid });
    if (vid !== extractVid()) return false;
    if (resp && resp.ok && resp.entry && Array.isArray(resp.entry.cues) && resp.entry.cues.length) {
      STATE.cues = mergeCueLists([], resp.entry.cues);
      STATE.source = resp.entry.source || 'full';
      STATE.cached = true;
      STATE.error = '';
      STATE.lastRenderKey = '';
      mountOverlay(findVideo());
      setStatusKey('sub.status.cached', { count: STATE.cues.length }, '');
      return true;
    }
    return false;
  }

  // ============ 停止 / 清理 ============
  function stopLiveResources() {
    if (STATE.liveTimer) { clearTimeout(STATE.liveTimer); STATE.liveTimer = null; }
    if (STATE.liveRecorder) {
      const rec = STATE.liveRecorder;
      STATE.liveRecorder = null;
      try {
        if (rec.state && rec.state !== 'inactive') rec.stop();
      } catch (_e) { /* ignore */ }
    }
    if (STATE.liveAudioStream) {
      try {
        STATE.liveAudioStream.getTracks().forEach(t => { try { t.stop(); } catch (_e) { /* ignore */ } });
      } catch (_e) { /* ignore */ }
      STATE.liveAudioStream = null;
    }
  }

  function clearPendingAutoPlay() {
    if (STATE.pendingAutoPlayVideo && STATE.pendingAutoPlayHandler) {
      try {
        STATE.pendingAutoPlayVideo.removeEventListener('play', STATE.pendingAutoPlayHandler);
      } catch (_e) { /* ignore */ }
    }
    STATE.pendingAutoPlayVideo = null;
    STATE.pendingAutoPlayHandler = null;
  }

  function stopAll(silent) {
    const wasRunning = STATE.mode !== 'idle';
    STATE.runToken++;
    clearPendingAutoPlay();
    stopLiveResources();
    STATE.mode = 'idle';
    if (!silent && wasRunning) {
      if (STATE.cues.length) setStatusKey('sub.status.stopped', { count: STATE.cues.length }, '');
      else setStatus('', '');
    } else {
      notifyStatus();
    }
  }

  // ============ 模式 1：一键整片烤时间轴字幕 ============
  function isFallbackWorthyError(resp) {
    if (!resp) return false;
    if (resp.fallbackLive) return true;
    const msg = String(resp.error || '');
    return /private|unavailable|not found|forbidden|403|404|cannot access|unable to process|youtube/i.test(msg);
  }

  function resolveRoastEngine() {
    const mode = STATE.cfg.engine || 'auto';
    if (mode === 'gemini') return 'gemini';
    if (mode === 'local') return 'local';
    if (String(STATE.cfg.apiKey || '').trim()) return 'gemini';
    if (STATE.cfg.localAsrEnabled !== false) return 'local';
    return 'none';
  }

  function nudgeOffset(deltaSec) {
    const d = Number(deltaSec);
    if (!Number.isFinite(d)) return STATE.offsetSec;
    const next = Math.max(-30, Math.min(30, Math.round((STATE.offsetSec + d) * 10) / 10));
    STATE.offsetSec = next;
    STATE.lastRenderKey = '';
    renderAtCurrentTime();
    notifyStatus();
    return next;
  }

  function resetOffset() {
    STATE.offsetSec = 0;
    STATE.lastRenderKey = '';
    renderAtCurrentTime();
    notifyStatus();
    return 0;
  }

  function isLikelyMusicVideo(title, channel, pageUrl) {
    if (STATE.cfg.styleMode === 'song') return true;
    if (AcgCorpus && typeof AcgCorpus.detectStyle === 'function') {
      return AcgCorpus.detectStyle({ title: title || '', channel: channel || '', url: pageUrl || '' }) === 'song';
    }
    return /[?&](?:list=RD|start_radio=1)/i.test(String(pageUrl || ''));
  }

  async function translateLocalCues(rawCues, meta) {
    const list = Array.isArray(rawCues) ? rawCues : [];
    if (!list.length) return [];
    const m = meta || {};
    const out = [];
    const batchSize = 18;
    for (let i = 0; i < list.length; i += batchSize) {
      const chunk = list.slice(i, i + batchSize);
      const resp = await sendMsg({
        type: 'translateTexts',
        texts: chunk.map(c => c.orig),
        targetLang: 'zh-CN',
        sourceLang: 'auto',
        isMusic: !!m.isMusic,
        videoTitle: m.title || '',
        pageUrl: m.pageUrl || '',
        styleMode: STATE.cfg.styleMode || 'auto'
      });
      const trs = (resp && resp.ok && Array.isArray(resp.translations)) ? resp.translations : [];
      for (let j = 0; j < chunk.length; j++) {
        out.push({
          start: chunk[j].start,
          end: chunk[j].end,
          orig: chunk[j].orig,
          zh: String(trs[j] || '').trim() || chunk[j].orig
        });
      }
    }
    return out;
  }

  async function startLocalFullRoast(opts) {
    const o = opts || {};
    const video = findVideo();
    const vid = extractVid();
    if (!video || !vid) return { ok: false, error: 'no-video' };
    const endpoint = String(STATE.cfg.localAsrUrl || 'http://127.0.0.1:8091').trim().replace(/\/+$/, '');
    const title = currentTitle();
    const channel = currentChannel();
    const pageUrl = typeof location !== 'undefined' ? location.href : ('https://www.youtube.com/watch?v=' + vid);
    const isMusic = isLikelyMusicVideo(title, channel, pageUrl);
    const langHint = (STATE.cfg.styleMode === 'song' || STATE.cfg.styleMode === 'acg') ? 'ja'
      : (STATE.cfg.styleMode === 'en' ? 'en' : 'auto');

    stopAll(true);
    const token = STATE.runToken;
    STATE.vid = vid;
    STATE.mode = 'full';
    STATE.source = 'local-asr';
    STATE.error = '';
    if (o.force || STATE.cues.length) {
      STATE.cues = [];
      STATE.cached = false;
      STATE.lastRenderKey = '';
    }
    mountOverlay(video);
    setStatusKey('sub.status.localRunning', null, '');
    toast(_t('sub.toast.localStarted', null, '已发起免 Key 本机离线 Whisper 识别…'));

    const startResp = await sendMsg({
      type: 'asrStartJob',
      endpoint,
      url: 'https://www.youtube.com/watch?v=' + vid,
      referer: 'https://www.youtube.com/',
      language: langHint,
      isMusic
    });
    if (token !== STATE.runToken) return { ok: false, error: 'aborted' };

    if (!startResp || !startResp.ok) {
      if (startResp && (startResp.status === 404 || startResp.status === 405)) {
        toast(_t('sub.toast.localLiveFallback', null, '该本机服务仅支持实时切片，已切换免 Key 离线同传'));
        return startLiveRoast();
      }
      STATE.mode = 'idle';
      const msg = _t('sub.toast.localOfflineHint', { endpoint }, '本机 Whisper 未启动（' + endpoint + '），请运行 tools/local-whisper-server.py 或填写 Gemini Key');
      setStatusKey('sub.status.localOffline', null, 'local-asr-offline');
      toast(msg);
      return { ok: false, error: 'local-asr-offline' };
    }

    let rawCues = Array.isArray(startResp.cues) ? startResp.cues : [];
    const jobData = startResp.data || {};
    const jobId = jobData.job_id || jobData.jobId || '';

    if (!rawCues.length && jobId) {
      let finished = false;
      for (let tries = 0; tries < 160; tries++) {
        if (token !== STATE.runToken) return { ok: false, error: 'aborted' };
        await new Promise(r => setTimeout(r, 1500));
        if (token !== STATE.runToken) return { ok: false, error: 'aborted' };
        const poll = await sendMsg({ type: 'asrPollJob', endpoint, jobId });
        if (!poll || !poll.ok) {
          STATE.mode = 'idle';
          setStatusKey('sub.status.localPollFail', null, 'poll-failed');
          toast(_t('sub.toast.localPollFail', null, '本机 Whisper 任务轮询失败'));
          return { ok: false, error: 'poll-failed' };
        }
        const pd = poll.data || {};
        const st = String(pd.status || pd.state || '').toLowerCase();
        if (pd.progress_text || pd.message) {
          setStatus(String(pd.progress_text || pd.message).slice(0, 32), '');
        } else if (st === 'downloading') {
          setStatusKey('sub.status.downloading', null, '');
        } else if (st === 'separating') {
          setStatusKey('sub.status.separating', null, '');
        } else if (st === 'transcribing') {
          setStatusKey('sub.status.localRunning', null, '');
        }
        if (st === 'done' || st === 'completed' || st === 'success' || (Array.isArray(poll.cues) && poll.cues.length && !['running', 'queued', 'pending', 'processing', 'downloading', 'separating', 'transcribing'].includes(st))) {
          rawCues = Array.isArray(poll.cues) ? poll.cues : [];
          finished = true;
          break;
        }
        if (st === 'error' || st === 'failed') {
          const errStr = String(pd.error || 'failed');
          if (STATE.cfg.autoFallbackLive !== false && /download\(url\)|ffmpeg|invalid data|youtube/i.test(errStr)) {
            toast(_t('sub.toast.localUrlFallback', null, '本机服务无法直拉该网页 URL，自动切换本机离线实时同传'));
            return startLiveRoast();
          }
          STATE.mode = 'idle';
          setStatusKey('sub.status.localFail', null, errStr);
          toast(_t('sub.toast.localFail', { error: errStr.slice(0, 48) }, '本机 Whisper 识别失败：' + errStr.slice(0, 48)));
          return { ok: false, error: errStr };
        }
      }
      if (!finished) {
        STATE.mode = 'idle';
        setStatusKey('sub.status.localTimeout', null, 'timeout');
        toast(_t('sub.toast.localTimeout', null, '本机 Whisper 识别超时'));
        return { ok: false, error: 'timeout' };
      }
    }

    if (!rawCues.length) {
      STATE.mode = 'idle';
      setStatusKey('sub.status.noSpeech', null, 'empty');
      toast(_t('sub.toast.localEmpty', null, '本机 Whisper 未识别到有效台词/歌词'));
      return { ok: false, error: 'empty' };
    }

    setStatusKey('sub.status.translating', { count: rawCues.length }, '');
    const bilingual = await translateLocalCues(rawCues, { title, pageUrl, isMusic });
    if (token !== STATE.runToken) return { ok: false, error: 'aborted' };

    STATE.cues = mergeCueLists([], bilingual);
    STATE.mode = 'idle';
    STATE.source = 'local-asr';
    STATE.lastRenderKey = '';
    renderAtCurrentTime();
    persistCache(vid, 'local-asr');
    setStatusKey('sub.status.localDone', { count: STATE.cues.length }, '');
    toast(_t('sub.toast.localDone', { count: STATE.cues.length }, '免 Key 本机烤肉完成！共 ' + STATE.cues.length + ' 条'));
    return { ok: true, cueCount: STATE.cues.length, source: 'local-asr' };
  }

  async function startFullRoast(opts) {
    const o = opts || {};
    if (!isWatchPage()) {
      toast(_t('sub.toast.watchOnlyRoast', null, '请在 YouTube 视频播放页使用烤肉字幕'));
      return { ok: false, error: 'not-watch-page' };
    }
    const video = findVideo();
    if (!video) {
      toast(_t('sub.toast.noVideo', null, '还没找到播放器视频'));
      return { ok: false, error: 'no-video' };
    }
    const vid = extractVid();
    if (!vid) {
      toast(_t('sub.toast.noVid', null, '没识别到视频 ID'));
      return { ok: false, error: 'no-vid' };
    }
    const engine = resolveRoastEngine();
    if (engine === 'local') {
      return startLocalFullRoast(o);
    }
    if (engine !== 'gemini' || !STATE.cfg.apiKey) {
      toast(_t('sub.toast.needKeyOrLocal', null, '请填写 Gemini API Key，或在设置页开启免 Key 本机 Whisper'));
      setStatusKey('sub.status.noApiKey', null, 'no-api-key');
      return { ok: false, error: 'no-api-key' };
    }

    // 优先命中本地缓存（跳过 yt-cc / lrc 外部字幕，允许 AI 听译覆盖）
    if (!o.force) {
      if (STATE.vid === vid && STATE.cached && STATE.source !== 'yt-cc' && STATE.source !== 'lrc' && STATE.cues.length) {
        mountOverlay(video);
        toast(_t('sub.toast.cacheLoaded', { count: STATE.cues.length }, '已加载本地缓存（' + STATE.cues.length + ' 条）'));
        return { ok: true, cached: true, cueCount: STATE.cues.length };
      }
      const hit = await loadCachedForCurrentVideo();
      if (hit) {
        toast(_t('sub.toast.cacheLoaded', { count: STATE.cues.length }, '已加载本地缓存（' + STATE.cues.length + ' 条）'));
        return { ok: true, cached: true, cueCount: STATE.cues.length };
      }
    }

    // 直播 / 未知时长自动切到实时同传
    if (!Number.isFinite(video.duration) || video.duration <= 0) {
      toast(_t('sub.toast.liveStreamAuto', null, '检测到直播/未知时长，已切换实时同传模式'));
      return startLiveRoast();
    }

    stopAll(true);
    const token = STATE.runToken;
    STATE.vid = vid;
    STATE.mode = 'full';
    STATE.source = 'full';
    STATE.error = '';
    if (o.force || STATE.cues.length) {
      STATE.cues = [];
      STATE.cached = false;
      STATE.lastRenderKey = '';
    }
    mountOverlay(video);

    const segments = buildSegments(video.duration, STATE.cfg.segmentSec);
    const total = segments.length;
    const title = currentTitle();
    const channel = currentChannel();
    const url = 'https://www.youtube.com/watch?v=' + vid;
    let done = 0;
    let failCount = 0;
    let fallbackTriggered = false;
    let nextIdx = 0;
    const concurrency = Math.min(2, total);

    setStatusKey('sub.status.roasting', { done: 0, total }, '');
    toast(_t('sub.toast.fullStarted', { total }, '开始整片烤肉（共 ' + total + ' 段）…'));

    async function worker() {
      while (token === STATE.runToken && !fallbackTriggered) {
        const idx = nextIdx++;
        if (idx >= total) break;
        const seg = segments[idx];
        const resp = await sendMsg({
          type: 'roastVideoSegment',
          vid,
          url,
          pageUrl: typeof location !== 'undefined' ? location.href : url,
          startSec: seg.start,
          endSec: seg.end,
          title,
          channel,
          styleMode: STATE.cfg.styleMode || 'auto',
          segmentIndex: idx,
          totalSegments: total
        });
        if (token !== STATE.runToken) return;

        if (!resp || !resp.ok) {
          failCount++;
          if (idx === 0 && STATE.cues.length === 0 && STATE.cfg.autoFallbackLive && isFallbackWorthyError(resp)) {
            fallbackTriggered = true;
            toast(_t('sub.toast.urlFallbackLive', null, '公开链接无法直读，自动切到实时同传模式'));
            startLiveRoast();
            return;
          }
          console.warn(LOG, '分段失败 #' + idx, resp && resp.error);
          done++;
          setStatusKey('sub.status.roastingProgressFail', { done, total, count: STATE.cues.length, fail: failCount }, resp && resp.error);
          continue;
        }

        const rawCues = parseModelJson(resp.text);
        const normCues = normalizeSegmentCues(rawCues, seg.start, seg.end, {
          maxDuration: video.duration,
          title,
          styleMode: STATE.cfg.styleMode
        });
        if (normCues.length) {
          STATE.cues = mergeCueLists(STATE.cues, normCues);
          STATE.lastRenderKey = '';
          renderAtCurrentTime();
          persistCache(vid, 'full');
        }
        done++;
        setStatusKey('sub.status.roastingProgress', { done, total, count: STATE.cues.length }, '');
      }
    }

    const workers = [];
    for (let i = 0; i < concurrency; i++) workers.push(worker());
    await Promise.all(workers);

    if (token !== STATE.runToken || fallbackTriggered) {
      return { ok: true, mode: STATE.mode };
    }
    STATE.mode = 'idle';
    if (STATE.cues.length) {
      setStatusKey('sub.status.done', { count: STATE.cues.length }, '');
      toast(_t('sub.toast.fullDone', { count: STATE.cues.length }, '烤肉完成！共 ' + STATE.cues.length + ' 条字幕（已缓存）'));
      return { ok: true, cueCount: STATE.cues.length };
    }
    setStatusKey('sub.status.noDialogue', null, failCount ? 'request-failed' : 'empty');
    toast(failCount
      ? _t('sub.toast.fullFailed', null, '烤肉请求失败，请检查 API Key 或网络/代理')
      : _t('sub.toast.fullEmpty', null, '未识别到有效台词'));
    return { ok: false, error: failCount ? 'request-failed' : 'empty' };
  }

  // ============ 模式 2：边播边烤实时同传 ============
  function pickAudioMime() {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
      return 'audio/webm';
    }
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
    for (const m of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(m)) return m;
      } catch (_e) { /* ignore */ }
    }
    return '';
  }

  function blobToBase64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const res = String(reader.result || '');
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      };
      reader.onerror = () => reject(reader.error || new Error('read-failed'));
      reader.readAsDataURL(blob);
    });
  }

  function startLiveRoast() {
    if (!isWatchPage()) {
      toast(_t('sub.toast.watchOnlyLive', null, '请在 YouTube 视频播放页使用实时同传'));
      return { ok: false, error: 'not-watch-page' };
    }
    const video = findVideo();
    if (!video) {
      toast(_t('sub.toast.noVideo', null, '还没找到播放器视频'));
      return { ok: false, error: 'no-video' };
    }
    const vid = extractVid();
    if (!vid) {
      toast(_t('sub.toast.noVid', null, '没识别到视频 ID'));
      return { ok: false, error: 'no-vid' };
    }
    const engine = resolveRoastEngine();
    if (engine === 'none' || (engine === 'gemini' && !STATE.cfg.apiKey)) {
      toast(_t('sub.toast.needKeyOrLocal', null, '请填写 Gemini API Key，或在设置页开启免 Key 本机 Whisper'));
      setStatusKey('sub.status.noApiKey', null, 'no-api-key');
      return { ok: false, error: 'no-api-key' };
    }
    const useLocal = engine === 'local';
    const localEndpoint = String(STATE.cfg.localAsrUrl || 'http://127.0.0.1:8091').trim().replace(/\/+$/, '');
    let localNetFailCount = 0;

    stopAll(true);
    let rawStream = null;
    try {
      const cap = video.captureStream || video.mozCaptureStream;
      if (typeof cap !== 'function') {
        toast(_t('sub.toast.noCaptureStream', null, '当前浏览器不支持视频音轨捕获'));
        return { ok: false, error: 'no-capture-stream' };
      }
      rawStream = cap.call(video);
    } catch (e) {
      toast(_t('sub.toast.captureBlocked', null, '音轨捕获被阻止（可能受 DRM 保护）'));
      setStatusKey('sub.status.captureBlocked', null, e && e.message);
      return { ok: false, error: 'capture-blocked' };
    }

    const audioTracks = rawStream && typeof rawStream.getAudioTracks === 'function'
      ? rawStream.getAudioTracks() : [];
    if (!audioTracks.length) {
      toast(_t('sub.toast.noAudioTrack', null, '当前视频未检测到可用音轨（请先点击播放再试）'));
      setStatusKey('sub.status.noAudioTrack', null, 'no-audio-track');
      return { ok: false, error: 'no-audio-track' };
    }

    if (typeof MediaRecorder === 'undefined') {
      toast(_t('sub.toast.noMediaRecorder', null, '当前环境不支持 MediaRecorder'));
      return { ok: false, error: 'no-media-recorder' };
    }

    const token = STATE.runToken;
    STATE.vid = vid;
    STATE.mode = 'live';
    STATE.source = useLocal ? 'local-asr' : 'live';
    STATE.error = '';
    STATE.liveAudioStream = new MediaStream(audioTracks);
    const mime = pickAudioMime();
    const cleanMime = (mime || 'audio/webm').split(';')[0];
    const chunkMs = Math.max(4, Math.min(20, Number(STATE.cfg.liveChunkSec) || 8)) * 1000;
    const title = currentTitle();
    const channel = currentChannel();
    const pageUrl = typeof location !== 'undefined' ? location.href : '';
    const isMusic = isLikelyMusicVideo(title, channel, pageUrl);

    mountOverlay(video);
    setStatusKey(useLocal ? 'sub.status.liveLocal' : 'sub.status.liveGemini', { count: STATE.cues.length }, '');
    const chunkSec = Math.round(chunkMs / 1000);
    toast(useLocal
      ? _t('sub.toast.liveLocalStarted', { sec: chunkSec }, '已开启免 Key 本机离线同传（每 ' + chunkSec + ' 秒一片）')
      : _t('sub.toast.liveGeminiStarted', { sec: chunkSec }, '已开启实时同传（每 ' + chunkSec + ' 秒一片）'));

    async function processChunk(blob, startSec, endSec) {
      if (token !== STATE.runToken) return;
      if (!blob || blob.size < 1024) return;
      if (endSec < startSec || (endSec - startSec) > (chunkMs / 1000) + 5) return; // 用户拖动了进度条

      STATE.liveInFlight++;
      try {
        const base64 = await blobToBase64(blob);
        if (token !== STATE.runToken) return;
        if (useLocal) {
          const langHint = (STATE.cfg.styleMode === 'song' || STATE.cfg.styleMode === 'acg') ? 'ja'
            : (STATE.cfg.styleMode === 'en' ? 'en' : 'auto');
          const asrResp = await sendMsg({
            type: 'asrTranscribeAudio',
            endpoint: localEndpoint,
            audioBase64: base64,
            mimeType: cleanMime,
            language: langHint,
            isMusic,
            chunkDuration: Math.max(1, endSec - startSec)
          });
          if (token !== STATE.runToken) return;
          if (!asrResp || !asrResp.ok) {
            if (asrResp && asrResp.networkError) {
              localNetFailCount++;
              if (localNetFailCount >= 2) {
                stopAll(true);
                setStatusKey('sub.status.localOffline', null, 'local-asr-offline');
                toast(_t('sub.toast.localOfflineStopped', { endpoint: localEndpoint }, '本机 Whisper 未启动（' + localEndpoint + '），已停止同传'));
                return;
              }
            }
            const errTxt = String((asrResp && asrResp.error) || _t('sub.status.reqFailed', null, '请求失败')).slice(0, 24);
            setStatusKey('sub.status.liveLocalErr', { error: errTxt }, asrResp && asrResp.error);
            return;
          }
          localNetFailCount = 0;
          const rawLocal = Array.isArray(asrResp.cues) ? asrResp.cues : [];
          if (rawLocal.length) {
            const shifted = rawLocal.map(c => ({
              start: Math.round((startSec + c.start) * 1000) / 1000,
              end: Math.round((startSec + c.end) * 1000) / 1000,
              orig: c.orig
            }));
            const bilingual = await translateLocalCues(shifted, { title, pageUrl, isMusic });
            if (token !== STATE.runToken) return;
            STATE.cues = mergeCueLists(STATE.cues, bilingual);
            STATE.lastRenderKey = '';
            renderAtCurrentTime();
            persistCache(vid, 'local-asr');
          }
          setStatusKey('sub.status.liveLocal', { count: STATE.cues.length }, '');
          return;
        }
        const prevContext = STATE.cues.slice(-2).map(c => c.zh || c.orig).filter(Boolean).join(' / ');
        const resp = await sendMsg({
          type: 'roastAudioChunk',
          vid,
          base64,
          mimeType: cleanMime,
          pageUrl,
          chunkStartSec: startSec,
          chunkEndSec: endSec,
          title,
          channel,
          styleMode: STATE.cfg.styleMode || 'auto',
          prevContext
        });
        if (token !== STATE.runToken) return;
        if (!resp || !resp.ok) {
          const errTxt = String((resp && resp.error) || _t('sub.status.reqFailed', null, '请求失败')).slice(0, 28);
          setStatusKey('sub.status.liveGeminiErr', { error: errTxt }, resp && resp.error);
          return;
        }
        const rawCues = parseModelJson(resp.text);
        const normCues = normalizeSegmentCues(rawCues, startSec, endSec, {
          forceRelative: true,
          title,
          styleMode: STATE.cfg.styleMode
        });
        if (normCues.length) {
          STATE.cues = mergeCueLists(STATE.cues, normCues);
          STATE.lastRenderKey = '';
          renderAtCurrentTime();
          persistCache(vid, 'live');
        }
        setStatusKey('sub.status.liveGemini', { count: STATE.cues.length }, '');
      } catch (e) {
        if (token === STATE.runToken) {
          console.warn(LOG, '实时切片处理失败:', e && e.message);
        }
      } finally {
        STATE.liveInFlight = Math.max(0, STATE.liveInFlight - 1);
      }
    }

    function recordNext() {
      if (token !== STATE.runToken || STATE.mode !== 'live') return;
      if (!video.isConnected) {
        stopAll();
        return;
      }
      if (video.paused || video.ended) {
        STATE.liveTimer = setTimeout(recordNext, 400);
        return;
      }

      const chunks = [];
      const startSec = Number(video.currentTime) || 0;
      let recorder = null;
      try {
        recorder = mime
          ? new MediaRecorder(STATE.liveAudioStream, { mimeType: mime })
          : new MediaRecorder(STATE.liveAudioStream);
      } catch (e) {
        toast(_t('sub.toast.recorderErr', { error: (e && e.message) || '' }, '创建录音切片失败：' + (e && e.message)));
        stopAll();
        return;
      }
      STATE.liveRecorder = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev && ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        const endSec = Number(video.currentTime) || (startSec + chunkMs / 1000);
        const blob = chunks.length ? new Blob(chunks, { type: mime || 'audio/webm' }) : null;
        if (token === STATE.runToken && STATE.mode === 'live') {
          recordNext();
        }
        if (blob) processChunk(blob, startSec, endSec);
      };
      recorder.onerror = () => {
        if (token === STATE.runToken && STATE.mode === 'live') {
          STATE.liveTimer = setTimeout(recordNext, 1000);
        }
      };

      try {
        recorder.start();
        STATE.liveTimer = setTimeout(() => {
          if (STATE.liveRecorder === recorder && recorder.state === 'recording') {
            try { recorder.stop(); } catch (_e) { /* ignore */ }
          }
        }, chunkMs);
      } catch (_e) {
        STATE.liveTimer = setTimeout(recordNext, 800);
      }
    }

    recordNext();
    return { ok: true, mode: 'live' };
  }

  // ============ 对外控制接口 ============
  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    STATE.cfg = Object.assign({}, DEFAULT_CONFIG, STATE.cfg, cfg);
    applyOverlayStyle();
    renderAtCurrentTime();
    notifyStatus();
  }

  function cycleDisplayMode() {
    const order = ['bilingual', 'zh', 'off'];
    const idx = order.indexOf(STATE.cfg.displayMode);
    const next = order[(idx + 1) % order.length];
    STATE.cfg.displayMode = next;
    STATE.lastRenderKey = '';
    renderAtCurrentTime();
    notifyStatus();
    return next;
  }

  function cycleStyleMode() {
    const order = ['auto', 'acg', 'song', 'en', 'yue', 'nan', 'general'];
    const idx = order.indexOf(STATE.cfg.styleMode);
    const next = order[(idx + 1) % order.length];
    STATE.cfg.styleMode = next;
    notifyStatus();
    return next;
  }

  function downloadSrt(mode) {
    if (!STATE.cues.length) {
      toast(_t('sub.toast.exportEmpty', null, '当前还没有可导出的熟肉字幕'));
      return { ok: false, error: 'empty' };
    }
    const off = Number(STATE.offsetSec) || 0;
    const shifted = off === 0
      ? STATE.cues
      : STATE.cues.map(c => ({
          start: Math.max(0, Math.round((c.start + off) * 1000) / 1000),
          end: Math.max(0.1, Math.round((c.end + off) * 1000) / 1000),
          orig: c.orig,
          zh: c.zh
        }));
    const text = exportSrt(shifted, mode || STATE.cfg.displayMode);
    if (!text) {
      toast(_t('sub.toast.srtEmpty', null, '字幕内容为空'));
      return { ok: false, error: 'empty' };
    }
    const blob = new Blob(['\uFEFF' + text], { type: 'application/x-subrip;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (STATE.vid || 'youtube-subtitle') + '.srt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast(_t('sub.toast.srtExported', { name: STATE.vid || _t('sub.defaultSrtName', null, '字幕') }, '已导出 ' + (STATE.vid || '字幕') + '.srt'));
    return { ok: true, count: STATE.cues.length };
  }

  function loadExternalCues(vid, cues, meta) {
    const m = meta || {};
    const list = Array.isArray(cues) ? cues : [];
    if (!vid || !list.length) return { ok: false, error: 'empty' };
    if (STATE.mode === 'full' || STATE.mode === 'live') {
      return { ok: false, skipped: true, reason: 'roast-running' };
    }
    if (!m.force && STATE.vid === vid && (STATE.source === 'full' || STATE.source === 'live' || STATE.source === 'local-asr') && STATE.cues.length) {
      return { ok: false, skipped: true, reason: 'roast-priority' };
    }
    STATE.vid = vid;
    STATE.cues = mergeCueLists([], list);
    STATE.source = m.source || 'yt-cc';
    STATE.cached = false;
    STATE.error = '';
    STATE.lastRenderKey = '';
    mountOverlay(findVideo());
    const key = m.source === 'lrc' ? 'sub.status.extLrc' : (m.isAuto ? 'sub.status.extCcAuto' : 'sub.status.extCc');
    setStatusKey(key, { count: STATE.cues.length }, '');
    return { ok: true, cueCount: STATE.cues.length, source: STATE.source };
  }

  async function maybeAutoStartLocalAsr(vidInput) {
    if (!isWatchPage()) return { ok: false, reason: 'not-watch-page' };
    if (!STATE.cfg.enabled || STATE.cfg.localAsrEnabled === false || STATE.cfg.autoLocalAsr === false) {
      return { ok: false, reason: 'disabled' };
    }
    if (resolveRoastEngine() !== 'local') return { ok: false, reason: 'not-local-engine' };
    if (STATE.mode !== 'idle' || STATE.cues.length > 0) return { ok: false, reason: 'busy-or-has-cues' };
    const vid = vidInput || extractVid();
    if (!vid || vid !== extractVid()) return { ok: false, reason: 'vid-mismatch' };

    const endpoint = String(STATE.cfg.localAsrUrl || 'http://127.0.0.1:8091').trim().replace(/\/+$/, '');
    const probe = await sendMsg({ type: 'testLocalAsr', endpoint });
    if (!probe || !probe.ok) return { ok: false, offline: true };
    if (vid !== extractVid() || STATE.mode !== 'idle' || STATE.cues.length > 0) {
      return { ok: false, reason: 'state-changed' };
    }

    const video = findVideo();
    if (!video) return { ok: false, reason: 'no-video' };
    if (!video.paused && !video.ended) {
      return startLiveRoast();
    }

    clearPendingAutoPlay();
    const handler = () => {
      clearPendingAutoPlay();
      if (isWatchPage() && vid === extractVid() && STATE.mode === 'idle' && STATE.cues.length === 0 && resolveRoastEngine() === 'local') {
        startLiveRoast();
      }
    };
    STATE.pendingAutoPlayVideo = video;
    STATE.pendingAutoPlayHandler = handler;
    video.addEventListener('play', handler, { once: true });
    setStatusKey('sub.status.localArmed', null, '');
    return { ok: true, armed: true };
  }

  function onNavigate() {
    stopAll(true);
    STATE.cues = [];
    STATE.source = '';
    STATE.offsetSec = 0;
    STATE.cached = false;
    STATE.error = '';
    STATE.statusSpec = null;
    STATE.progressText = '';
    STATE.vid = '';
    STATE.lastRenderKey = '';
    unmountOverlay();
    if (isWatchPage()) {
      setTimeout(() => { loadCachedForCurrentVideo(); }, 900);
    }
    notifyStatus();
  }

  function getStatus() {
    return {
      onWatchPage: isWatchPage(),
      vid: STATE.vid || extractVid(),
      mode: STATE.mode,
      source: STATE.source,
      engine: resolveRoastEngine(),
      localAsrEnabled: STATE.cfg.localAsrEnabled !== false,
      offsetSec: STATE.offsetSec,
      displayMode: STATE.cfg.displayMode || 'bilingual',
      styleMode: STATE.cfg.styleMode || 'auto',
      cueCount: STATE.cues.length,
      progressText: STATE.progressText,
      hasApiKey: !!String(STATE.cfg.apiKey || '').trim(),
      cached: STATE.cached,
      error: STATE.error
    };
  }

  return {
    DEFAULT_CONFIG,
    // 纯函数
    parseTimestampToSec,
    parseModelJson,
    normalizeSegmentCues,
    mergeCueLists,
    findActiveCues,
    buildSegments,
    formatSrtTime,
    exportSrt,
    // 运行时
    applyConfig,
    refreshLocale,
    mountOverlay,
    loadCachedForCurrentVideo,
    loadExternalCues,
    maybeAutoStartLocalAsr,
    nudgeOffset,
    resetOffset,
    startFullRoast,
    startLiveRoast,
    stopLiveRoast: stopAll,
    stopAll,
    cycleDisplayMode,
    cycleStyleMode,
    downloadSrt,
    onNavigate,
    getStatus
  };
});
