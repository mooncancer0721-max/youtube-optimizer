/**
 * B站优化助手 v1.9 —— 本地洞察模块（零依赖，UMD）
 *
 * 四个能力，全部在本机算，不联网、不上传：
 *   1. 垃圾评论 / 广告识别  scoreComment()       —— 规则 + 特征打分（可被用户反馈微调）
 *   2. 视频速览（抽取式）   summarizeVideo()     —— 只用标题/简介/分P/热评/标签，不是语音转写
 *   3. 画面类型分类         frameFeatures() / classifyFrame() —— 帧级颜色/边缘/肤色/运动特征
 *   4. 相似视频 / 相似 UP 归 interest-ml.js 负责（向量那边有 TF-IDF）
 *
 * 说明：这里刻意不做"假装很强的 AI"。评分类功能都给 hits（命中了什么），
 * 让人能看懂为什么被标；分类给 scores，方便以后换成训练出来的权重。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else {
    const api = factory();
    if (root) {
      try {
        Object.defineProperty(root, 'YtInsight', {
          value: api, configurable: true, writable: true, enumerable: false
        });
      } catch (e) { root.YtInsight = api; }
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VERSION = 1;

  // ============ 1. 垃圾评论 / 广告识别 ============

  // 每条规则：{ id, weight, test(text) → 命中片段 | null, note }
  // 权重是"证据强度"，不是概率；总分再压到 0..1。
  const COMMENT_RULES = [
    { id: 'link', weight: 0.5, note: '带站外链接',
      re: /(https?:\/\/|www\.)[^\s]{3,}|[a-z0-9-]{2,}\.(com|cn|net|top|xyz|vip|cc|me)\b/i },
    { id: 'contact', weight: 0.45, note: '留联系方式',
      re: /(加\s*(微信|weixin|vx|v信|威信|qq|扣扣|群)|vx\s*[:：]|qq\s*[:：]|私(信|聊)\s*我|联系方式|电话\s*[:：]?\d{5,})/i },
    { id: 'promo', weight: 0.4, note: '引流话术',
      re: /(看(我)?(主页|简介|置顶)|点(我)?(头像|主页)|评论区(有|看)|进(群|主页)|领取|福利\s*(在|见)|免费送|代(练|打|充值)|兼职|日(赚|入)|返(现|利)|优惠券|内部价|低价出)/ },
    { id: 'money', weight: 0.3, note: '报价格/收益',
      re: /([¥￥$]\s*\d+|\d+\s*(元|块|w|万)\s*(起|包|一单|到手)|月入\s*\d+|日赚\s*\d+)/i },
    { id: 'cta', weight: 0.3, note: '行动号召',
      re: /(速(来|看)|快来|走起|冲冲冲|懂的(都)?懂|自己(去)?看|不(信|服)你(就)?试)/ },
    { id: 'repeat', weight: 0.35, note: '刷屏式重复',
      re: /(.)\1{5,}|(.{1,4})\2{3,}/ },
    { id: 'symbols', weight: 0.3, note: '符号/表情轰炸',
      re: /([!！?？~～^*#@]{4,})|([\u2190-\u21FF\u2600-\u27BF\u2B00-\u2BFF\u{1F300}-\u{1FAFF}]{5,})/u },
    { id: 'atbomb', weight: 0.2, note: '@ 一堆人',
      re: /(@[^\s@]{1,20}){3,}/ },
    { id: 'ytScam', weight: 0.45, note: '疑似引流/诈骗',
      re: /\b(whatsapp|telegram|crypto|forex|check my profile|sub4sub|free gift|pinned comment|earn \$?\d+|dm me on|text me on)\b/i }
  ];

  // 正常评论里常见、但会被上面规则误伤的说法 → 抵消
  const FALSE_POSITIVE_CUES = [
    { id: 'question', weight: -0.18, re: /(请问|求问|有人知道|怎么|为什么|是不是)/ },
    { id: 'review', weight: -0.12, re: /(我觉得|感觉|个人认为|看完|这期|up主|up做的|讲得)/ },
    { id: 'enNormal', weight: -0.16, re: /\b(great video|thank you|thanks|anyone know|what song|timestamp|question)\b/i }
  ];

  /**
   * 给一条评论文本打分。
   * @param {string} text 评论正文
   * @param {object} [opts] { repeats: 同一用户/同一文本出现次数, foldAt: 折叠阈值 }
   * @returns {{score:number, hits:Array, fold:boolean}}
   */
  function scoreComment(text, opts) {
    const o = opts || {};
    const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    const hits = [];
    if (!t) return { score: 0, hits, fold: false };

    let raw = 0;
    for (const r of COMMENT_RULES) {
      const m = r.re ? t.match(r.re) : null;
      if (m) {
        raw += r.weight;
        hits.push({ rule: r.id, note: r.note, match: String(m[0]).slice(0, 40), weight: r.weight });
      }
    }
    for (const r of FALSE_POSITIVE_CUES) {
      const m = t.match(r.re);
      if (m) {
        raw += r.weight; // 负数
        hits.push({ rule: r.id, note: '更像正常讨论', match: String(m[0]).slice(0, 40), weight: r.weight });
      }
    }

    // 用户申诉过（「不是广告」）的常见词：适当降权，最多抵消 0.35
    if (Array.isArray(o.appealWords) && o.appealWords.length) {
      const lower = t.toLowerCase();
      const matchedAppeal = [];
      const seenAppeal = new Set();
      for (const entry of o.appealWords) {
        const w = String(typeof entry === 'string' ? entry : (entry && entry.word) || '').trim();
        const k = w.toLowerCase();
        if (k.length < 2 || seenAppeal.has(k)) continue;
        seenAppeal.add(k);
        if (lower.includes(k)) {
          matchedAppeal.push(w);
          if (matchedAppeal.length >= 3) break;
        }
      }
      if (matchedAppeal.length) {
        const totalDelta = Math.min(0.35, matchedAppeal.length * 0.15);
        raw -= totalDelta;
        const per = Math.round((totalDelta / matchedAppeal.length) * 1000) / 1000;
        for (const w of matchedAppeal) {
          hits.push({ rule: 'appeal', note: '类似已申诉正常评论', match: w.slice(0, 40), weight: -per });
        }
      }
    }

    // 短评 + 高证据更强；长文本里出现一次链接不算致命
    const lenFactor = t.length <= 12 ? 1.15 : t.length >= 120 ? 0.85 : 1;
    // 同一用户反复发同一句
    const repeats = Math.max(0, Number(o.repeats) || 0);
    if (repeats >= 2) {
      raw += Math.min(0.4, 0.12 * repeats);
      hits.push({ rule: 'duplicate', note: '重复发布 ' + repeats + ' 次', match: '', weight: Math.min(0.4, 0.12 * repeats) });
    }
    // 纯表情/纯符号
    const visible = t.replace(/[\s\p{P}\p{S}\p{Emoji_Presentation}]/gu, '');
    if (!visible && t.length >= 3) {
      // 纯表情/纯符号在评论区几乎只有刷屏一种用途，给高强度
      raw += 0.8;
      hits.push({ rule: 'onlySymbols', note: '纯表情/符号', match: t.slice(0, 20), weight: 0.8 });
    }

    // 饱和而不是线性封顶：证据越多分越高，但永远不会因为"命中 4 条弱规则"直接等于 1
    const rawPos = Math.max(0, raw);
    const score = Math.max(0, Math.min(1, (rawPos / (1 + rawPos)) * lenFactor));
    const foldAt = Number.isFinite(Number(o.foldAt)) ? Number(o.foldAt) : 0.55;
    return { score: Math.round(score * 1000) / 1000, hits, fold: score >= foldAt };
  }

  /**
   * 从用户反馈里学"这个词不该折叠"：返回要降权的 token 列表。
   * 只做很轻的事——把用户申诉过的整句里的高频词记下来，下次同词命中降权。
   * @param {string[]} appeals 用户点过"不是广告"的评论文本
   */
  function learnFromAppeals(appeals) {
    const counts = new Map();
    for (const a of Array.isArray(appeals) ? appeals : []) {
      const text = String(a || '');
      const runs = text.match(/[\u4e00-\u9fa5]{2,}/g) || [];
      const words = new Set();
      for (const run of runs) {
        for (let n = 2; n <= 3; n++) {
          for (let i = 0; i + n <= run.length; i++) words.add(run.slice(i, i + n));
        }
      }
      for (const w of (text.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || [])) words.add(w);
      for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
    }
    return [...counts.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([w, n]) => ({ word: w, n }));
  }

  // ============ 2. 视频速览（抽取式） ============

  const SUMMARY_STOP = new Set(['视频','这个','那个','我们','你们','他们','就是','可以','什么','怎么','为什么','一个','真的','感觉','觉得','还是','已经','自己','没有','现在','时候','这种','那种','因为','所以','但是','然后','如果','不是','这样','那样','知道','看到','看着','一下','有点','比较','东西','up主','投稿']);

  function summaryTokens(text) {
    const t = String(text || '');
    const out = [];
    const cjk = t.match(/[\u4e00-\u9fa5]{2,}/g) || [];
    for (const run of cjk) {
      for (let n = 2; n <= 3; n++) {
        for (let i = 0; i + n <= run.length; i++) {
          const w = run.slice(i, i + n);
          if (!SUMMARY_STOP.has(w)) out.push(w);
        }
      }
    }
    const latin = t.toLowerCase().match(/[a-z][a-z0-9]{2,}/g) || [];
    for (const w of latin) out.push(w);
    return out;
  }

  /**
   * 高频词。两道过滤是为了不把"本停/不下/不下来"这种切碎片当关键词：
   * 1) 词必须至少在 2 条文本里出现过（单次出现的多半是偶然片段）；
   * 2) 落在标题里的片段一律丢掉——标题已经在上面单独写过了。
   * @param {string[]} texts
   * @param {number} [limit]
   * @param {{excludeFrom?:string}} [opts]
   */
  function topKeywords(texts, limit, opts) {
    const skip = String((opts && opts.excludeFrom) || '');
    const df = new Map();
    for (const s of texts) {
      const seen = new Set(summaryTokens(s));
      for (const w of seen) df.set(w, (df.get(w) || 0) + 1);
    }
    const clean = (w) => {
      if (!w || w.length < 2) return false;
      if (/^[0-9]+$/.test(w)) return false;
      if (skip && skip.indexOf(w) >= 0) return false;
      return true;
    };
    // 官方 tag 里出现过的词优先（那是 UP 自己贴的标签，比切片可靠），
    // 同频时 2-3 字更像词，超长 n-gram 扣分。
    const tagSet = new Set((opts && Array.isArray(opts.tags) ? opts.tags : [])
      .map(t => String(t).toLowerCase().trim()).filter(Boolean));
    const scoreOf = (w, n) => {
      let sc = n * 10;
      if (tagSet.has(w.toLowerCase())) sc += 15;
      if (w.length === 2) sc += 3; else if (w.length > 4) sc -= 2;
      return sc;
    };
    const ranked = [...df.entries()].filter(([w]) => clean(w))
      .sort((a, b) => scoreOf(b[0], b[1]) - scoreOf(a[0], a[1]) || a[0].localeCompare(b[0]));
    const strong = ranked.filter(([, n]) => n >= 2);
    const pool = strong.length >= 1 ? strong : ranked;
    return pool.slice(0, limit || 8).map(([w, n]) => ({ word: w, n }));
  }

  function firstSentence(text, max) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    const m = t.match(/^[^。！？!?；;\n]{4,}/);
    let s = (m ? m[0] : t).trim();
    const cap = max || 60;
    if (s.length > cap) s = s.slice(0, cap).replace(/[，,、]$/, '') + '…';
    return s;
  }

  /**
   * 抽取式速览：只用页面上已经能读到的文本，不猜画面内容、不做语音识别。
   * @param {object} src { title, desc, parts:[string|{title}], comments:[string], tags:[string] }
   */
  function summarizeVideo(src) {
    const s = src || {};
    const title = String(s.title || '').trim();
    const desc = String(s.desc || '').trim();
    const parts = (Array.isArray(s.parts) ? s.parts : [])
      .map(p => typeof p === 'string' ? p : (p && p.title) || '')
      .filter(Boolean);
    const comments = (Array.isArray(s.comments) ? s.comments : []).map(String).filter(Boolean);
    const tags = (Array.isArray(s.tags) ? s.tags : []).map(String).filter(Boolean);

    const bullets = [];
    const push = (t) => { if (t && !bullets.includes(t)) bullets.push(t); };

    if (parts.length > 1) {
      const head = parts.slice(0, 3).join(' / ');
      push('分 ' + parts.length + ' 段：' + head + (parts.length > 3 ? ' …' : ''));
    } else if (title) {
      push('标题：' + title.slice(0, 48) + (title.length > 48 ? '…' : ''));
    }

    // 简介不再截断：短简介全文照抄，极长的也全文照抄（由界面把字号调小）。
    // 之前用 firstSentence(desc, 70) 只留首句，用户看到的就是"被砍掉一半的作者原话"。

    // 关键词只从"作者自己贴的标签"和"评论区重复出现的词"里取。
    // 简介里的中文 2/3-gram 切出来多半是「本期/辨率/的帧」这种碎片，宁可空着也不写。
    const tagKw = tags.map(t => String(t).trim()).filter(Boolean).slice(0, 4);
    const commentKw = topKeywords(comments, 4, { excludeFrom: title + ' ' + desc })
      .filter(k => k.n >= 2).map(k => k.word);
    const kw = [...new Set(tagKw.concat(commentKw))].slice(0, 6);
    if (kw.length) push('关键词：' + kw.slice(0, 5).join(' · '));

    if (commentKw.length) push('评论区在聊：' + commentKw.slice(0, 3).join(' · '));
    if (tags.length) push('标签：' + tags.slice(0, 6).join(' / '));

    return {
      bullets: bullets.slice(0, 4),
      desc: desc,
      descLong: desc.length > 180,
      descVeryLong: desc.length > 600,
      keywords: kw.slice(),
      sources: {
        title: !!title, desc: !!desc, parts: parts.length, comments: comments.length, tags: tags.length
      },
      note: '本机抽取（标题/简介/章节/热评/标签），不是语音转写'
    };
  }

  // ============ 3. 画面特征（不是内容语义分类） ============

  /**
   * 从一帧 RGBA 像素算特征。刻意用便宜的量：饱和、色彩丰富度、边缘密度、肤色占比、平铺度、帧间差异。
   * @param {{data:Uint8ClampedArray|number[], width:number, height:number}} frame
   * @param {{data:Uint8ClampedArray|number[], width:number, height:number}} [prev]
   */
  function frameFeatures(frame, prev) {
    const f = frame || {};
    const w = Math.max(1, f.width | 0), h = Math.max(1, f.height | 0);
    const data = f.data || [];
    const n = w * h;

    let satSum = 0, satN = 0, skin = 0, gray2 = 0, count = 0;
    const gray = new Float32Array(n);
    const lum = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const r = data[i * 4] / 255, g = data[i * 4 + 1] / 255, b = data[i * 4 + 2] / 255;
      if (r === undefined || g === undefined || b === undefined) break;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const v = mx, s = mx <= 0 ? 0 : (mx - mn) / mx;
      satSum += s; satN++;
      gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
      lum[i] = gray[i];
      // 肤色：RGB 规则（对动画也算有效，动画肤色饱和度更高）
      const maxc = Math.max(r, g, b), minc = Math.min(r, g, b);
      if (r > 0.36 && r > g && g > b && (maxc - minc) > 0.06 && (r - g) > 0.03) skin++;
      count++;
    }

    // 边缘密度（Sobel 简化为 4 邻域差）+ 平铺度（相邻像素完全相同的比例）
    let edge = 0, flat = 0, eN = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = Math.abs(gray[i + 1] - gray[i - 1]);
        const gy = Math.abs(gray[i + w] - gray[i - w]);
        edge += gx + gy;
        if (gx + gy < 0.004) flat++;
        eN++;
      }
    }

    // 色彩丰富度（Hasler-Süsstrunk）
    let rg = 0, yb = 0;
    for (let i = 0; i < n; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      rg += Math.abs(r - g);
      yb += Math.abs(0.5 * (r + g) - b);
    }
    const colorfulness = n ? (Math.sqrt(rg * rg + yb * yb) / n) / 255 : 0;

    // 帧间差异（运动）
    let motion = 0;
    if (prev && prev.data && prev.width === w && prev.height === h) {
      let d = 0;
      for (let i = 0; i < n; i += 2) {
        d += Math.abs(prev.data[i * 4] - data[i * 4]) + Math.abs(prev.data[i * 4 + 1] - data[i * 4 + 1]) + Math.abs(prev.data[i * 4 + 2] - data[i * 4 + 2]);
      }
      motion = d / (n / 2) / 765;
    }

    // 黑边占比（上下各 12% 行几乎全黑）
    let black = 0, blackN = 0;
    for (let y = 0; y < h; y++) {
      if (y > h * 0.12 && y < h * 0.88) continue;
      for (let x = 0; x < w; x += 2) {
        const i = y * w + x;
        if (gray[i] < 0.06) black++;
        blackN++;
      }
    }

    return {
      w, h,
      sat: satN ? satSum / satN : 0,
      colorfulness: Math.round(colorfulness * 1000) / 1000,
      edge: eN ? (edge / eN) : 0,
      flat: eN ? flat / eN : 1,
      skin: count ? skin / count : 0,
      motion: Math.round(motion * 1000) / 1000,
      motionKnown: !!(prev && prev.data),
      letterbox: blackN ? black / blackN : 0,
      lum: (() => { let s = 0; for (let i = 0; i < n; i++) s += lum[i]; return n ? s / n : 0; })()
    };
  }

  // 语义分类的实测结论：用 8 个手工特征做「动画/游戏/实拍」三分类，
  // 留一视频交叉验证只有 20%（45 帧 / 15 个视频，等于随机猜），所以不发布语义标签，
  // 只发布能直接量到的画面特征——这些不需要猜，用户自己也能验证。
  function describeFrames(list) {
    const fs = (list || []).filter(Boolean);
    if (!fs.length) return null;
    const nums = {};
    const pick = (k) => {
      const vals = fs.map(f => (typeof f[k] === 'number' && isFinite(f[k]) ? f[k] : null)).filter(v => v !== null);
      return vals.length ? vals : null;
    };
    const avg = (k) => { const v = pick(k); return v ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const motionVals = fs.filter(f => f.motionKnown).map(f => f.motion);
    const stillShare = motionVals.length ? motionVals.filter(v => v < 0.02).length / motionVals.length : null;

    const letterbox = avg('letterbox');
    const sat = avg('sat');
    const flat = avg('flat');
    const edge = avg('edge');
    const lum = avg('lum');
    const colorfulness = avg('colorfulness');
    const motion = avg('motion');
    const w = fs[0].w, h = fs[0].h;

    const tags = [];
    if (letterbox !== null && letterbox > 0.22) tags.push('电影黑边');
    else if (letterbox !== null && letterbox > 0.08) tags.push('有黑边');
    if (h && w && h > w * 1.05) tags.push('竖屏');
    if (stillShare !== null && stillShare >= 0.6) tags.push('大量静态画面');
    else if (motion !== null && motion > 0.10) tags.push('快剪 / 高运动');
    if (sat !== null && sat > 0.45) tags.push('高饱和');
    else if (sat !== null && sat < 0.12) tags.push('低饱和');
    if (flat !== null && flat > 0.45 && lum !== null && lum > 0.6) tags.push('图文 / 课件感');
    if (edge !== null && edge < 0.06 && flat !== null && flat > 0.3) tags.push('大面积纯色');
    if (lum !== null && lum < 0.15) tags.push('暗场较多');
    if (!tags.length) tags.push('普通实拍画面');

    nums.letterbox = letterbox === null ? null : Math.round(letterbox * 1000) / 1000;
    nums.sat = sat === null ? null : Math.round(sat * 1000) / 1000;
    nums.flat = flat === null ? null : Math.round(flat * 1000) / 1000;
    nums.edge = edge === null ? null : Math.round(edge * 1000) / 1000;
    nums.lum = lum === null ? null : Math.round(lum * 1000) / 1000;
    nums.colorfulness = colorfulness === null ? null : Math.round(colorfulness * 1000) / 1000;
    nums.motion = motion === null ? null : Math.round(motion * 1000) / 1000;
    nums.stillShare = stillShare === null ? null : Math.round(stillShare * 1000) / 1000;
    nums.frames = fs.length;

    return { tags: tags, metrics: nums, note: '按画面统计特征描述（黑边 / 静止 / 饱和 / 图文感），不做内容语义分类' };
  }

  return {
    VERSION,
    COMMENT_RULES,
    scoreComment, learnFromAppeals,
    summarizeVideo, topKeywords, firstSentence,
    frameFeatures, describeFrames
  };
});
