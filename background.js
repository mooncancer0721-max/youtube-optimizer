// YouTube 优化助手 - 后台 Service Worker
// 过滤/ML/画质增强全部在本机运行；AI 烤肉字幕仅在填写 API Key 并手动触发时调用你指定的接口。

if (typeof importScripts === 'function' && typeof self !== 'undefined' && !self.YtAcgCorpus) {
  try { importScripts('acg-corpus.js'); } catch (_e) { /* ignore */ }
}
const AcgCorpus = (typeof self !== 'undefined' && self.YtAcgCorpus)
  ? self.YtAcgCorpus
  : (typeof require === 'function' ? (() => { try { return require('./acg-corpus.js'); } catch (_e) { return null; } })() : null);

const DEFAULT_ENHANCER_PARAMS = {
  sharpness: 0.6, contrast: 0.04, saturation: 0.05, brightness: 0.02,
  hdrStrength: 0, denoise: 0.2, repair: 0.35, detail: 0.12, dither: 1,
  deblock: 0.45, temporal: 0.22, dvMode: 0, dvStrength: 0.85,
  renderScale: 1.0, vibrance: 0.08, toneCurve: 0.03,
  dynLevels: 1, autoPerf: 1,
  dlMode: 0, dlStrength: 0.6, dlCap: 1440
};

const DEFAULT_SUBTITLE_SETTINGS = {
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
  fontSize: 20
};

const DEFAULT_TRANSLATE_SETTINGS = {
  enabled: true,
  translateTitles: true,
  translateComments: true,
  translateDesc: true,
  translateCaptions: true,
  autoLyrics: true,
  targetLang: 'zh-CN',
  bilingual: true
};

const SUBTITLE_CACHE_KEY = 'subtitleCache';
const SUBTITLE_CACHE_MAX = 40;

const GOOGLE_TR_BATCH = 18;
const GOOGLE_TR_MAX_ENCODED = 1600;
const TRANSLATE_CACHE_MAX = 1500;
let googleGtxCooldownUntil = 0;
const translateCache = new Map();

const SUBTITLE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    cues: {
      type: 'array',
      description: 'Ordered timestamped bilingual subtitle cues.',
      items: {
        type: 'object',
        properties: {
          startSec: { type: 'number', description: 'Start time in seconds.' },
          endSec: { type: 'number', description: 'End time in seconds.' },
          orig: { type: 'string', description: 'Original spoken line or sung lyric.' },
          zh: { type: 'string', description: 'Natural colloquial Simplified Chinese subtitle.' }
        },
        required: ['startSec', 'endSec', 'orig', 'zh']
      }
    }
  },
  required: ['cues']
};

const DEFAULT_SETTINGS = {
  enabled: true,
  // 屏蔽
  titleBlockKeywords: [],
  blockChannels: [],
  disTags: [],
  hideShorts: false,
  hideBlack: true,
  hideTitleBlock: true,
  hidePolitics: true,
  hideDis: true,
  // 喜欢（权重 1-10：≥4 认，≥7 能盖过标题关键词）
  favTags: [],
  favWeights: {},
  // 不感兴趣学习
  dislikeSuppress: true,
  dislikeTopics: {},
  dislikeChannels: {},
  dislikeTags: {},
  dislikedTitles: [],
  suggestedKeywords: [],
  recentActions: [],
  deletedDislikeWords: {},
  // 标签与错字忽略
  learnedTags: {},
  titleTypoIgnored: [],
  // 兴趣聚类（本地机器学习）
  watchLog: [],
  interestModel: null,
  interestLearning: true,
  markInterest: true,
  interestMinScore: 0.45,
  interestEdits: {},
  interestHidden: [],
  interestExtra: [],
  interestCustomClusters: [],
  // 本地洞察
  insight: {
    commentGuard: true,
    spamFoldAt: 0.55,
    explore: 0.2,
    summary: true,
    frameType: true
  },
  exploreStats: {},
  spamAppeals: [],
  // WebGL 8K HDR 画质增强（默认关闭，开启后零 API 占用）
  enhancer: {
    enabled: false,
    preset: 'off',
    autoBrightness: true,
    paramsVersion: 7,
    params: Object.assign({}, DEFAULT_ENHANCER_PARAMS)
  },
  // AI 生肉烤熟肉双语字幕（可选，仅在填写 Gemini API Key 并手动触发时联网）
  subtitle: Object.assign({}, DEFAULT_SUBTITLE_SETTINGS),
  // 免 Key 谷歌自动翻译（标题 / 简介 / 评论 / YouTube 自带字幕 + 多语种语料矫正）
  translate: Object.assign({}, DEFAULT_TRANSLATE_SETTINGS),
  // 视图
  hideRelated: true,
  markFav: true,
  lastLearn: null,
  lastUpdated: 0
};

// 这几份是"整份词表"，必须整体替换：合并写库会把删掉的词条补回来
const REPLACE_OBJECT_FIELDS = new Set([
  'dislikeTopics', 'dislikeChannels', 'dislikeTags', 'deletedDislikeWords',
  'favWeights', 'suggestedKeywords', 'learnedTags', 'interestEdits', 'exploreStats'
]);

const ARRAY_FIELDS = [
  'titleBlockKeywords', 'blockChannels', 'disTags', 'favTags', 'dislikedTitles',
  'suggestedKeywords', 'recentActions', 'titleTypoIgnored', 'watchLog',
  'interestHidden', 'interestExtra', 'interestCustomClusters', 'spamAppeals'
];

const OBJECT_FIELDS = [
  'dislikeTopics', 'dislikeChannels', 'dislikeTags', 'favWeights',
  'deletedDislikeWords', 'learnedTags', 'interestEdits', 'exploreStats'
];

function isPlainObject(v) {
  return !!(v && typeof v === 'object' && !Array.isArray(v));
}

function mergeSettings(base, patch) {
  if (!isPlainObject(patch)) return base;
  const out = Object.assign({}, base);
  for (const [k, v] of Object.entries(patch)) {
    const old = out[k];
    if (REPLACE_OBJECT_FIELDS.has(k)) {
      out[k] = isPlainObject(v) ? Object.assign({}, v) : v;
    } else if (k === 'enhancer' && isPlainObject(v)) {
      const oldEnh = isPlainObject(old) ? old : DEFAULT_SETTINGS.enhancer;
      const nextParams = isPlainObject(v.params)
        ? Object.assign({}, DEFAULT_ENHANCER_PARAMS, isPlainObject(oldEnh.params) ? oldEnh.params : {}, v.params)
        : Object.assign({}, DEFAULT_ENHANCER_PARAMS, isPlainObject(oldEnh.params) ? oldEnh.params : {});
      out.enhancer = Object.assign({}, DEFAULT_SETTINGS.enhancer, oldEnh, v, { params: nextParams });
    } else if (k === 'subtitle' && isPlainObject(v)) {
      const oldSub = isPlainObject(old) ? old : DEFAULT_SUBTITLE_SETTINGS;
      out.subtitle = Object.assign({}, DEFAULT_SUBTITLE_SETTINGS, oldSub, v);
    } else if (k === 'translate' && isPlainObject(v)) {
      const oldTr = isPlainObject(old) ? old : DEFAULT_TRANSLATE_SETTINGS;
      out.translate = Object.assign({}, DEFAULT_TRANSLATE_SETTINGS, oldTr, v);
    } else {
      out[k] = (isPlainObject(v) && isPlainObject(old)) ? Object.assign({}, old, v) : v;
    }
  }
  return out;
}

function normalizeSettings(raw) {
  const s = isPlainObject(raw) ? Object.assign({}, raw) : Object.assign({}, DEFAULT_SETTINGS);
  if (typeof s.enabled !== 'boolean') s.enabled = true;
  if (typeof s.hideShorts !== 'boolean') s.hideShorts = false;
  if (typeof s.hideBlack !== 'boolean') s.hideBlack = true;
  if (typeof s.hideTitleBlock !== 'boolean') s.hideTitleBlock = true;
  if (typeof s.hidePolitics !== 'boolean') s.hidePolitics = true;
  if (typeof s.hideDis !== 'boolean') s.hideDis = true;
  if (typeof s.dislikeSuppress !== 'boolean') s.dislikeSuppress = true;
  if (typeof s.hideRelated !== 'boolean') s.hideRelated = true;
  if (typeof s.markFav !== 'boolean') s.markFav = true;
  if (typeof s.interestLearning !== 'boolean') s.interestLearning = true;
  if (typeof s.markInterest !== 'boolean') s.markInterest = true;
  if (!Number.isFinite(Number(s.interestMinScore))) s.interestMinScore = 0.45;

  ARRAY_FIELDS.forEach(k => {
    if (!Array.isArray(s[k])) s[k] = [];
  });
  OBJECT_FIELDS.forEach(k => {
    if (!isPlainObject(s[k])) s[k] = {};
  });

  s.insight = Object.assign({}, DEFAULT_SETTINGS.insight, isPlainObject(s.insight) ? s.insight : {});
  const rawEnh = isPlainObject(s.enhancer) ? s.enhancer : {};
  const params = (rawEnh.paramsVersion === 7 && isPlainObject(rawEnh.params))
    ? Object.assign({}, DEFAULT_ENHANCER_PARAMS, rawEnh.params)
    : Object.assign({}, DEFAULT_ENHANCER_PARAMS);
  s.enhancer = Object.assign({}, DEFAULT_SETTINGS.enhancer, rawEnh, { paramsVersion: 7, params });
  s.subtitle = Object.assign({}, DEFAULT_SUBTITLE_SETTINGS, isPlainObject(s.subtitle) ? s.subtitle : {});
  s.translate = Object.assign({}, DEFAULT_TRANSLATE_SETTINGS, isPlainObject(s.translate) ? s.translate : {});
  return s;
}

// ============ Gemini API 生肉烤熟肉客户端 ============
function normalizeBaseUrl(url) {
  const s = String(url == null ? '' : url).trim().replace(/\/+$/, '');
  return s || 'https://generativelanguage.googleapis.com';
}

function buildSubtitlePrompt(opts) {
  const o = opts || {};
  const title = o.title ? String(o.title).trim().slice(0, 120) : '';
  const start = Number.isFinite(Number(o.startSec)) ? Math.floor(Number(o.startSec)) : 0;
  const end = Number.isFinite(Number(o.endSec)) ? Math.ceil(Number(o.endSec)) : 0;
  const domain = (AcgCorpus && typeof AcgCorpus.buildDomainPromptBlock === 'function')
    ? AcgCorpus.buildDomainPromptBlock({
        styleMode: o.styleMode || 'auto',
        title,
        channel: o.channel || '',
        prevContext: o.prevContext || '',
        customGlossary: o.customGlossary || '',
        url: o.pageUrl || o.url || '',
        isMusic: o.isMusic
      })
    : null;
  const effectiveDomain = (domain && (domain.domain || domain.effectiveMode)) || o.styleMode || 'general';
  const isSong = effectiveDomain === 'song' || !!o.isMusic;

  const lines = [];
  if (isSong) {
    lines.push('你是专业的歌曲歌词听译字幕员（生肉烤熟肉）。请仔细听取音频中的【人声演唱歌词】与念白，逐句生成带准确时间轴的简体中文歌词意译字幕。');
  } else {
    lines.push('你是专业的视频字幕听译员（生肉烤熟肉）。请仔细听取音频中的口语对话与人声演唱内容，生成准确、自然、接地气的简体中文字幕。');
  }
  if (o.isLiveChunk) {
    lines.push('当前是连续播放视频的一个独立短音频切片，请将 startSec 和 endSec 输出为相对于本切片开头（0 秒起）的秒数。');
    if (o.prevContext) {
      lines.push('前一句中文上文（仅供衔接语境，勿重复输出）：' + String(o.prevContext).slice(0, 160));
    }
  } else if (end > start) {
    lines.push('当前片段范围是视频第 ' + start + ' 秒至第 ' + end + ' 秒，请尽量输出相对该片段开头（0 秒起）的 startSec 与 endSec（秒）。');
  }
  if (title) lines.push('视频标题（供术语参考）：' + title);
  if (o.channel) lines.push('频道/作者：' + String(o.channel).trim().slice(0, 80));
  if (domain && domain.block) lines.push(domain.block);
  if (isSong) {
    lines.push('要求：1) orig 填原语言演唱歌词（严禁把人声唱歌当背景音乐跳过！），zh 填自然有韵律的简体中文意译；2) 每句歌词单独一条字幕（1-2 行）；3) 仅跳过纯乐器前奏/间奏/尾奏与静音，只要有人声演唱或念白就必须输出；4) 仅在整段完全没有任何人声（既无歌声也无说话声）时才返回 {"cues":[]}。');
  } else {
    lines.push('要求：1) orig 填原语言台词或歌词，zh 填流畅自然的简体中文意译；2) 每条字幕简短（1-2 行）；3) 跳过纯静音/纯器乐背景音，若有人声对话或唱歌请正常听译；4) 仅在完全没有任何人声时返回 {"cues":[]}。');
  }
  return lines.join('\n');
}

// ============ LRCLIB 免费同步歌词库 & 本机离线 Whisper 辅助函数 ============
function isLocalAsrEndpoint(url) {
  return typeof url === 'string' && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url.trim());
}

function cleanSongTitleForLyrics(rawTitle, channel) {
  const original = String(rawTitle == null ? '' : rawTitle).trim();
  const ch = String(channel == null ? '' : channel).replace(/\s*-\s*Topic$/i, '').trim();
  if (!original) return { primaryQuery: '', fallbackQuery: '', artist: ch, coreTitle: '' };

  let s = original.normalize('NFKC');
  // 去掉开头/末尾的方括号/书名号修饰（如 【歌ってみた】 / [Official MV]）
  s = s.replace(/【[^】]{0,40}】/g, ' ')
    .replace(/\[[^\]]{0,40}(?:official|music|video|audio|lyric|mv|pv|cover|live|ver|hd|4k|8k|remaster|full|tv\s*size|sub|中字|翻唱|弹唱|原唱|歌词|歌ってみた|弾いてみた)[^\]]*\]/gi, ' ');
  // 去掉斜杠/竖线后半段如果是频道名、cover/feat 或乐队翻唱标注
  const splitParts = s.split(/\s*(?:\/|\|｜)\s*/).filter(Boolean);
  let artist = ch;
  if (splitParts.length >= 2) {
    const first = splitParts[0].trim();
    const rest = splitParts.slice(1).join(' ').trim();
    if (/cover|翻唱|歌ってみた|弹唱|feat|ft\.|一家dumb/i.test(rest) || rest.length <= 28) {
      s = first;
      if (!artist) artist = rest;
    } else {
      s = first + ' ' + splitParts[1].trim();
    }
  }
  // 去掉常见后缀噪音
  s = s.replace(/\b(?:official\s*(?:music\s*)?video|music\s*video|official\s*audio|lyric\s*video|lyrics?|mv|pv|amv|cover|acoustic|remix|full\s*ver\.?|tv\s*size|short\s*ver\.?|4k|8k|hdr|hd|the\s*first\s*take|provided\s+to\s+youtube)\b/gi, ' ')
    .replace(/(?:歌ってみた|弾いてみた|叩いてみた|翻唱|原唱|完整版|中日双语|中字歌词|官方mv|官方|歌詞|歌词)/gi, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  // 保留括号中的英文/日文副标题（如 サムライハート (Some Like It Hot!!)）
  const primaryQuery = s.replace(/[()（）「」『』《》"'"'“”]/g, ' ').replace(/[!?！？]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  const fallbackQuery = s.replace(/\([^)]*\)|（[^）]*）/g, ' ').replace(/[「」『』《》!?！？]/g, ' ').replace(/\s{2,}/g, ' ').trim();

  return {
    primaryQuery: primaryQuery || fallbackQuery || original.slice(0, 60),
    fallbackQuery: fallbackQuery && fallbackQuery !== primaryQuery ? fallbackQuery : '',
    artist,
    coreTitle: primaryQuery
  };
}

function normalizeMatchTokens(s) {
  return String(s == null ? '' : s)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, ' ')
    .trim()
    .split(/\s+/)
    .filter(t => t.length >= 2);
}

function scoreLrcCandidate(cand, meta) {
  if (!cand || typeof cand !== 'object' || !cand.syncedLyrics || !String(cand.syncedLyrics).trim()) {
    return -999;
  }
  const m = meta || {};
  const rawTrack = String(cand.trackName || cand.name || '').normalize('NFKC').toLowerCase();
  const rawArtist = String(cand.artistName || '').normalize('NFKC').toLowerCase();
  const queryTitle = String(m.coreTitle || m.primaryQuery || m.title || '').normalize('NFKC').toLowerCase();
  const queryArtist = String(m.artist || m.channel || '').normalize('NFKC').toLowerCase();
  const queryCompact = queryTitle.replace(/[\s\p{P}\p{S}]+/gu, '');
  const trackCompact = rawTrack.replace(/[\s\p{P}\p{S}]+/gu, '');

  let score = 0;
  // 标题完全匹配/包含
  if (queryCompact && trackCompact) {
    if (trackCompact === queryCompact) score += 60;
    else if (trackCompact.includes(queryCompact) || queryCompact.includes(trackCompact)) score += 35;
  }
  // 词元重合率（能很好区分 サムライハート vs サムライハート (Some Like It Hot!!)）
  const qTokens = normalizeMatchTokens(queryTitle);
  const tTokens = new Set(normalizeMatchTokens(rawTrack));
  if (qTokens.length) {
    let hit = 0;
    for (const tok of qTokens) {
      if (tTokens.has(tok) || rawTrack.includes(tok)) hit++;
    }
    score += Math.round((hit / qTokens.length) * 45);
    // 若标题有副标题词元但候选缺失，适度扣分防止命中同名老歌
    if (hit < qTokens.length && qTokens.length >= 3) {
      score -= (qTokens.length - hit) * 6;
    }
  }
  // 艺术家命中
  if (queryArtist && rawArtist && (rawArtist.includes(queryArtist) || queryArtist.includes(rawArtist))) {
    score += 20;
  }
  // 时长接近度
  const targetDur = Number(m.duration);
  const candDur = Number(cand.duration);
  if (Number.isFinite(targetDur) && targetDur > 10 && Number.isFinite(candDur) && candDur > 10) {
    const diff = Math.abs(candDur - targetDur);
    if (diff <= 5) score += 30;
    else if (diff <= 15) score += 18;
    else if (diff <= 30) score += 6;
    else if (diff > 50) score -= 25;
  }
  // 同步歌词行数健康度
  const lineCount = String(cand.syncedLyrics).split(/\r?\n/).filter(l => /\[\d+:\d+/.test(l)).length;
  if (lineCount >= 8) score += 8;
  else if (lineCount < 3) score -= 20;

  return score;
}

function pickBestLrcCandidate(list, meta) {
  if (!Array.isArray(list) || !list.length) return null;
  let best = null;
  let bestScore = -999;
  for (const cand of list) {
    const sc = scoreLrcCandidate(cand, meta);
    if (sc > bestScore) {
      bestScore = sc;
      best = cand;
    }
  }
  return best && bestScore >= 20 ? best : null;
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
      let frac = 0;
      if (m[3] != null) {
        frac = Number(m[3]) / Math.pow(10, m[3].length);
      }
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
    out.push({
      start: cur.start,
      end: Math.round(end * 1000) / 1000,
      orig: cur.orig
    });
  }
  return out;
}

function extractLocalAsrCues(data, fallbackDuration) {
  if (!data || typeof data !== 'object') return [];
  const list = Array.isArray(data.cues)
    ? data.cues
    : (Array.isArray(data.segments) ? data.segments : null);
  const out = [];
  if (list) {
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const start = Number(item.startSec != null ? item.startSec : item.start);
      const end = Number(item.endSec != null ? item.endSec : item.end);
      const orig = String(item.orig != null ? item.orig : (item.text != null ? item.text : '')).trim();
      if (!Number.isFinite(start) || !orig) continue;
      const safeStart = Math.max(0, Math.round(start * 1000) / 1000);
      const safeEnd = Number.isFinite(end) && end > safeStart
        ? Math.round(end * 1000) / 1000
        : Math.round((safeStart + 3.5) * 1000) / 1000;
      out.push({ start: safeStart, end: safeEnd, orig });
    }
    return out;
  }
  if (typeof data.text === 'string' && data.text.trim()) {
    const dur = Number.isFinite(Number(fallbackDuration)) && Number(fallbackDuration) > 0
      ? Number(fallbackDuration) : 6;
    return [{ start: 0, end: Math.round(dur * 1000) / 1000, orig: data.text.trim() }];
  }
  return [];
}

async function fetchLrclibLyrics(opts) {
  const o = opts || {};
  const info = cleanSongTitleForLyrics(o.title, o.channel);
  const queries = [info.primaryQuery, info.fallbackQuery].filter(Boolean);
  if (!queries.length) return { ok: false, reason: 'empty-query' };

  const allCandidates = [];
  const seenIds = new Set();
  for (const q of queries) {
    try {
      const url = 'https://lrclib.net/api/search?q=' + encodeURIComponent(q);
      const resp = await fetchWithTimeout(url, {
        headers: { 'User-Agent': 'YouTubeOptimizer/2.4.0' }
      }, 10000);
      if (!resp || !resp.ok) continue;
      const list = await resp.json();
      if (Array.isArray(list)) {
        for (const item of list) {
          const id = item && item.id;
          if (id != null && seenIds.has(id)) continue;
          if (id != null) seenIds.add(id);
          allCandidates.push(item);
        }
      }
      // 如果主查询已经高分命中同步歌词，就不必再发第二次请求
      const interim = pickBestLrcCandidate(allCandidates, {
        coreTitle: info.coreTitle,
        primaryQuery: info.primaryQuery,
        artist: info.artist,
        duration: o.duration
      });
      if (interim && scoreLrcCandidate(interim, {
        coreTitle: info.coreTitle,
        primaryQuery: info.primaryQuery,
        artist: info.artist,
        duration: o.duration
      }) >= 55) {
        return {
          ok: true,
          match: {
            id: interim.id,
            trackName: interim.trackName || interim.name || '',
            artistName: interim.artistName || '',
            duration: interim.duration || 0,
            syncedLyrics: interim.syncedLyrics
          }
        };
      }
    } catch (_e) { /* 继续尝试备选查询 */ }
  }

  const best = pickBestLrcCandidate(allCandidates, {
    coreTitle: info.coreTitle,
    primaryQuery: info.primaryQuery,
    artist: info.artist,
    duration: o.duration
  });
  if (!best) return { ok: false, reason: 'not-found' };
  return {
    ok: true,
    match: {
      id: best.id,
      trackName: best.trackName || best.name || '',
      artistName: best.artistName || '',
      duration: best.duration || 0,
      syncedLyrics: best.syncedLyrics
    }
  };
}

// ============ 免 API Key Google Translate 双通道引擎（借鉴 B站优化助手 v3.9.4） ============
function resolveEffectiveSourceLang(texts, requested) {
  const req = String(requested || 'auto').trim().toLowerCase();
  if (req && req !== 'auto') return req;
  const list = Array.isArray(texts) ? texts : [texts];
  const joined = list.map(s => String(s == null ? '' : s)).join(' ');
  if (/[\u3040-\u309f\u30a0-\u30ff]/.test(joined)) return 'ja';
  if (AcgCorpus) {
    if (typeof AcgCorpus.isCantoneseText === 'function' && list.some(t => AcgCorpus.isCantoneseText(t))) return 'yue';
    if (typeof AcgCorpus.isHokkienText === 'function' && list.some(t => AcgCorpus.isHokkienText(t))) return 'nan';
  }
  return 'auto';
}

function parseClients5Response(json, expectedLines) {
  if (!Array.isArray(json)) return '';
  const parts = json.map(item => {
    if (typeof item === 'string') return item;
    if (Array.isArray(item)) return String(item[0] == null ? '' : item[0]);
    return '';
  });
  if ((expectedLines || 1) > 1 && parts.length === expectedLines) {
    return parts.join('\n');
  }
  return parts.join('');
}

function chunkForGoogleBatch(texts) {
  const chunks = [];
  let cur = [];
  let curEncodedLen = 0;
  for (const raw of (Array.isArray(texts) ? texts : [])) {
    const s = String(raw == null ? '' : raw).replace(/\r?\n/g, ' ').trim();
    const encLen = encodeURIComponent(s + '\n').length;
    if (cur.length > 0 && (cur.length >= GOOGLE_TR_BATCH || curEncodedLen + encLen > GOOGLE_TR_MAX_ENCODED)) {
      chunks.push(cur);
      cur = [];
      curEncodedLen = 0;
    }
    cur.push(s);
    curEncodedLen += encLen;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const limitMs = Math.max(3000, Math.min(30000, Number(timeoutMs) || 10000));
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), limitMs) : null;
  try {
    return await fetch(url, Object.assign({}, options || {}, {
      signal: controller ? controller.signal : undefined
    }));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchGoogleTranslateRaw(joinedText, tgt, sl, expectedLines) {
  // Google 不支持 sl=nan（会返回 HTTP 400），自动降级为 auto 交给语料库后处理与本地兜底
  const googleSl = String(sl || 'auto').toLowerCase().indexOf('nan') === 0 ? 'auto' : (sl || 'auto');
  const encoded = encodeURIComponent(joinedText);
  const now = Date.now();
  if (now >= googleGtxCooldownUntil) {
    try {
      const gtxUrl = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl='
        + encodeURIComponent(googleSl) + '&tl='
        + encodeURIComponent(tgt) + '&dt=t&q=' + encoded;
      const resp = await fetchWithTimeout(gtxUrl, undefined, 10000);
      if (resp.ok) {
        const json = await resp.json();
        const full = (json && Array.isArray(json[0]) ? json[0] : [])
          .map(seg => (seg && seg[0]) || '')
          .join('');
        if (full && full.trim()) return full;
      } else if (resp.status === 429 || resp.status === 403) {
        googleGtxCooldownUntil = Date.now() + 60000;
      }
    } catch (_e) { /* 主通道异常自动切换备通道 */ }
  }
  try {
    const c5Url = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl='
      + encodeURIComponent(googleSl) + '&tl='
      + encodeURIComponent(tgt) + '&q=' + encoded;
    const resp2 = await fetchWithTimeout(c5Url, undefined, 10000);
    if (!resp2.ok) return '';
    const json2 = await resp2.json();
    return parseClients5Response(json2, expectedLines || 1);
  } catch (e) {
    console.warn('[YT优化] Google 备通道翻译失败:', e && e.message);
    return '';
  }
}

function applyCorpusPostProcess(orig, tr, opts) {
  const o = opts || {};
  const original = String(orig == null ? '' : orig);
  const translated = String(tr == null ? '' : tr);
  if (!original.trim()) return translated;
  if (!AcgCorpus || typeof AcgCorpus.postProcessTranslation !== 'function') return translated;
  const tgt = o.targetLang || o.target || 'zh-CN';
  const sl = o.sourceLang || 'auto';
  const isYue = typeof AcgCorpus.isCantoneseText === 'function' && AcgCorpus.isCantoneseText(original);
  const styleMode = o.styleMode && o.styleMode !== 'auto' ? o.styleMode : '';
  const domain = styleMode || (isYue ? 'yue' : (typeof AcgCorpus.detectStyle === 'function'
    ? AcgCorpus.detectStyle({ title: o.videoTitle || '', prevContext: original, url: o.pageUrl || '', isMusic: o.isMusic })
    : 'general'));
  return AcgCorpus.postProcessTranslation(original, translated, {
    target: tgt,
    sourceLang: sl,
    isMusic: !!(o.isMusic || domain === 'song'),
    videoTitle: o.videoTitle || '',
    domain
  });
}

function setTranslateCache(key, val) {
  if (translateCache.has(key)) translateCache.delete(key);
  translateCache.set(key, val);
  while (translateCache.size > TRANSLATE_CACHE_MAX) {
    const oldest = translateCache.keys().next().value;
    if (oldest === undefined) break;
    translateCache.delete(oldest);
  }
}

async function translateTextsViaGoogle(texts, opts) {
  const o = opts || {};
  const list = Array.isArray(texts) ? texts : [];
  if (!list.length) return [];
  const tgt = String(o.targetLang || 'zh-CN').trim() || 'zh-CN';
  const slReq = String(o.sourceLang || 'auto').trim() || 'auto';
  const sanitized = list.map(s => String(s == null ? '' : s).replace(/\r?\n/g, ' ').trim());
  const out = new Array(sanitized.length).fill('');
  const pending = [];

  for (let i = 0; i < sanitized.length; i++) {
    const src = sanitized[i];
    if (!src) { out[i] = ''; continue; }
    const effSl = resolveEffectiveSourceLang([src], slReq);
    const key = tgt + '|' + effSl + '|' + (o.styleMode || 'auto') + '|' + src;
    if (translateCache.has(key)) {
      const hit = translateCache.get(key);
      translateCache.delete(key);
      translateCache.set(key, hit);
      out[i] = hit;
    } else {
      pending.push({ idx: i, src, key, effSl });
    }
  }

  if (!pending.length) return out;

  // 按 chunkForGoogleBatch 切块
  const srcList = pending.map(p => p.src);
  const chunks = chunkForGoogleBatch(srcList);
  let cursor = 0;

  for (const chunk of chunks) {
    const sliceMeta = pending.slice(cursor, cursor + chunk.length);
    cursor += chunk.length;
    const chunkSl = resolveEffectiveSourceLang(chunk, slReq);
    const joined = chunk.join('\n');
    let lines = null;

    if (encodeURIComponent(joined).length <= GOOGLE_TR_MAX_ENCODED + 200) {
      const raw = await fetchGoogleTranslateRaw(joined, tgt, chunkSl, chunk.length);
      if (raw && raw.trim()) {
        const splitLines = raw.replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '').split('\n').map(l => l.trim());
        if (splitLines.length === chunk.length) {
          lines = splitLines;
        }
      }
    }

    if (!lines) {
      // 行数不匹配或超长时逐条回退，严禁错位
      lines = [];
      for (let j = 0; j < chunk.length; j++) {
        const oneRaw = await fetchGoogleTranslateRaw(chunk[j], tgt, sliceMeta[j].effSl, 1);
        lines.push(oneRaw ? oneRaw.trim() : '');
      }
    }

    for (let k = 0; k < sliceMeta.length; k++) {
      const item = sliceMeta[k];
      const rawTr = lines[k] || '';
      const finalTr = applyCorpusPostProcess(item.src, rawTr || item.src, {
        targetLang: tgt,
        sourceLang: item.effSl,
        isMusic: o.isMusic,
        videoTitle: o.videoTitle || '',
        pageUrl: o.pageUrl || '',
        styleMode: o.styleMode || 'auto'
      });
      if (rawTr) setTranslateCache(item.key, finalTr);
      out[item.idx] = finalTr || rawTr;
    }
  }

  return out;
}

function buildGeminiInteractionsBody(opts) {
  const o = opts || {};
  const input = [{ type: 'text', text: String(o.prompt || '') }];
  if (o.audioBase64) {
    input.push({
      type: 'audio',
      data: String(o.audioBase64),
      mime_type: String(o.audioMimeType || 'audio/webm')
    });
  } else if (o.videoUrl) {
    const processing = { type: 'static' };
    if (Number.isFinite(Number(o.startSec))) processing.start_offset = Math.max(0, Math.floor(Number(o.startSec))) + 's';
    if (Number.isFinite(Number(o.endSec)) && Number(o.endSec) > Number(o.startSec || 0)) {
      processing.end_offset = Math.ceil(Number(o.endSec)) + 's';
    }
    if (o.audioOnly !== false) processing.content_layers = ['audio'];
    input.push({
      type: 'video',
      uri: String(o.videoUrl),
      processing
    });
  }
  return {
    model: String(o.model || DEFAULT_SUBTITLE_SETTINGS.model),
    input,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: SUBTITLE_RESPONSE_SCHEMA
    }
  };
}

function buildGeminiGenerateContentBody(opts) {
  const o = opts || {};
  const parts = [];
  if (o.audioBase64) {
    parts.push({
      inline_data: {
        mime_type: String(o.audioMimeType || 'audio/webm'),
        data: String(o.audioBase64)
      }
    });
  } else if (o.videoUrl) {
    const part = {
      file_data: {
        file_uri: String(o.videoUrl),
        mime_type: 'video/mp4'
      }
    };
    const meta = {};
    if (Number.isFinite(Number(o.startSec))) meta.start_offset = Math.max(0, Math.floor(Number(o.startSec))) + 's';
    if (Number.isFinite(Number(o.endSec)) && Number(o.endSec) > Number(o.startSec || 0)) {
      meta.end_offset = Math.ceil(Number(o.endSec)) + 's';
    }
    if (Object.keys(meta).length) part.video_metadata = meta;
    parts.push(part);
  }
  parts.push({ text: String(o.prompt || '') });
  return {
    contents: [{ parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: SUBTITLE_RESPONSE_SCHEMA
    }
  };
}

function extractGeminiText(data) {
  if (!data || typeof data !== 'object') return '';
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;

  // Interactions API: steps[]
  if (Array.isArray(data.steps)) {
    for (let i = data.steps.length - 1; i >= 0; i--) {
      const step = data.steps[i];
      if (!step || (step.type && step.type !== 'model_output')) continue;
      if (Array.isArray(step.content)) {
        const txt = step.content
          .filter(b => b && b.type === 'text' && typeof b.text === 'string')
          .map(b => b.text)
          .join('');
        if (txt) return txt;
      }
    }
  }

  // Interactions API alt: outputs[]
  if (Array.isArray(data.outputs)) {
    const txt = data.outputs
      .filter(b => b && typeof b.text === 'string')
      .map(b => b.text)
      .join('');
    if (txt) return txt;
  }

  // Classic generateContent API: candidates[0].content.parts[]
  if (Array.isArray(data.candidates) && data.candidates[0] && data.candidates[0].content && Array.isArray(data.candidates[0].content.parts)) {
    const txt = data.candidates[0].content.parts
      .filter(p => p && typeof p.text === 'string')
      .map(p => p.text)
      .join('');
    if (txt) return txt;
  }

  return '';
}

async function postJson(url, apiKey, body, timeoutMs) {
  const limitMs = Math.max(5000, Math.min(180000, Number(timeoutMs) || 60000));
  const doOnce = async () => {
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), limitMs) : null;
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(body),
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      let rawText = '';
      try {
        rawText = await resp.text();
        data = rawText ? JSON.parse(rawText) : null;
      } catch (_e) { /* non-json error */ }
      return { ok: resp.ok, status: resp.status, data, rawText };
    } catch (e) {
      if (e && e.name === 'AbortError') {
        return { ok: false, status: 408, data: null, rawText: '请求超时（' + Math.round(limitMs / 1000) + 's）' };
      }
      return { ok: false, status: 0, data: null, rawText: String((e && e.message) || '网络错误') };
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  let res = await doOnce();
  if (!res.ok && (res.status === 429 || res.status === 503)) {
    await new Promise(r => setTimeout(r, 1200));
    res = await doOnce();
  }
  return res;
}

function errorMessageFromResp(res) {
  if (res && res.data && res.data.error && res.data.error.message) {
    return String(res.data.error.message);
  }
  if (res && res.rawText) return String(res.rawText).slice(0, 200);
  return 'HTTP ' + (res ? res.status : '?');
}

async function callGemini(opts) {
  const s = await getSettings();
  const sub = s.subtitle || DEFAULT_SUBTITLE_SETTINGS;
  const o = opts || {};
  const apiKey = String(o.apiKey != null ? o.apiKey : sub.apiKey || '').trim();
  if (!apiKey) return { ok: false, error: '未配置 Gemini API Key', status: 0 };
  const baseUrl = normalizeBaseUrl(o.baseUrl != null ? o.baseUrl : sub.baseUrl);
  const model = String(o.model != null ? o.model : sub.model || DEFAULT_SUBTITLE_SETTINGS.model).trim();
  const apiMode = String(o.apiMode != null ? o.apiMode : sub.apiMode || 'auto').trim();
  const audioOnly = o.audioOnly !== undefined ? !!o.audioOnly : (sub.audioOnly !== false);

  const timeoutMs = Number(o.timeoutMs) || (o.rawTextPrompt ? 15000 : (o.audioBase64 ? 25000 : 60000));
  const tryInteractions = async () => {
    const url = baseUrl + '/v1beta/interactions';
    const body = o.rawTextPrompt
      ? { model, input: [{ type: 'text', text: o.rawTextPrompt }] }
      : buildGeminiInteractionsBody({
          model,
          videoUrl: o.videoUrl,
          startSec: o.startSec,
          endSec: o.endSec,
          audioOnly,
          audioBase64: o.audioBase64,
          audioMimeType: o.audioMimeType,
          prompt: o.prompt
        });
    return { endpoint: 'interactions', res: await postJson(url, apiKey, body, timeoutMs) };
  };

  const tryGenerateContent = async () => {
    const url = baseUrl + '/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    const body = o.rawTextPrompt
      ? { contents: [{ parts: [{ text: o.rawTextPrompt }] }] }
      : buildGeminiGenerateContentBody({
          videoUrl: o.videoUrl,
          startSec: o.startSec,
          endSec: o.endSec,
          audioBase64: o.audioBase64,
          audioMimeType: o.audioMimeType,
          prompt: o.prompt
        });
    return { endpoint: 'generateContent', res: await postJson(url, apiKey, body, timeoutMs) };
  };

  let attempt = null;
  if (apiMode === 'generateContent') {
    attempt = await tryGenerateContent();
  } else {
    attempt = await tryInteractions();
    if (!attempt.res.ok && apiMode === 'auto' && [400, 404, 501].includes(attempt.res.status)) {
      attempt = await tryGenerateContent();
    }
  }

  if (!attempt.res.ok) {
    const msg = errorMessageFromResp(attempt.res);
    const fallbackLive = !!o.videoUrl && (
      [403, 404].includes(attempt.res.status) ||
      /private|unavailable|not found|cannot access|youtube/i.test(msg)
    );
    return { ok: false, error: msg, status: attempt.res.status, endpointUsed: attempt.endpoint, fallbackLive };
  }

  const text = extractGeminiText(attempt.res.data);
  if (!text) {
    return { ok: false, error: '模型未返回文本内容', status: attempt.res.status, endpointUsed: attempt.endpoint };
  }
  return { ok: true, text, endpointUsed: attempt.endpoint };
}

// ============ 本地熟肉缓存（LRU 40 条） ============
async function readSubtitleCacheMap() {
  const res = await chrome.storage.local.get(SUBTITLE_CACHE_KEY);
  return isPlainObject(res && res[SUBTITLE_CACHE_KEY]) ? res[SUBTITLE_CACHE_KEY] : {};
}

async function writeSubtitleCacheMap(map) {
  const entries = Object.entries(map || {});
  if (entries.length > SUBTITLE_CACHE_MAX) {
    entries.sort((a, b) => ((b[1] && b[1].updatedAt) || 0) - ((a[1] && a[1].updatedAt) || 0));
    const trimmed = {};
    entries.slice(0, SUBTITLE_CACHE_MAX).forEach(([k, v]) => { trimmed[k] = v; });
    await chrome.storage.local.set({ [SUBTITLE_CACHE_KEY]: trimmed });
    return trimmed;
  }
  await chrome.storage.local.set({ [SUBTITLE_CACHE_KEY]: map || {} });
  return map || {};
}

let _ytRecoveryPromise = null;

function _normYtRecKey(v) {
  return String(v == null ? '' : v).trim().toLowerCase();
}

function _unionYtStrArray(recArr, curArr) {
  const out = [];
  const seen = new Set();
  const push = (v) => {
    const str = String(v == null ? '' : v).trim();
    const k = _normYtRecKey(str);
    if (!str || seen.has(k)) return;
    seen.add(k);
    out.push(str);
  };
  (Array.isArray(recArr) ? recArr : []).forEach(push);
  (Array.isArray(curArr) ? curArr : []).forEach(push);
  return out;
}

function _mergeYtMaxNumMap(recObj, curObj) {
  const out = {};
  const add = (obj) => {
    if (!isPlainObject(obj)) return;
    for (const [k, v] of Object.entries(obj)) {
      const n = Number(v) || 0;
      if (!Object.prototype.hasOwnProperty.call(out, k) || n > out[k]) {
        out[k] = n;
      }
    }
  };
  add(recObj);
  add(curObj);
  return out;
}

function mergeRecoveredSettings(cur, rec) {
  if (!isPlainObject(rec)) return cur;
  const out = Object.assign({}, cur);
  for (const k of ['favTags', 'disTags', 'titleBlockKeywords', 'blockChannels', 'interestHidden', 'interestExtra', 'suggestedKeywords', 'dislikedTitles', 'titleTypoIgnored', 'spamAppeals']) {
    out[k] = _unionYtStrArray(rec[k], cur[k]);
  }
  for (const k of ['favWeights', 'dislikeTopics', 'dislikeChannels', 'dislikeTags', 'deletedDislikeWords', 'learnedTags']) {
    out[k] = _mergeYtMaxNumMap(rec[k], cur[k]);
  }
  out._recoveredDefault20261229 = true;
  return out;
}

async function maybeRecoverFromLocalBackup(s) {
  if (!s || s._recoveredDefault20261229 === true) return s;
  if (typeof fetch !== 'function' || typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.getURL) {
    return s;
  }
  if (_ytRecoveryPromise) return _ytRecoveryPromise;
  _ytRecoveryPromise = (async () => {
    try {
      const url = chrome.runtime.getURL('recovery/settings-recovery.json');
      const resp = await fetch(url);
      if (!resp || !resp.ok) return s;
      const rec = await resp.json();
      if (!isPlainObject(rec)) return s;
      const merged = normalizeSettings(mergeRecoveredSettings(s, rec));
      merged._recoveredDefault20261229 = true;
      await chrome.storage.local.set({ settings: merged });
      console.log(
        '[YT优化] 已从 Default 配置一次性合并恢复：喜欢标签 ' + merged.favTags.length +
        ' · 权重 ' + Object.keys(merged.favWeights).length +
        ' · 屏蔽词 ' + merged.titleBlockKeywords.length +
        ' · 屏蔽频道 ' + merged.blockChannels.length
      );
      return merged;
    } catch (_e) {
      return s;
    } finally {
      _ytRecoveryPromise = null;
    }
  })();
  return _ytRecoveryPromise;
}

let _biliLearnPromise = null;

/**
 * 仅合并喜好 / 兴趣类正向字段，绝对忽略任何不感兴趣 / 屏蔽 / 黑名单 / 墓碑字段。
 */
function mergePositivePreferences(cur, src) {
  if (!isPlainObject(src)) return cur;
  const out = Object.assign({}, cur);

  // 1) 喜欢标签（大小写去重并集）
  out.favTags = _unionYtStrArray(cur.favTags, src.favTags);

  // 2) 喜欢权重（取较大值，钳制 1..10）
  const nextWeights = {};
  const addWeights = (obj) => {
    if (!isPlainObject(obj)) return;
    for (const [k, v] of Object.entries(obj)) {
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n <= 0) continue;
      const clamped = Math.min(10, Math.max(1, n));
      if (!Object.prototype.hasOwnProperty.call(nextWeights, k) || clamped > nextWeights[k]) {
        nextWeights[k] = clamped;
      }
    }
  };
  addWeights(cur.favWeights);
  addWeights(src.favWeights);
  out.favWeights = nextWeights;

  // 3) 手动兴趣簇（按 id 或规范化 name 去重，上限 30）
  const clusters = [];
  const cSeen = new Set();
  const addCluster = (c) => {
    if (!isPlainObject(c)) return;
    const name = String(c.name || '').trim().slice(0, 24);
    const terms = _unionYtStrArray(c.terms, []).slice(0, 12);
    if (!name || !terms.length) return;
    const idKey = c.id ? ('id:' + _normYtRecKey(c.id)) : '';
    const nmKey = 'nm:' + _normYtRecKey(name);
    if ((idKey && cSeen.has(idKey)) || cSeen.has(nmKey)) return;
    if (idKey) cSeen.add(idKey);
    cSeen.add(nmKey);
    clusters.push({ id: String(c.id || ('p-' + clusters.length)), name, terms, createdAt: Number(c.createdAt) || 0 });
  };
  (Array.isArray(cur.interestCustomClusters) ? cur.interestCustomClusters : []).forEach(addCluster);
  (Array.isArray(src.interestCustomClusters) ? src.interestCustomClusters : []).forEach(addCluster);
  out.interestCustomClusters = clusters.slice(0, 30);

  // 4) 推送词条（上限 60）
  out.interestExtra = _unionYtStrArray(cur.interestExtra, src.interestExtra).slice(0, 60);

  // 5) 簇词条编辑（不覆盖已有非空项）
  const mergedEdits = isPlainObject(cur.interestEdits) ? Object.assign({}, cur.interestEdits) : {};
  if (isPlainObject(src.interestEdits)) {
    for (const [sig, val] of Object.entries(src.interestEdits)) {
      const existing = mergedEdits[sig];
      const hasExisting = existing && Array.isArray(existing.terms) && existing.terms.length > 0;
      if (hasExisting) continue;
      const terms = isPlainObject(val) && Array.isArray(val.terms)
        ? val.terms
        : (Array.isArray(val) ? val : []);
      const clean = _unionYtStrArray(terms, []).slice(0, 40);
      if (clean.length) mergedEdits[sig] = { terms: clean, updatedAt: Date.now() };
    }
  }
  out.interestEdits = mergedEdits;

  // 6) 正向学习到的标签（保留较大次数）
  out.learnedTags = _mergeYtMaxNumMap(cur.learnedTags, src.learnedTags);

  // 7) 正向观看语料（严格排除 kind === 'dislike'）
  const wMap = new Map();
  const addWatch = (item) => {
    if (!isPlainObject(item)) return;
    if (String(item.kind || '').toLowerCase() === 'dislike') return;
    const title = String(item.title || '').trim();
    if (!title) return;
    const wk = String(item.vid || item.bvid || item.key || title).trim();
    const prev = wMap.get(wk);
    if (!prev || (Number(item.ts) || 0) >= (Number(prev.ts) || 0)) {
      wMap.set(wk, item);
    }
  };
  (Array.isArray(cur.watchLog) ? cur.watchLog : []).forEach(addWatch);
  (Array.isArray(src.watchLog) ? src.watchLog : []).forEach(addWatch);
  out.watchLog = Array.from(wMap.values())
    .sort((a, b) => (Number(a.ts) || 0) - (Number(b.ts) || 0))
    .slice(-600);

  // 8) 仅当当前没有有效兴趣模型时，采纳导入的正向模型
  const hasModel = out.interestModel && Array.isArray(out.interestModel.clusters) && out.interestModel.clusters.length > 0;
  if (!hasModel && src.interestModel && Array.isArray(src.interestModel.clusters) && src.interestModel.clusters.length > 0) {
    out.interestModel = src.interestModel;
  }

  return out;
}

async function maybeLearnBiliPositivePrefs(s) {
  if (!s || s._learnedBiliFavs20261229 === true) return s;
  if (typeof fetch !== 'function' || typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.getURL) {
    return s;
  }
  if (_biliLearnPromise) return _biliLearnPromise;
  _biliLearnPromise = (async () => {
    try {
      const url = chrome.runtime.getURL('recovery/bili-prefs-seed.json');
      const resp = await fetch(url);
      if (!resp || !resp.ok) return s;
      const seed = await resp.json();
      if (!isPlainObject(seed)) return s;
      const merged = normalizeSettings(mergePositivePreferences(s, seed));
      merged._learnedBiliFavs20261229 = true;
      merged.lastUpdated = Date.now();
      await chrome.storage.local.set({ settings: merged });
      console.log(
        '[YT优化] 已从 B站优化助手一次性学习喜好偏好（不含不感兴趣/屏蔽）：喜欢标签 ' + merged.favTags.length +
        ' · 权重 ' + Object.keys(merged.favWeights).length +
        ' · 推送词条 ' + merged.interestExtra.length +
        ' · 手动簇 ' + merged.interestCustomClusters.length +
        ' · 学习标签 ' + Object.keys(merged.learnedTags).length +
        ' · 正向语料 ' + merged.watchLog.length
      );
      return merged;
    } catch (_e) {
      return s;
    } finally {
      _biliLearnPromise = null;
    }
  })();
  return _biliLearnPromise;
}

async function getSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  let s = normalizeSettings(settings);
  s = await maybeRecoverFromLocalBackup(s);
  s = await maybeLearnBiliPositivePrefs(s);
  return s;
}

function mergeLearnedTag(map, rawTag) {
  const name = String(rawTag == null ? '' : rawTag).trim().slice(0, 20);
  if (!name || name.length < 2) return;
  const key = name.toLowerCase();
  const existing = Object.keys(map).find(k => k.toLowerCase() === key);
  const target = existing || name;
  map[target] = (Number(map[target]) || 0) + 1;
}

async function queryActiveYouTubeTab() {
  if (!chrome.tabs || !chrome.tabs.query) return null;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  const tab = tabs && tabs[0];
  if (!tab || !tab.id || !/^https?:\/\/(www\.|m\.)?youtube\.com\//i.test(tab.url || '')) return null;
  return tab;
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onInstalled) {
  chrome.runtime.onInstalled.addListener(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    if (!settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
    try { await getSettings(); } catch (_e) { /* 忽略启动补恢复异常 */ }
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    (async () => {
      try {
        switch (msg && msg.type) {
          case 'getSettings': {
            const s = await getSettings();
            sendResponse({ ok: true, settings: s });
            break;
          }
          case 'saveSettings': {
            const base = await getSettings();
            const merged = mergeSettings(base, msg.settings);
            merged.lastUpdated = Date.now();
            await chrome.storage.local.set({ settings: merged });
            sendResponse({ ok: true, settings: merged });
            break;
          }
          case 'recordWatch': {
            const rec = msg.record;
            if (!rec || !rec.title) {
              sendResponse({ ok: false, error: 'empty record' });
              break;
            }
            const base = await getSettings();
            const log = base.watchLog.slice();
            const vid = String(rec.vid || '').trim();
            const normTitle = String(rec.title).trim().toLowerCase();
            const idx = log.findIndex(item => {
              if (!item) return false;
              if (vid && item.vid) return item.vid === vid;
              return String(item.title || '').trim().toLowerCase() === normTitle;
            });
            const entry = {
              vid,
              title: String(rec.title).trim().slice(0, 140),
              tags: Array.isArray(rec.tags) ? rec.tags.map(t => String(t).trim()).filter(Boolean).slice(0, 16) : [],
              tname: String(rec.tname || '').trim().slice(0, 40),
              author: String(rec.author || '').trim().slice(0, 60),
              kind: String(rec.kind || 'watch'),
              ts: Date.now()
            };
            if (idx >= 0) log.splice(idx, 1);
            log.push(entry);
            const trimmed = log.length > 600 ? log.slice(-600) : log;

            const learnedTags = Object.assign({}, base.learnedTags);
            entry.tags.forEach(t => mergeLearnedTag(learnedTags, t));

            const merged = Object.assign({}, base, {
              watchLog: trimmed,
              learnedTags,
              lastUpdated: Date.now()
            });
            await chrome.storage.local.set({ settings: merged });
            sendResponse({ ok: true, count: trimmed.length, learnedTagsCount: Object.keys(learnedTags).length });
            break;
          }
          case 'importPositivePreferences': {
            const base = await getSettings();
            const merged = normalizeSettings(mergePositivePreferences(base, msg && msg.data));
            merged.lastUpdated = Date.now();
            await chrome.storage.local.set({ settings: merged });
            sendResponse({
              ok: true,
              settings: merged,
              counts: {
                favTags: merged.favTags.length,
                favWeights: Object.keys(merged.favWeights).length,
                interestExtra: merged.interestExtra.length,
                customClusters: merged.interestCustomClusters.length,
                learnedTags: Object.keys(merged.learnedTags).length,
                watchLog: merged.watchLog.length
              }
            });
            break;
          }
          case 'learnSpamAppeal': {
            const text = typeof msg.text === 'string' ? msg.text.trim().slice(0, 200) : '';
            if (!text) {
              sendResponse({ ok: false, error: 'empty' });
              break;
            }
            const base = await getSettings();
            const list = base.spamAppeals.slice();
            if (!list.includes(text)) list.push(text);
            const next = list.slice(-100);
            await chrome.storage.local.set({
              settings: Object.assign({}, base, { spamAppeals: next, lastUpdated: Date.now() })
            });
            sendResponse({ ok: true, count: next.length });
            break;
          }
          case 'getActiveTabStatus': {
            const tab = await queryActiveYouTubeTab();
            if (!tab) {
              sendResponse({ ok: false, error: 'not-youtube' });
              break;
            }
            const resp = await chrome.tabs.sendMessage(tab.id, { type: 'getEnhancerStatus' }).catch(() => null);
            sendResponse(resp ? Object.assign({ ok: true }, resp) : { ok: false, error: 'no-response' });
            break;
          }
          case 'applyEnhancerToTab': {
            const tab = await queryActiveYouTubeTab();
            if (!tab) {
              sendResponse({ ok: false, error: 'not-youtube' });
              break;
            }
            const resp = await chrome.tabs.sendMessage(tab.id, {
              type: msg.action || 'setEnhancerConfig',
              preset: msg.preset,
              enabled: msg.enabled,
              enhancer: msg.enhancer
            }).catch(() => null);
            sendResponse(resp ? Object.assign({ ok: true }, resp) : { ok: false, error: 'no-response' });
            break;
          }
          case 'openOptions': {
            chrome.runtime.openOptionsPage();
            sendResponse({ ok: true });
            break;
          }
          case 'roastVideoSegment': {
            const s = await getSettings();
            const sub = s.subtitle || DEFAULT_SUBTITLE_SETTINGS;
            const prompt = buildSubtitlePrompt({
              title: msg.title,
              channel: msg.channel,
              startSec: msg.startSec,
              endSec: msg.endSec,
              isLiveChunk: false,
              styleMode: msg.styleMode || sub.styleMode || 'auto',
              customGlossary: sub.customGlossary || '',
              pageUrl: msg.pageUrl || msg.url || ''
            });
            const resp = await callGemini({
              videoUrl: msg.url,
              startSec: msg.startSec,
              endSec: msg.endSec,
              prompt,
              timeoutMs: 60000
            });
            sendResponse(resp);
            break;
          }
          case 'roastAudioChunk': {
            const s = await getSettings();
            const sub = s.subtitle || DEFAULT_SUBTITLE_SETTINGS;
            const prompt = buildSubtitlePrompt({
              title: msg.title,
              channel: msg.channel,
              startSec: 0,
              endSec: Math.max(1, (Number(msg.chunkEndSec) || 0) - (Number(msg.chunkStartSec) || 0)),
              isLiveChunk: true,
              prevContext: msg.prevContext,
              styleMode: msg.styleMode || sub.styleMode || 'auto',
              customGlossary: sub.customGlossary || '',
              pageUrl: msg.pageUrl || msg.url || ''
            });
            const resp = await callGemini({
              audioBase64: msg.base64,
              audioMimeType: msg.mimeType || 'audio/webm',
              prompt,
              timeoutMs: 25000
            });
            sendResponse(resp);
            break;
          }
          case 'translateTexts': {
            const s = await getSettings();
            const sub = s.subtitle || DEFAULT_SUBTITLE_SETTINGS;
            const trCfg = s.translate || DEFAULT_TRANSLATE_SETTINGS;
            const translations = await translateTextsViaGoogle(msg.texts, {
              targetLang: msg.targetLang || trCfg.targetLang || 'zh-CN',
              sourceLang: msg.sourceLang || 'auto',
              isMusic: !!msg.isMusic,
              videoTitle: msg.videoTitle || '',
              pageUrl: msg.pageUrl || '',
              styleMode: msg.styleMode || sub.styleMode || 'auto'
            });
            sendResponse({ ok: true, translations });
            break;
          }
          case 'fetchLrclibLyrics': {
            const res = await fetchLrclibLyrics({
              title: msg.title || '',
              channel: msg.channel || '',
              duration: msg.duration
            });
            sendResponse(res);
            break;
          }
          case 'testLocalAsr': {
            const endpoint = String((msg && msg.endpoint) || '').trim().replace(/\/+$/, '');
            if (!isLocalAsrEndpoint(endpoint)) {
              sendResponse({ ok: false, error: '仅允许本机地址（127.0.0.1 / localhost）' });
              break;
            }
            let lastErr = '';
            let hit = false;
            let status = 0;
            for (const p of ['/health', '/v1/models']) {
              try {
                const rsp = await fetchWithTimeout(endpoint + p, { method: 'GET' }, 4000);
                status = rsp.status;
                if (rsp.ok) { hit = true; break; }
                lastErr = 'HTTP ' + rsp.status;
              } catch (netErr) {
                lastErr = (netErr && netErr.message) || String(netErr);
              }
            }
            sendResponse(hit
              ? { ok: true, status, detail: '已连接本机 Whisper 服务' }
              : { ok: false, status, networkError: true, error: lastErr || '未检测到本机服务' });
            break;
          }
          case 'asrStartJob': {
            const endpoint = String((msg && msg.endpoint) || '').trim().replace(/\/+$/, '');
            if (!isLocalAsrEndpoint(endpoint)) {
              sendResponse({ ok: false, error: 'invalid local asr endpoint' });
              break;
            }
            const payload = {
              url: msg.url,
              referer: msg.referer || 'https://www.youtube.com/',
              language: msg.language || 'auto',
              is_music: !!msg.isMusic
            };
            if (Array.isArray(msg.urls) && msg.urls.length) payload.urls = msg.urls;
            let rsp = null;
            try {
              rsp = await fetchWithTimeout(endpoint + '/v1/transcribe-url/start', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
              }, 10000);
            } catch (netErr) {
              sendResponse({ ok: false, networkError: true, error: (netErr && netErr.message) || String(netErr) });
              break;
            }
            const data = await rsp.json().catch(() => ({}));
            sendResponse({ ok: rsp.ok, status: rsp.status, data });
            break;
          }
          case 'asrPollJob': {
            const endpoint = String((msg && msg.endpoint) || '').trim().replace(/\/+$/, '');
            if (!isLocalAsrEndpoint(endpoint)) {
              sendResponse({ ok: false, error: 'invalid local asr endpoint' });
              break;
            }
            const jobId = String((msg && msg.jobId) || '').trim();
            if (!/^[a-zA-Z0-9_-]{4,64}$/.test(jobId)) {
              sendResponse({ ok: false, error: 'invalid job id' });
              break;
            }
            let rsp = null;
            try {
              rsp = await fetchWithTimeout(endpoint + '/v1/transcribe-url/status/' + encodeURIComponent(jobId), {
                method: 'GET'
              }, 10000);
            } catch (netErr) {
              sendResponse({ ok: false, networkError: true, error: (netErr && netErr.message) || String(netErr) });
              break;
            }
            const data = await rsp.json().catch(() => ({}));
            sendResponse({ ok: rsp.ok, status: rsp.status, data, cues: extractLocalAsrCues(data) });
            break;
          }
          case 'asrTranscribeUrl': {
            const endpoint = String((msg && msg.endpoint) || '').trim().replace(/\/+$/, '');
            if (!isLocalAsrEndpoint(endpoint)) {
              sendResponse({ ok: false, error: 'invalid local asr endpoint' });
              break;
            }
            const payload = {
              url: msg.url,
              referer: msg.referer || 'https://www.youtube.com/',
              language: msg.language || 'auto',
              is_music: !!msg.isMusic
            };
            if (Array.isArray(msg.urls) && msg.urls.length) payload.urls = msg.urls;
            let rsp = null;
            try {
              rsp = await fetchWithTimeout(endpoint + '/v1/transcribe-url', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
              }, 30000);
            } catch (netErr) {
              sendResponse({ ok: false, networkError: true, error: (netErr && netErr.message) || String(netErr) });
              break;
            }
            const data = await rsp.json().catch(() => ({}));
            sendResponse({ ok: rsp.ok, status: rsp.status, data, cues: extractLocalAsrCues(data) });
            break;
          }
          case 'asrTranscribeAudio': {
            const endpoint = String((msg && msg.endpoint) || '').trim().replace(/\/+$/, '');
            if (!isLocalAsrEndpoint(endpoint)) {
              sendResponse({ ok: false, error: 'invalid local asr endpoint' });
              break;
            }
            const b64 = String((msg && msg.audioBase64) || '');
            if (!b64) {
              sendResponse({ ok: false, error: 'empty audio' });
              break;
            }
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const blob = new Blob([bytes], { type: (msg && msg.mimeType) || 'audio/webm' });
            const fd = new FormData();
            fd.append('file', blob, 'chunk.webm');
            fd.append('response_format', 'verbose_json');
            if (msg && msg.isMusic) fd.append('is_music', 'true');
            if (msg && msg.language && msg.language !== 'auto') {
              fd.append('language', msg.language);
            }
            let rsp = null;
            try {
              rsp = await fetchWithTimeout(endpoint + '/v1/audio/transcriptions', {
                method: 'POST',
                body: fd
              }, 25000);
            } catch (netErr) {
              sendResponse({ ok: false, networkError: true, error: (netErr && netErr.message) || String(netErr) });
              break;
            }
            const data = await rsp.json().catch(() => ({}));
            sendResponse({ ok: rsp.ok, status: rsp.status, data, cues: extractLocalAsrCues(data, msg.chunkDuration) });
            break;
          }
          case 'testGeminiApi': {
            const resp = await callGemini({
              apiKey: msg.apiKey,
              baseUrl: msg.baseUrl,
              model: msg.model,
              apiMode: msg.apiMode,
              rawTextPrompt: 'Reply with OK only.',
              timeoutMs: 15000
            });
            sendResponse(resp);
            break;
          }
          case 'getSubtitleCache': {
            const vid = String(msg.vid || '').trim();
            if (!vid) { sendResponse({ ok: false, error: 'empty vid' }); break; }
            const map = await readSubtitleCacheMap();
            const entry = map[vid] || null;
            sendResponse({ ok: true, entry });
            break;
          }
          case 'saveSubtitleCache': {
            const vid = String(msg.vid || '').trim();
            const entry = msg.entry;
            if (!vid || !entry || !Array.isArray(entry.cues)) {
              sendResponse({ ok: false, error: 'invalid cache entry' });
              break;
            }
            const map = await readSubtitleCacheMap();
            map[vid] = {
              vid,
              title: String(entry.title || '').slice(0, 140),
              source: String(entry.source || 'full'),
              model: String(entry.model || ''),
              cues: entry.cues,
              updatedAt: Date.now()
            };
            await writeSubtitleCacheMap(map);
            sendResponse({ ok: true, count: Object.keys(map).length });
            break;
          }
          case 'listSubtitleCache': {
            const map = await readSubtitleCacheMap();
            const items = Object.values(map)
              .filter(Boolean)
              .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
              .map(it => ({
                vid: it.vid,
                title: it.title || it.vid,
                source: it.source || 'full',
                model: it.model || '',
                cueCount: Array.isArray(it.cues) ? it.cues.length : 0,
                updatedAt: it.updatedAt || 0
              }));
            sendResponse({ ok: true, items });
            break;
          }
          case 'deleteSubtitleCache': {
            const vid = String(msg.vid || '').trim();
            const map = await readSubtitleCacheMap();
            if (vid && map[vid]) {
              delete map[vid];
              await writeSubtitleCacheMap(map);
            }
            sendResponse({ ok: true });
            break;
          }
          case 'clearSubtitleCache': {
            await chrome.storage.local.set({ [SUBTITLE_CACHE_KEY]: {} });
            sendResponse({ ok: true });
            break;
          }
          case 'subtitleActionToTab': {
            const tab = await queryActiveYouTubeTab();
            if (!tab) {
              sendResponse({ ok: false, error: 'not-youtube' });
              break;
            }
            const resp = await chrome.tabs.sendMessage(tab.id, {
              type: msg.action || 'getSubtitleStatus',
              force: !!msg.force,
              mode: msg.mode
            }).catch(() => null);
            sendResponse(resp ? Object.assign({ ok: true }, resp) : { ok: false, error: 'no-response' });
            break;
          }
          default:
            sendResponse({ ok: false, error: 'unknown type' });
        }
      } catch (e) {
        sendResponse({ ok: false, error: e.message });
      }
    })();
    return true;
  });
}

// 供单元测试验证合并与默认归一化逻辑
if (typeof module === 'object' && module.exports) {
  module.exports = {
    DEFAULT_SETTINGS,
    DEFAULT_ENHANCER_PARAMS,
    DEFAULT_SUBTITLE_SETTINGS,
    DEFAULT_TRANSLATE_SETTINGS,
    SUBTITLE_RESPONSE_SCHEMA,
    REPLACE_OBJECT_FIELDS,
    mergeSettings,
    mergeRecoveredSettings,
    mergePositivePreferences,
    normalizeSettings,
    normalizeBaseUrl,
    buildSubtitlePrompt,
    buildGeminiInteractionsBody,
    buildGeminiGenerateContentBody,
    extractGeminiText,
    resolveEffectiveSourceLang,
    parseClients5Response,
    chunkForGoogleBatch,
    applyCorpusPostProcess,
    isLocalAsrEndpoint,
    cleanSongTitleForLyrics,
    scoreLrcCandidate,
    pickBestLrcCandidate,
    parseLrcLyrics,
    extractLocalAsrCues
  };
}
