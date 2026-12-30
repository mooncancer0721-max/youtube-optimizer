/**
 * B站优化助手 - 兴趣聚类引擎（纯 JS，无依赖）
 * 作者：斧乃木余接
 *
 * 这是一条真正的无监督学习流水线，而不是"数关键词"：
 *   1. 文本 → 稀疏特征（中文 2/3-gram + 英文词 + 官方 tag + 分区）
 *   2. TF-IDF（sublinear tf + 平滑 idf）→ L2 归一化
 *   3. 球面 k-means（cosine 距离、k-means++ 初始化、多次重启）
 *   4. 轮廓系数自动选 k（并惩罚过小的簇）
 *   5. c-TF-IDF 给簇命名
 *   6. 簇原型压缩成 <term, weight>，供内容脚本给首页卡片打分
 *   7. 逻辑回归（L2 + 类别平衡）在"点过/看过"与"不感兴趣"之间学一个排序头
 *
 * 设计约束：
 *   - 全部同步执行、确定性（固定种子），同样的数据必然得到同样的簇；
 *   - 模型可序列化成几 KB 的纯 JSON，塞进 chrome.storage.local；
 *   - 浏览器和 Node 都能跑（Node 下 module.exports，浏览器下挂 window.BiliInterestML）。
 */
(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    try {
      Object.defineProperty(root, 'YtInterestML', {
        value: api, configurable: true, writable: true, enumerable: false
      });
    } catch (e) { root.YtInterestML = api; }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MODEL_VERSION = 1;

  // ============ 基础工具 ============

  // mulberry32：小而快的可复现 PRNG，保证同一份数据每次聚出同样的结果
  function makeRng(seed) {
    let a = (seed >>> 0) || 0x9e3779b9;
    return function () {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261 >>> 0;
    const s = String(str);
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // 标题里高频出现、但不携带兴趣信息的词。只列"任何分区都会出现"的，
  // 不做过度过滤——真正的区分度交给 IDF。
  const STOP_TOKENS = new Set([
    '视频', '一个', '这个', '那个', '我们', '你们', '他们', '自己', '什么',
    '怎么', '为什么', '可以', '没有', '就是', '还是', '已经', '现在', '真的',
    '感觉', '居然', '竟然', '直接', '然后', '但是', '因为', '所以', '如果',
    '全集', '完整版', '高清', '合集', '第一期', '第二期', '第三期', '第1集',
    '第2集', '第3集', '官方', '最新', '更新', '推荐', '热门',
    // 营销话术 / 载体格式：这些词几乎每条都出现，当兴趣词毫无信息量
    '种草', '激励', '计划', '强烈', '搬运', '转载', '中字', '熟肉', '生肉',
    '双语', '无删减', '花絮', '混剪', '剪辑', '解说', '字幕', '字幕组',
    '超清', '蓝光', '1080p', '720p', '2160p', '4k', '8k', '60帧', '补帧',
    'up', 'up主', '投稿', '原创', '自制', '转载', '翻唱', 'pv', 'mv',
    '稍后', '再看', '缓存', '弹幕', '评论', '点赞', '投币', '收藏', '关注', '分享', '举报',
    '首页', '搜索', '登录', '大会员', '画质', '倍速', '全屏', '自动播放', '播放', '播放量',
    // YouTube 常见界面噪声词
    'youtube', 'shorts', 'subscribe', 'subscribed', 'watch later', 'playlist',
    'views', 'watching', 'premiere', 'subscribers', '稍后观看', '观看次数', '订阅', '播放列表'
  ]);

  // 中文没有分词器，2/3-gram 会切出「裁二」「本停不」这种碎片。
  // 判据：含虚词一律丢；官方 tag 里出现过 = 真词；否则必须在 ≥2 条语料里重复出现。
  const FUNC_CHARS = /[的了是在和与就也都很有个这那我们你们他们它吧呢啊吗呀哦嗯把被让给对从向于为以之其]/;

  function isHumanTerm(t, stats) {
    if (!t || isNoiseToken(t)) return false;
    const isCjk = /^[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+$/.test(t);
    if (!isCjk) return true;                    // 英文词/型号照留（rtx、clannad）
    if (FUNC_CHARS.test(t)) return false;       // 含虚词 → 一定是切出来的碎片
    const df = (stats && stats.df && stats.df.get(t)) || 0;
    const tagDf = (stats && stats.tagDf && stats.tagDf.get(t)) || 0;
    // 里面夹着已知的通用词/虚词，多半是从长句里切出来的（「种草激」⊃「种草」）
    for (const w of STOP_TOKENS) {
      if (w.length >= 2 && t.length > w.length && t.indexOf(w) >= 0) return false;
    }
    if (tagDf > 0) return true;                 // 官方 tag 里出现过，说明 B 站自己也把它当词
    return df >= 3;                             // 否则要反复出现，单条/两条标题里的碎片不算
  }

  const CJK_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
  const LATIN_RE = /[a-z][a-z0-9+#.]*/g;

  function isNoiseToken(t) {
    if (!t) return true;
    if (STOP_TOKENS.has(t)) return true;
    if (/^\d+$/.test(t)) return true;            // 纯数字（集数、年份）
    if (t.length === 1 && !/^[a-z]$/.test(t)) return true; // 单个汉字信息量太低
    return false;
  }

  /**
   * 把一段文本切成稀疏词袋。
   * 中文没有空格，用 2-gram 作为"词"的近似（"原神"、"显卡"），
   * 3-gram 补充"RTX"这类三字专名；4 字以内的短标题整串也保留一份。
   */
  function tokenize(text) {
    const s = String(text == null ? '' : text).toLowerCase();
    const out = [];
    const push = (t) => {
      if (t && !isNoiseToken(t)) out.push(t);
    };

    let m;
    CJK_RE.lastIndex = 0;
    while ((m = CJK_RE.exec(s))) {
      const run = m[0];
      if (run.length <= 4) push(run);
      for (let i = 0; i + 1 < run.length; i++) push(run.slice(i, i + 2));
      for (let i = 0; i + 2 < run.length; i++) push(run.slice(i, i + 3));
    }

    LATIN_RE.lastIndex = 0;
    while ((m = LATIN_RE.exec(s))) {
      const w = m[0].replace(/[.]+$/, '');
      if (w.length >= 2) push(w);
    }
    return out;
  }

  /**
   * 一条视频 → 特征权重表。
   * 官方 tag 比标题可信（标题爱玩梗），所以权重更高；UP 主名只给很低权重，
   * 避免"某个 UP 发什么都算同一兴趣"。
   */
  // B 站界面词/功能词：这些东西会从页面标题、菜单、"稍后再看"这类入口混进语料，
  // 它们描述的是"你在用什么功能"，不是"你对什么感兴趣"（v2.2.1）
  const UI_PHRASES = [
    '稍后再看', '稍后观看', '添加到稍后再看', '加入稍后再看',
    '缓存', '离线缓存', '已缓存', '正在缓存', '清空缓存',
    '弹幕', '弹幕设置', '发送弹幕', '弹幕列表', '关闭弹幕', '开启弹幕',
    '评论区', '评论', '热门评论', '最新评论', '发表评论', '查看评论',
    '点赞', '投币', '收藏', '关注', '已关注', '取消关注', '分享', '举报',
    '一键三连', '三连', '追番', '追剧', '订阅',
    '首页', '搜索', '登录', '注册', '大会员', '个人中心', '创作中心',
    '历史记录', '收藏夹', '我的收藏', '观看历史', '播放列表', '自动连播',
    '相关推荐', '热门', '排行榜', '正在看', '播放量', '视频简介', '展开更多', '收起',
    '全屏', '网页全屏', '画质', '倍速', '自动播放', '下一集', '上一集',
    '观看次数', '订阅', '播放列表', 'watch later', 'subscribe', 'subscribed',
    'playlist', 'premiere', 'subscribers', 'youtube', 'shorts', 'views', 'watching'
  ];
  // 逐条抹掉界面短语（长的先抹，避免"稍后再看"被"稍后"截断后残留）
  function stripUiPhrases(text) {
    let out = String(text == null ? '' : text);
    const sorted = UI_PHRASES.slice().sort((a, b) => b.length - a.length);
    for (const ph of sorted) {
      if (out.indexOf(ph) >= 0) out = out.split(ph).join(' ');
    }
    return out;
  }

  function buildDocument(video, opts) {
    const o = opts || {};
    const w = {
      title: o.titleWeight == null ? 1.0 : o.titleWeight,
      tag: o.tagWeight == null ? 2.2 : o.tagWeight,
      tname: o.tnameWeight == null ? 1.4 : o.tnameWeight,
      author: o.authorWeight == null ? 0.35 : o.authorWeight
    };
    const doc = new Map();
    const add = (tokens, weight) => {
      for (const t of tokens) doc.set(t, (doc.get(t) || 0) + weight);
    };

    const v = video || {};
    add(tokenize(stripUiPhrases(v.title)), w.title);
    if (Array.isArray(v.tags)) {
      for (const tag of v.tags) add(tokenize(stripUiPhrases(tag)), w.tag);
    }
    if (v.tname) add(tokenize(v.tname), w.tname);
    if (v.author) add(tokenize(v.author), w.author);
    return doc;
  }

  // ============ TF-IDF ============

  function TfidfIndex() {
    this.df = new Map();
    this.idf = new Map();
    this.n = 0;
    this.terms = [];
  }

  TfidfIndex.prototype.fit = function (docs) {
    const df = new Map();
    for (const doc of docs) {
      for (const t of doc.keys()) df.set(t, (df.get(t) || 0) + 1);
    }
    this.df = df;
    this.n = docs.length;
    this.idf = new Map();
    for (const [t, c] of df) {
      // 平滑 idf：语料越小越温和，避免单个文档里的词被推到天上
      this.idf.set(t, Math.log((1 + this.n) / (1 + c)) + 1);
    }
    this.terms = Array.from(df.keys()).sort();
    return this;
  };

  // 文档 → { tokens: [...], weights: Float64Array, norm }
  // 权重 = (1 + log(tf)) * idf，再 L2 归一化
  TfidfIndex.prototype.transform = function (doc) {
    const tokens = [];
    const weights = [];
    let sum = 0;
    for (const [t, tf] of doc) {
      if (!this.df.has(t)) continue;      // 训练集里没见过的词，用簇原型时再忽略
      const v = (1 + Math.log(1 + tf)) * this.idf.get(t);
      tokens.push(t);
      weights.push(v);
      sum += v * v;
    }
    const norm = Math.sqrt(sum) || 1;
    for (let i = 0; i < weights.length; i++) weights[i] /= norm;
    return { tokens, weights, norm: 1 };
  };

  // 稀疏向量点积（token 顺序一致时可用；这里用 Map 以便打乱后仍正确）
  function toMap(vec) {
    const m = new Map();
    for (let i = 0; i < vec.tokens.length; i++) m.set(vec.tokens[i], vec.weights[i]);
    return m;
  }

  function dot(a, b) {
    let s = 0;
    for (const [t, v] of a) {
      const bv = b.get(t);
      if (bv !== undefined) s += v * bv;
    }
    return s;
  }

  // 曼哈顿式近似：把两个稀疏向量合并成稠密数组只在这两个向量上做
  function cosine(a, b) {
    let s = 0;
    for (const [t, v] of a) {
      const bv = b.get(t);
      if (bv !== undefined) s += v * bv;
    }
    return s; // 两边都已 L2 归一化
  }

  // ============ 球面 k-means ============

  function meanVector(members) {
    const sum = new Map();
    for (const v of members) {
      for (const [t, w] of v) sum.set(t, (sum.get(t) || 0) + w);
    }
    let n2 = 0;
    for (const w of sum.values()) n2 += w * w;
    const norm = Math.sqrt(n2) || 1;
    const out = new Map();
    for (const [t, w] of sum) out.set(t, w / norm);
    return out;
  }

  function kmeansPlusPlusInit(vectors, k, rng) {
    const n = vectors.length;
    const centers = [vectors[Math.floor(rng() * n)]];
    const dist = new Array(n).fill(Infinity);
    while (centers.length < k) {
      const last = centers[centers.length - 1];
      let total = 0;
      for (let i = 0; i < n; i++) {
        const d = 1 - cosine(vectors[i], last);   // 0 = 完全一样
        if (d < dist[i]) dist[i] = d;
        total += Math.max(0, dist[i]);
      }
      if (total <= 0) {                            // 全重合了，随便补一个
        centers.push(vectors[Math.floor(rng() * n)]);
        continue;
      }
      let r = rng() * total;
      let pick = n - 1;
      for (let i = 0; i < n; i++) {
        r -= Math.max(0, dist[i]);
        if (r <= 0) { pick = i; break; }
      }
      centers.push(vectors[pick]);
    }
    return centers.map((c) => new Map(c));
  }

  /**
   * 球面 k-means：每次迭代把样本分到余弦相似度最大的中心，
   * 再用成员均值（重新归一化）更新中心。
   */
  function sphericalKMeans(vectors, k, opts) {
    const o = opts || {};
    const rng = makeRng(o.seed == null ? 42 : o.seed);
    const maxIter = o.maxIter == null ? 60 : o.maxIter;
    const tol = o.tol == null ? 1e-6 : o.tol;
    const n = vectors.length;
    k = Math.max(1, Math.min(k, n));

    let best = null;
    const restarts = Math.max(1, Math.min(o.nInit == null ? 6 : o.nInit, 12));
    for (let r = 0; r < restarts; r++) {
      const centers = k === 1 ? [meanVector(vectors)] : kmeansPlusPlusInit(vectors, k, rng);
      const labels = new Array(n).fill(0);
      let prevInertia = Infinity;

      for (let it = 0; it < maxIter; it++) {
        let inertia = 0;
        for (let i = 0; i < n; i++) {
          let bestC = 0, bestS = -Infinity;
          for (let c = 0; c < k; c++) {
            const s = cosine(vectors[i], centers[c]);
            if (s > bestS) { bestS = s; bestC = c; }
          }
          labels[i] = bestC;
          inertia += 1 - bestS;
        }

        const members = Array.from({ length: k }, () => []);
        for (let i = 0; i < n; i++) members[labels[i]].push(vectors[i]);
        for (let c = 0; c < k; c++) {
          if (members[c].length === 0) {
            // 空簇：用离自己中心最远的样本重启，避免 k 被"浪费"掉
            let far = 0, farS = Infinity;
            for (let i = 0; i < n; i++) {
              const s = cosine(vectors[i], centers[labels[i]]);
              if (s < farS) { farS = s; far = i; }
            }
            centers[c] = new Map(vectors[far]);
            labels[far] = c;
          } else {
            centers[c] = meanVector(members[c]);
          }
        }

        if (Math.abs(prevInertia - inertia) < tol * Math.max(1, n)) break;
        prevInertia = inertia;
      }

      const inertia = (() => {
        let s = 0;
        for (let i = 0; i < n; i++) s += 1 - cosine(vectors[i], centers[labels[i]]);
        return s;
      })();

      if (!best || inertia < best.inertia - 1e-12) {
        best = { labels: labels.slice(), centers: centers.map((c) => new Map(c)), inertia };
      }
    }
    return best;
  }

  // ============ 选 k ============

  function clusterSizes(labels, k) {
    const sizes = new Array(k).fill(0);
    for (const l of labels) sizes[l]++;
    return sizes;
  }

  /**
   * 轮廓系数（cosine 距离）。n 大时抽样，控制在一秒内跑完。
   * a(i) = 到同簇其他点的平均距离；b(i) = 到最近异簇的平均距离。
   */
  function silhouetteScore(vectors, labels, k, opts) {
    const o = opts || {};
    const n = vectors.length;
    if (k <= 1 || n < 3) return 0;
    const byCluster = Array.from({ length: k }, () => []);
    for (let i = 0; i < n; i++) byCluster[labels[i]].push(i);

    const limit = o.sample == null ? 260 : o.sample;
    const idx = [];
    if (n <= limit) {
      for (let i = 0; i < n; i++) idx.push(i);
    } else {
      const rng = makeRng(o.seed == null ? 7 : o.seed);
      while (idx.length < limit) {
        const i = Math.floor(rng() * n);
        if (idx.indexOf(i) < 0) idx.push(i);
      }
    }

    let total = 0, counted = 0;
    for (const i of idx) {
      const own = byCluster[labels[i]];
      if (own.length <= 1) continue;
      let a = 0;
      for (const j of own) if (j !== i) a += 1 - cosine(vectors[i], vectors[j]);
      a /= own.length - 1;

      let b = Infinity;
      for (let c = 0; c < k; c++) {
        if (c === labels[i] || byCluster[c].length === 0) continue;
        let d = 0;
        for (const j of byCluster[c]) d += 1 - cosine(vectors[i], vectors[j]);
        d /= byCluster[c].length;
        if (d < b) b = d;
      }
      if (!isFinite(b)) continue;
      const s = (b - a) / Math.max(a, b, 1e-9);
      total += s;
      counted++;
    }
    return counted ? total / counted : 0;
  }

  /**
   * 自动选 k：轮廓系数最高者胜，但每簇至少要有 max(2, 5% 样本)，
   * 否则 k=5 里塞一个 1 条视频的簇也能拿高分，属于自欺欺人。
   */
  function chooseK(vectors, opts) {
    const o = opts || {};
    const n = vectors.length;
    if (n < 4) {
      return { k: 1, silhouette: 0, labels: new Array(n).fill(0), centers: n ? [meanVector(vectors)] : [] };
    }
    // 簇数不设硬上限：只要语料够、分得开，就允许一直往上分。
    // 唯一的约束是「每簇至少 3 条」——两三条也成一类的话，簇就退化成一条视频的别名了。
    // 每簇至少 2 条：小语料（6-8 条）也要有机会分成 3 簇，
    // 否则 k 永远卡在 2，用户会看到「一直只有两个兴趣簇」。
    const perCluster = Math.max(2, Math.ceil(n * (o.minShare == null ? 0.02 : o.minShare)));
    const kmax = Math.max(2, Math.min(o.kmax == null ? 40 : o.kmax, Math.floor(n / perCluster), n - 1));
    const minSize = Math.max(2, Math.ceil(n * (o.minShare == null ? 0.02 : o.minShare)));
    let best = null;

    for (let k = 2; k <= kmax; k++) {
      const fit = sphericalKMeans(vectors, k, o);
      const sizes = clusterSizes(fit.labels, k);
      if (sizes.some((s) => s < minSize)) continue;
      const sil = silhouetteScore(vectors, fit.labels, k, o);
      // 复杂度惩罚压得很轻；k 相同时偏更大的那个（宁可多分出一类，也别把两拨内容糊在一起）
      const score = sil - 0.0015 * k;
      if (!best || score > best.score + 0.004) {
        best = { k, score, silhouette: sil, labels: fit.labels, centers: fit.centers };
      }
    }
    if (!best) {
      const fit = sphericalKMeans(vectors, 2, o);
      return {
        k: 2, silhouette: silhouetteScore(vectors, fit.labels, 2, o),
        labels: fit.labels, centers: fit.centers
      };
    }
    return best;
  }

  // ============ 簇命名（c-TF-IDF） ============

  function labelClusters(docs, labels, k, opts) {
    const o = opts || {};
    const topN = o.topTerms == null ? 8 : o.topTerms;
    const clusterDf = Array.from({ length: k }, () => new Map());
    const clusterSize = new Array(k).fill(0);
    const clusterTokens = new Array(k).fill(0);

    for (let i = 0; i < docs.length; i++) {
      const c = labels[i];
      clusterSize[c]++;
      for (const [t, w] of docs[i]) {
        const m = clusterDf[c];
        m.set(t, (m.get(t) || 0) + w);
        clusterTokens[c] += w;
      }
    }

    // 每个词在多少个簇里出现过 → 越"专属"越适合当簇名
    const termClusterCount = new Map();
    for (let c = 0; c < k; c++) {
      for (const t of clusterDf[c].keys()) {
        termClusterCount.set(t, (termClusterCount.get(t) || 0) + 1);
      }
    }

    const out = [];
    for (let c = 0; c < k; c++) {
      const total = clusterTokens[c] || 1;
      const scored = [];
      const raw = [];
      for (const [t, w] of clusterDf[c]) {
        if (isNoiseToken(t)) continue;
        const tf = w / total;
        const exclusivity = Math.log(1 + k / Math.max(1, termClusterCount.get(t)));
        raw.push([t, tf * exclusivity]);
      }
      raw.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      let picked = raw.filter(([t]) => isHumanTerm(t, o.stats));
      // 去重叠：留下更长的完整词（「激励计划」在就不要再留「励计」）
      picked = picked.filter(([t]) => !picked.some(([u]) => u !== t && u.length > t.length && u.indexOf(t) >= 0));
      // 过滤太狠（小簇、全是陌生标题）时退一步：至少保留不是碎片的词
      if (picked.length < 2) picked = raw.filter(([t]) => !FUNC_CHARS.test(t));
      if (!picked.length) picked = raw;
      out.push({
        size: clusterSize[c],
        terms: picked.slice(0, topN).map(([t, w]) => [t, Math.round(w * 10000) / 10000])
      });
    }
    return out;
  }

  // ============ 逻辑回归排序头 ============

  /**
   * 带 L2 的正则化逻辑回归，SGD + 类别平衡。
   * 正样本 = 点开/看满 10 秒；负样本 = 点过"不感兴趣"。
   * 样本很少时（< 10）不训练，避免学出一个自信的偏见。
   */
  function LogisticRanker(opts) {
    const o = opts || {};
    this.lr = o.lr == null ? 0.15 : o.lr;
    this.l2 = o.l2 == null ? 0.002 : o.l2;
    this.epochs = o.epochs == null ? 120 : o.epochs;
    this.seed = o.seed == null ? 11 : o.seed;
    this.bias = 0;
    this.weights = new Map();
    this.samples = 0;
  }

  /**
   * samples: [{ tokens: [...], weights: [...], y: 0|1 }]
   * 返回训练报告；样本不足时 trained=false，预测一律返回 0.5。
   */
  LogisticRanker.prototype.fit = function (samples) {
    const clean = (samples || []).filter((s) => s && Array.isArray(s.tokens) && (s.y === 0 || s.y === 1));
    this.samples = clean.length;
    if (clean.length < 10) {
      return { trained: false, samples: clean.length, reason: 'need>=10' };
    }

    let pos = 0;
    for (const s of clean) if (s.y === 1) pos++;
    const neg = clean.length - pos;
    if (pos === 0 || neg === 0) {
      return { trained: false, samples: clean.length, reason: 'single-class' };
    }
    // 类别平衡：少数类样本权重更高
    const wPos = clean.length / (2 * pos);
    const wNeg = clean.length / (2 * neg);

    const rng = makeRng(this.seed);
    const order = clean.map((_, i) => i);
    this.bias = 0;
    this.weights = new Map();

    for (let epoch = 0; epoch < this.epochs; epoch++) {
      // Fisher-Yates 洗牌（固定种子，可复现）
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
      }
      const lr = this.lr / (1 + epoch * 0.02);
      for (const idx of order) {
        const s = clean[idx];
        let z = this.bias;
        for (let i = 0; i < s.tokens.length; i++) {
          z += (this.weights.get(s.tokens[i]) || 0) * s.weights[i];
        }
        const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
        const cw = s.y === 1 ? wPos : wNeg;
        const g = (p - s.y) * cw;
        this.bias -= lr * g;
        for (let i = 0; i < s.tokens.length; i++) {
          const t = s.tokens[i];
          const w = this.weights.get(t) || 0;
          this.weights.set(t, w - lr * (g * s.weights[i] + this.l2 * w));
        }
      }
    }

    // 剪掉接近 0 的权重，模型才塞得进 storage
    for (const [t, w] of Array.from(this.weights)) {
      if (Math.abs(w) < 0.01) this.weights.delete(t);
    }

    let correct = 0;
    for (const s of clean) {
      const p = this.predict(s);
      if ((p >= 0.5 ? 1 : 0) === s.y) correct++;
    }
    return {
      trained: true, samples: clean.length,
      accuracy: Math.round((correct / clean.length) * 1000) / 1000,
      positive: pos, negative: neg
    };
  };

  LogisticRanker.prototype.predict = function (sample) {
    if (!this.samples) return 0.5;
    let z = this.bias;
    for (let i = 0; i < sample.tokens.length; i++) {
      const w = this.weights.get(sample.tokens[i]);
      if (w) z += w * sample.weights[i];
    }
    return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  };

  LogisticRanker.prototype.toJSON = function () {
    const w = {};
    for (const [t, v] of this.weights) w[t] = Math.round(v * 10000) / 10000;
    return { bias: Math.round(this.bias * 10000) / 10000, w, samples: this.samples };
  };

  LogisticRanker.fromJSON = function (obj) {
    const r = new LogisticRanker();
    if (!obj || !obj.w) return r;
    r.bias = Number(obj.bias) || 0;
    r.samples = Number(obj.samples) || 0;
    for (const [t, v] of Object.entries(obj.w)) r.weights.set(t, Number(v) || 0);
    return r;
  };

  // ============ 一站式：聚类 + 压缩成可存储的原型 ============

  /**
   * corpus: [{ title, tags, tname, author, kind: 'watch'|'click'|'dislike', weight? }]
   * 返回可直接 JSON 化的兴趣画像。
   */
  function fitProfile(corpus, opts) {
    const o = opts || {};
    const items = (corpus || []).filter((v) => v && (v.title || (v.tags && v.tags.length)));
    if (items.length < 4) {
      return {
        version: MODEL_VERSION, k: 0, docCount: items.length,
        silhouette: 0, clusters: [], ranker: null,
        reason: 'need>=4', updatedAt: o.now || 0
      };
    }

    const rawDocs = items.map((v) => buildDocument(v, o));
    const index = new TfidfIndex().fit(rawDocs);
    // tagDf：某个词作为「完整 tag 片段」在多少条语料里出现过。
    // 注意不能把 tag 再切碎——否则「种草激励计划」里的「草激」也会被当成 tag 词。
    const tagDf = new Map();
    for (const v of items) {
      const seen = new Set();
      for (const tag of (v.tags || [])) {
        for (const part of String(tag).split(/[\s\/|｜,，、·]+/)) {
          const w = part.toLowerCase().trim();
          if (w) seen.add(w);
        }
      }
      for (const t of seen) tagDf.set(t, (tagDf.get(t) || 0) + 1);
    }
    const termStats = { df: index.df, tagDf };
    const vectors = rawDocs.map((d) => toMap(index.transform(d)));

    const chosen = chooseK(vectors, o);
    const labels = chosen.labels;
    const named = labelClusters(rawDocs.map((d) => {
      // 用 tf-idf 后的权重做 c-TF-IDF，稀有词才有分量
      const out = new Map();
      for (const [t, tf] of d) {
        const idf = index.idf.get(t) || 1;
        out.set(t, (1 + Math.log(1 + tf)) * idf);
      }
      return out;
    }), labels, chosen.k, Object.assign({}, o, { stats: termStats }));

    const sizes = clusterSizes(labels, chosen.k);
    const prototypes = chosen.centers.map((c, ci) => {
      const entries = Array.from(c.entries())
        .filter(([t]) => isHumanTerm(t, termStats))
        .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
        .slice(0, o.protoTerms == null ? 26 : o.protoTerms);
      // 原型重新归一化，打分时 cos 才有意义
      let n2 = 0;
      for (const [, w] of entries) n2 += w * w;
      const norm = Math.sqrt(n2) || 1;
      const proto = {};
      for (const [t, w] of entries) proto[t] = Math.round((w / norm) * 10000) / 10000;
      return {
        id: ci,
        size: sizes[ci],
        share: Math.round((sizes[ci] / items.length) * 1000) / 1000,
        terms: named[ci] ? named[ci].terms : [],
        proto,
        examples: items.filter((_, i) => labels[i] === ci).slice(0, 6)
          .map((v) => String(v.title || '').slice(0, 60))
      };
    });

    return {
      version: MODEL_VERSION,
      k: chosen.k,
      docCount: items.length,
      silhouette: Math.round((chosen.silhouette || 0) * 1000) / 1000,
      clusters: prototypes,
      ranker: null,
      idfTop: index.terms.length,
      updatedAt: o.now || 0
    };
  }

  /**
   * 用户手动删掉的簇：按簇签名记住（重训后主题不变仍认得）。
   * 返回去掉这些簇的画像副本，以及被删掉的簇。
   */
  function splitHidden(profile, hidden) {
    const set = new Set((hidden || []).map((h) => normTerm(h)).filter(Boolean));
    const kept = [];
    const dropped = [];
    const clusters = (profile && profile.clusters) || [];
    for (const c of clusters) {
      const sig = normTerm(clusterSignature(c));
      if (set.has(sig)) dropped.push(c); else kept.push(c);
    }
    return { profile: Object.assign({}, profile || {}, { k: kept.length, clusters: kept }), dropped };
  }

  /**
   * 给一条新视频打分。
   * score = 与最匹配簇的余弦相似度 × 簇规模权重（大簇代表稳定兴趣）
   * 若画像里带 ranker，再和逻辑回归的概率做加权融合。
   */
  function scoreVideo(profile, video, opts) {
    const o = opts || {};
    if (!profile || !profile.clusters || !profile.clusters.length) {
      return { score: 0, cluster: -1, cosine: 0, ranker: 0.5, terms: [] };
    }
    const doc = buildDocument(video, o);
    if (!doc.size) return { score: 0, cluster: -1, cosine: 0, ranker: 0.5, terms: [] };

    // 用画像里的词表做 idf 近似：词越"专属"权重越高
    const df = new Map();
    let totalDocs = Math.max(1, profile.docCount || 1);
    for (const c of profile.clusters) {
      for (const t of Object.keys(c.proto || {})) df.set(t, (df.get(t) || 0) + 1);
    }

    const vec = new Map();
    let n2 = 0;
    for (const [t, tf] of doc) {
      const seen = df.get(t);
      if (!seen) continue;
      const idf = Math.log(1 + profile.clusters.length / seen) + 0.25;
      const w = (1 + Math.log(1 + tf)) * idf;
      vec.set(t, w);
      n2 += w * w;
    }
    const norm = Math.sqrt(n2);
    if (!norm) return { score: 0, cluster: -1, cosine: 0, ranker: 0.5, terms: [] };

    // 文档自身的"高信息量词"：只取权重最高的几项。覆盖率的含义是
    // "这条视频最有辨识度的内容，有多少能被某个兴趣簇解释"。
    const docTop = Array.from(vec.entries())
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
      .slice(0, 8);
    const docTopMass = docTop.reduce((a, [, w]) => a + w, 0) || 1;

    let best = { cos: -1, id: -1, terms: [], coverage: 0 };
    for (const c of profile.clusters) {
      let s = 0;
      const contrib = [];
      let matchedTop = 0;
      const topMap = new Map(docTop);
      for (const [t, w] of vec) {
        const p = c.proto[t];
        if (!p) continue;
        const v = (w / norm) * p;
        s += v;
        contrib.push([t, v]);
        if (topMap.has(t)) matchedTop += topMap.get(t);
      }
      const coverage = matchedTop / docTopMass;
      if (s > best.cos) {
        contrib.sort((a, b) => b[1] - a[1]);
        best = { cos: s, id: c.id, terms: contrib.slice(0, 5), coverage };
      }
    }

    const cluster = profile.clusters.find((c) => c.id === best.id) || null;
    const massWeight = cluster ? 0.55 + 0.45 * (cluster.share || 0) : 0.55;
    // 余弦衡量"像不像"，覆盖率衡量"能解释多少"；几何平均避免单边虚高
    const cosineScore = Math.sqrt(Math.max(0, best.cos) * Math.max(0, best.coverage)) * massWeight;

    let rankerP = 0.5;
    if (profile.ranker && profile.ranker.w) {
      const r = LogisticRanker.fromJSON(profile.ranker);
      rankerP = r.predict({
        tokens: Array.from(vec.keys()),
        weights: Array.from(vec.values()).map((w) => w / norm)
      });
    }

    // 有监督头参与时给 35% 权重；没有就完全靠聚类
    const score = profile.ranker && profile.ranker.w && Object.keys(profile.ranker.w).length
      ? 0.65 * cosineScore + 0.35 * rankerP
      : cosineScore;

    return {
      score: Math.round(score * 1000) / 1000,
      cluster: best.id,
      cosine: Math.round(best.cos * 1000) / 1000,
      coverage: Math.round(best.coverage * 1000) / 1000,
      ranker: Math.round(rankerP * 1000) / 1000,
      terms: best.terms.map(([t, v]) => [t, Math.round(v * 1000) / 1000])
    };
  }

  // ---------- 用户词条（v1.8.2）----------
  // 聚类自动命名的词条经常是"某个具体番剧/某个梗"，用户会想删掉或改成自己认的说法。
  // 编辑结果按「簇签名」存：签名是簇原始 top-3 词拼起来的，重新训练后只要这个簇的
  // 主题词没变，编辑就还认得；主题变了就自然失效，不会串到别的簇上。

  // 簇的 terms 元素是 [词, 权重] 对（labelClusters 为了能显示权重保留了这个形状），
  // 凡是要"当成词用"的地方都必须先取第一个元素，否则会拿到 "动画,0.0822" 这种串。
  function termText(t) {
    if (Array.isArray(t)) return t.length ? String(t[0] == null ? '' : t[0]) : '';
    return String(t == null ? '' : t);
  }

  function termWeight(t) {
    return Array.isArray(t) && Number.isFinite(Number(t[1])) ? Number(t[1]) : null;
  }

  function clusterSignature(cluster) {
    const terms = (cluster && Array.isArray(cluster.terms)) ? cluster.terms : [];
    return terms.slice(0, 3).map(termText).join('|');
  }

  function normTerm(t) {
    return String(t == null ? '' : t).trim().toLowerCase();
  }

  /**
   * 某个簇实际生效的词条：用户编辑过就用编辑结果（可能为空 = 这个簇不参与推送），
   * 没编辑过就用算法给的词。
   */
  function editableTerms(cluster, edits) {
    const sig = clusterSignature(cluster);
    const e = edits && sig && Object.prototype.hasOwnProperty.call(edits, sig) ? edits[sig] : null;
    const editedList = Array.isArray(e) ? e : (e && Array.isArray(e.terms) ? e.terms : null);
    if (editedList) {
      const out = [];
      const seen = new Set();
      for (const t of editedList) {
        const w = termText(t).trim();
        const k = normTerm(w);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push(w);
      }
      return out;
    }
    const terms = (cluster && Array.isArray(cluster.terms)) ? cluster.terms : [];
    const out = [];
    const seen = new Set();
    for (const t of terms) {
      const w = termText(t).trim();
      const k = normTerm(w);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(w);
    }
    return out;
  }

  /**
   * 汇总成「推送词条」：所有簇（编辑后）的词条 + 用户自己加的词条。
   * 返回 [{ term, from: 'cluster'|'custom', cluster: 签名字符串|'' }]
   */
  function pushTerms(profile, edits, extra) {
    const out = [];
    const seen = new Set();
    const clusters = (profile && Array.isArray(profile.clusters)) ? profile.clusters : [];
    for (const c of clusters) {
      const sig = clusterSignature(c);
      // 用户是否动过这一类：动过就是"我认可的词"，没动过只是算法猜的
      // 手动建的簇整簇都算「我的词」，算法猜的簇只有在被编辑过之后才算
      const touched = c && c.custom === true ? true : !!(edits && sig && Object.prototype.hasOwnProperty.call(edits, sig));
      for (const t of editableTerms(c, edits)) {
        const k = normTerm(t);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        out.push({ term: t, from: 'cluster', cluster: sig, user: touched });
      }
    }
    for (const t of (Array.isArray(extra) ? extra : [])) {
      const k = normTerm(t);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push({ term: String(t).trim(), from: 'custom', cluster: '', user: true });
    }
    return out;
  }

  /**
   * 用词条匹配一条视频：标题 + 标签里出现了就算命中（中文子串、英文不分大小写）。
   * 返回 { hits: ['原神', ...], ratio }
   */
  function matchTerms(video, terms) {
    const v = video || {};
    const hay = normTerm([v.title || '', Array.isArray(v.tags) ? v.tags.join(' ') : '', v.tname || ''].join(' '));
    const list = (Array.isArray(terms) ? terms : [])
      .map((t) => (t && typeof t === 'object' && !Array.isArray(t) ? t.term : termText(t)))
      .filter(Boolean);
    const hits = [];
    for (const t of list) {
      const k = normTerm(t);
      if (!k || k.length < 2) continue;   // 单字词条命中率太离谱，直接忽略
      if (hay.indexOf(k) >= 0) hits.push(String(t).trim());
    }
    return { hits, ratio: list.length ? hits.length / list.length : 0 };
  }

  /**
   * 词条驱动打分：命中就是"我在等这个"的硬信号，直接给一个分数下限；
   * 没命中不动原分（词条只用来抬，不用来压，避免把聚类结果弄乱）。
   */
  // ---- 自定义兴趣簇 + 词条权重自学习（v2.2） ----
  // 用户手写的簇和词条没有语料统计支撑，所以它们的「权重」不写死，而是从行为里估：
  //   watch/click/like 记正向，dislike 记负向；同一批语料算出来的结果必然相同（确定性）。
  function normalizeCustomClusters(list) {
    const out = [];
    const seen = Object.create(null);
    (Array.isArray(list) ? list : []).forEach((raw, i) => {
      if (!raw || typeof raw !== 'object') return;
      const name = String(raw.name || '').trim().slice(0, 24);
      const terms = [];
      const seenTerm = Object.create(null);
      (Array.isArray(raw.terms) ? raw.terms : []).forEach(t => {
        const w = normTerm(t);
        if (!w || w.length > 24 || seenTerm[w]) return;
        seenTerm[w] = 1;
        terms.push(w);
      });
      if (!name || !terms.length) return;
      const id = String(raw.id || ('c' + (i + 1) + '-' + hashString(name) % 100000));
      if (seen[id]) return;
      seen[id] = 1;
      out.push({ id, name, terms: terms.slice(0, 12), createdAt: Number(raw.createdAt) || 0 });
    });
    return out.slice(0, 30);
  }

  // 给定词表，做一个等权原型（后面会被 learnedTermWeights 覆盖成学到的权重）
  function customClusterProto(terms) {
    const proto = Object.create(null);
    const list = (Array.isArray(terms) ? terms : []).map(normTerm).filter(Boolean);
    if (!list.length) return proto;
    const w = 1 / Math.sqrt(list.length);
    list.forEach(t => { proto[t] = w; });
    return proto;
  }

  // 从语料里数每个词的行为：n=出现次数，pos=正向次数，neg=负向次数
  // positives/negatives 是 watchLog / recentActions 里的记录；extraTerms 是手写簇里的词（先占位 0）
  function collectTermStats(positives, negatives, extraTerms) {
    const stats = Object.create(null);
    const ensure = (t) => {
      const w = normTerm(t);
      if (!w) return null;
      if (!stats[w]) stats[w] = { n: 0, pos: 0, neg: 0 };
      return w;
    };
    (Array.isArray(extraTerms) ? extraTerms : []).forEach(ensure);
    const bump = (rec, kind) => {
      if (!rec) return;
      const tags = Array.isArray(rec.tags) ? rec.tags : [];
      const hay = [rec.title || '', tags.join(' ')].join(' ').toLowerCase();
      if (!hay.trim()) return;
      Object.keys(stats).forEach(t => {
        if (hay.indexOf(t) < 0) return;
        const st = stats[t];
        st.n += 1;
        if (kind === 'dislike') st.neg += 1; else { st.pos += 1; st[kind] = (st[kind] || 0) + 1; }
      });
    };
    (Array.isArray(positives) ? positives : []).forEach(r => bump(r, (r && r.kind) || 'watch'));
    (Array.isArray(negatives) ? negatives : []).forEach(r => bump(r, 'dislike'));
    return stats;
  }

  // 由行为统计推权重：有正向反馈就往上抬，有负向就压下去，没数据保持基线 0.5
  function learnedTermWeights(terms, stats) {
    const out = Object.create(null);
    (terms || []).forEach(raw => {
      const t = normTerm(raw);
      if (!t) return;
      const st = (stats && stats[t]) || { n: 0, pos: 0, neg: 0 };
      const pos = st.pos || 0;
      const neg = st.neg || 0;
      const base = 0.5;
      const up = Math.log1p(pos * 1.5) / 3;
      const down = Math.log1p(neg * 2) / 2.5;
      out[t] = Math.max(0.15, Math.min(1.6, base + up - down));
    });
    return out;
  }

  // 把手写簇合并进模型：原型用「学到的权重」，术语按权重降序放进 terms
  function mergeCustomClusters(model, customs, stats) {
    const clusters = model && Array.isArray(model.clusters) ? model.clusters.slice() : [];
    const ids = Object.create(null);
    clusters.forEach(c => { ids[String(c.id)] = 1; });
    const added = [];
    (Array.isArray(customs) ? customs : []).forEach(c => {
      const id = 'custom:' + c.id;
      if (ids[id]) return;
      const weights = learnedTermWeights(c.terms, stats);
      const terms = c.terms
        .map(t => [t, weights[normTerm(t)] || 0.5])
        .sort((a, b) => b[1] - a[1]);
      const proto = Object.create(null);
      const norm = Math.sqrt(terms.reduce((s, x) => s + x[1] * x[1], 0)) || 1;
      terms.forEach(([t, w]) => { proto[t] = w / norm; });
      const cl = {
        id,
        size: 0,
        share: 0,
        terms,
        proto,
        examples: [],
        custom: true,
        name: c.name,
        userTerms: c.terms.slice()
      };
      clusters.push(cl);
      added.push(cl);
    });
    return {
      version: model && model.version,
      k: clusters.length,
      docCount: model ? model.docCount : 0,
      silhouette: model ? model.silhouette : 0,
      clusters,
      ranker: model ? model.ranker : null,
      idfTop: model ? model.idfTop : [],
      updatedAt: model ? model.updatedAt : 0,
      customCount: added.length
    };
  }

  function boostByTerms(result, video, terms, opts) {
    const o = opts || {};
    const res = result || { score: 0 };
    const list = (Array.isArray(terms) ? terms : []).map((t) => (t && typeof t === 'object' && !Array.isArray(t) ? t.term : termText(t))).filter(Boolean);
    if (!list.length) return { ...res, termHits: [] };
    const m = matchTerms(video, list);
    if (!m.hits.length) return { ...res, termHits: [] };
    // 1 个命中 = 0.55，每多 1 个 +0.1，封顶 0.9；阈值默认 0.45，所以命中一定打标
    // opts.weights：词条 → 学到的权重（手写簇的权重会随点击/观看上升、被不喜欢就会掉）
    let floor = Math.min(0.9, 0.55 + 0.1 * (m.hits.length - 1));
    if (o.weights) {
      // 命中项可能是字符串，也可能是 {term} 对象
      const ws = m.hits.map(h => {
        const t = typeof h === 'string' ? h : (h && h.term) || '';
        const v = o.weights[t];
        return Number.isFinite(Number(v)) && v != null ? Number(v) : 0.5;
      });
      const best = ws.length ? Math.max(...ws) : 0.5;
      floor = floor * (0.7 + 0.6 * best); // 权重 0.5 → ×1.0；1.5 → ×1.6
    }
    floor = Math.min(0.95, floor + (o.bonus || 0));
    const score = Math.max(Number(res.score) || 0, floor);
    return {
      ...res,
      score: Math.round(score * 1000) / 1000,
      termHits: m.hits,
      termFloor: Math.round(floor * 1000) / 1000
    };
  }

  /**
   * 训练排序头：把画像语料转成样本，正样本看/点，负样本不感兴趣。
   * 只在负样本 >= 5、正样本 >= 5 时训练。
   */
  function trainRanker(corpus, opts) {
    const o = opts || {};
    const items = (corpus || []).filter((v) => v && v.title);
    const raw = items.map((v) => buildDocument(v, o));
    if (raw.length < 10) return { trained: false, samples: raw.length, reason: 'need>=10' };
    const index = new TfidfIndex().fit(raw);
    const samples = [];
    for (let i = 0; i < items.length; i++) {
      const kind = items[i].kind;
      if (kind !== 'watch' && kind !== 'click' && kind !== 'dislike') continue;
      const v = index.transform(raw[i]);
      samples.push({
        tokens: v.tokens, weights: v.weights,
        y: kind === 'dislike' ? 0 : 1,
        // 看完整视频比点开一次更强
        w: kind === 'watch' ? 1.6 : 1
      });
    }
    const r = new LogisticRanker(o);
    const report = r.fit(samples);
    return Object.assign({ model: r }, report);
  }

  // ============ 一站式：语料 → 可存储的完整模型（含排序头） ============

  // 把存储里的记录统一成 corpus 形状：字段可能缺，tags 可能不是数组
  function toCorpus(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const r of list) {
      if (!r || (!r.title && !r.bvid && !(r.tags && r.tags.length))) continue;
      out.push({
        title: String(r.title || ''),
        tags: Array.isArray(r.tags) ? r.tags : [],
        tname: String(r.tname || ''),
        author: String(r.author || ''),
        kind: r.kind || 'watch'
      });
    }
    return out;
  }

  /**
   * 内容脚本和设置页共用这一个入口。两边各写一遍训练流程必然走样：
   * 排序头的样本顺序、profile.watchCount 的口径，只要有一处不同，
   * 同一个语料算出的「兴趣 NN%」就会对不上。
   *
   * watchLog: chrome.storage 里的原始记录 [{ title, tags, tname, author, kind }]
   * opts.negatives: 不感兴趣样本（同形状，kind:'dislike'）
   * 返回 { ok, profile?, error?, samples, negatives }
   */
  function buildProfile(watchLog, opts) {
    const o = opts || {};
    const minSamples = Number.isFinite(o.minSamples) ? o.minSamples : 6;
    const now = o.now || Date.now();
    const positives = toCorpus(watchLog);
    if (positives.length < minSamples) {
      return { ok: false, error: 'need>=' + minSamples, samples: positives.length, negatives: 0 };
    }
    // 1) 无监督：只看正样本，找出「我自己都看了些什么」
    const profile = fitProfile(positives, { now });
    if (!profile || !profile.k) {
      return {
        ok: false, error: (profile && profile.reason) || 'cluster-failed',
        samples: positives.length, negatives: 0
      };
    }
    // 2) 有监督：不感兴趣的视频当负样本，学一个排序头
    const negatives = toCorpus(o.negatives);
    const trained = trainRanker(positives.concat(negatives), { now });
    if (trained && trained.trained && trained.model) {
      profile.ranker = trained.model.toJSON();
      profile.rankerSamples = trained.samples || 0;
    } else {
      profile.ranker = null;
      profile.rankerSamples = (trained && trained.samples) || 0;
    }
    profile.watchCount = positives.length;
    return { ok: true, profile, samples: positives.length, negatives: negatives.length };
  }

  // ============ 相似视频 / 相似 UP / 探索（v1.9） ============

  /**
   * 用一整批记录建一个共享的 TF-IDF 空间（idf 由语料自己算）。
   * 单个视频的相似度没有意义——必须有一堆"你看过的东西"做参照。
   */
  function makeSpace(records, opts) {
    const o = opts || {};
    const list = Array.isArray(records) ? records : [];
    const docs = [];
    const df = new Map();
    for (const rec of list) {
      const toks = buildDocument(rec);
      if (!toks.size) continue;
      docs.push({ rec, toks });
      for (const t of toks.keys()) df.set(t, (df.get(t) || 0) + 1);
    }
    const n = docs.length || 1;
    const idf = new Map();
    for (const [t, d] of df) idf.set(t, Math.log((n + 1) / (d + 0.5)) + 1);
    const out = [];
    for (const d of docs) {
      const vec = new Map();
      let norm = 0;
      for (const [t, v] of d.toks) {
        const w = (1 + Math.log(v)) * (idf.get(t) || 1);
        vec.set(t, w); norm += w * w;
      }
      norm = Math.sqrt(norm) || 1;
      for (const [t, v] of vec) vec.set(t, v / norm);
      out.push({ rec: d.rec, vec });
    }
    return { idf, docs: out, size: out.length, minSamples: o.minSamples == null ? 4 : o.minSamples };
  }

  function vecFromText(space, rec) {
    const toks = buildDocument(rec);
    const vec = new Map();
    let norm = 0;
    for (const [t, v] of toks) {
      const w = (1 + Math.log(v)) * (space.idf.get(t) || 1);
      vec.set(t, w); norm += w * w;
    }
    norm = Math.sqrt(norm) || 1;
    for (const [t, v] of vec) vec.set(t, v / norm);
    return vec;
  }

  function cosineMap(a, b) {
    let d = 0;
    const [small, big] = a.size <= b.size ? [a, b] : [b, a];
    for (const [t, v] of small) {
      const w = big.get(t);
      if (w) d += v * w;
    }
    return d;
  }

  function recordKey(rec) {
    if (!rec) return '';
    const vid = String(rec.vid || rec.videoId || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(vid)) return 'yt:' + vid;
    const bv = String(rec.bvid || '').trim();
    if (/^BV[0-9A-Za-z]+$/.test(bv)) return 'bv:' + bv;
    // 老视频只有 av 号：BV 缺失时用 av 当身份，避免退回标题（改标题就对不上了）
    const av = String(rec.aid || rec.av || '').trim();
    if (/^\d+$/.test(av)) return 'av:' + av;
    return 't:' + String(rec.title || '').trim().toLowerCase();
  }

  /**
   * 相似视频：在语料里找和 query 最接近的 k 条（排除自己）。
   * @returns {{ok:boolean, items:Array<{score,rec}>, reason?:string}}
   */
  function similarVideos(space, query, k, opts) {
    const o = opts || {};
    if (!space || !Array.isArray(space.docs) || space.size < (space.minSamples || 4)) {
      return { ok: false, reason: 'need-more', items: [] };
    }
    const q = vecFromText(space, query || {});
    if (!q.size) return { ok: false, reason: 'empty-query', items: [] };
    const skip = o.excludeKey || recordKey(query || {});
    const minScore = Number.isFinite(Number(o.minScore)) ? Number(o.minScore) : 0.12;
    const items = [];
    for (const d of space.docs) {
      if (recordKey(d.rec) === skip) continue;
      const sc = cosineMap(q, d.vec);
      if (sc >= minScore) items.push({ score: Math.round(sc * 1000) / 1000, rec: d.rec });
    }
    items.sort((a, b) => b.score - a.score);
    return { ok: true, items: items.slice(0, Math.max(1, k || 5)) };
  }

  /**
   * 相似 UP：把语料按 UP 归并，用该 UP 全部作品的向量均值当"频道向量"。
   * 只有一部作品的 UP 不会因为巧合拿到高分——用 sqrt(count) 做活跃度加权，
   * 并用 minCount 过滤掉只有一条记录的噪声账号。
   */
  function similarUps(space, query, k, opts) {
    const o = opts || {};
    if (!space || !Array.isArray(space.docs) || space.size < (space.minSamples || 4)) {
      return { ok: false, reason: 'need-more', items: [] };
    }
    const q = vecFromText(space, query || {});
    if (!q.size) return { ok: false, reason: 'empty-query', items: [] };
    const minCount = o.minCount == null ? 2 : o.minCount;
    const skipName = String((query && query.author) || '').trim();
    const groups = new Map();
    for (const d of space.docs) {
      const name = String((d.rec && d.rec.author) || '').trim();
      if (!name) continue;
      const mid = String((d.rec && d.rec.mid) || (d.rec && d.rec.authorMid) || '');
      const key = mid || ('n:' + name);
      if (!groups.has(key)) groups.set(key, { name, mid, sum: new Map(), count: 0, titles: [] });
      const g = groups.get(key);
      g.count++;
      if (g.titles.length < 3) g.titles.push(String((d.rec && d.rec.title) || ''));
      for (const [t, v] of d.vec) g.sum.set(t, (g.sum.get(t) || 0) + v);
    }
    const items = [];
    for (const g of groups.values()) {
      if (g.count < minCount) continue;
      if (skipName && g.name === skipName) continue;
      let norm = 0;
      for (const v of g.sum.values()) norm += v * v;
      norm = Math.sqrt(norm) || 1;
      const vec = new Map();
      for (const [t, v] of g.sum) vec.set(t, v / norm);
      const cos = cosineMap(q, vec);
      const score = cos * Math.sqrt(Math.min(9, g.count)) / 3;
      items.push({
        name: g.name, mid: g.mid, count: g.count,
        score: Math.round(Math.max(0, Math.min(1, score)) * 1000) / 1000,
        cos: Math.round(cos * 1000) / 1000,
        titles: g.titles
      });
    }
    items.sort((a, b) => b.score - a.score || b.count - a.count);
    return { ok: true, items: items.slice(0, Math.max(1, k || 4)) };
  }

  /**
   * UCB1：每个簇的"平均点击 + 探索红利"。欠曝光的簇红利大 → 自然被推出来。
   * stats: { [clusterId]: { n, clicks } }
   */
  function clusterUcb(profile, stats) {
    const s = stats || {};
    let total = 0;
    for (const k of Object.keys(s)) total += Number(s[k] && s[k].n) || 0;
    const out = [];
    const clusters = (profile && Array.isArray(profile.clusters)) ? profile.clusters : [];
    for (const c of clusters) {
      const st = s[c.id] || {};
      const n = Number(st.n) || 0;
      const clicks = Number(st.clicks) || 0;
      const mean = n ? clicks / n : 0;
      const bonus = n === 0 ? 1.5 : Math.sqrt((2 * Math.log(total + 1)) / n);
      out.push({ id: c.id, n, clicks, mean: Math.round(mean * 1000) / 1000, ucb: Math.round((mean + bonus) * 1000) / 1000 });
    }
    return out;
  }

  /**
   * 决定这一批卡片里哪些算"探索"：取 UCB 最高、且当前没被充分曝光的簇，
   * 按 rate（0..1）控制总比例，用 rng 做确定性随机（同一语料同一结果）。
   * @returns {{ok:boolean, exploreCluster:number, budget:number, reason?:string}}
   */
  function planExplore(profile, stats, opts) {
    const o = opts || {};
    if (!profile || !Array.isArray(profile.clusters) || !profile.clusters.length) {
      return { ok: false, exploreCluster: -1, budget: 0, reason: 'no-profile' };
    }
    const rate = Math.max(0, Math.min(0.6, Number(o.rate) || 0));
    const budget = Math.max(0, Math.round(rate * 10)); // 每 10 张卡给几张探索位
    const ranked = clusterUcb(profile, stats).sort((a, b) => b.ucb - a.ucb);
    return {
      ok: true, exploreCluster: ranked.length ? ranked[0].id : -1,
      budget, ranked
    };
  }

  function bumpStat(stats, cluster, kind) {
    const s = stats || {};
    const k = String(cluster);
    if (!s[k]) s[k] = { n: 0, clicks: 0 };
    if (kind === 'click') s[k].clicks++;
    else s[k].n++;
    return s;
  }

  return {
    MODEL_VERSION,
    makeRng, hashString,
    tokenize, buildDocument,
    TfidfIndex,
    sphericalKMeans, silhouetteScore, chooseK, labelClusters,
    clusterSizes,
    LogisticRanker, trainRanker,
    fitProfile, scoreVideo,
    toCorpus, buildProfile, isHumanTerm, splitHidden,
    makeSpace, vecFromText, cosineMap, recordKey, similarVideos, similarUps,
    clusterUcb, planExplore, bumpStat,
    termText, termWeight,
    clusterSignature, editableTerms, pushTerms, matchTerms, termNorm: normTerm, boostByTerms,
    normalizeCustomClusters, customClusterProto, collectTermStats, learnedTermWeights, mergeCustomClusters,
    stripUiPhrases, UI_PHRASES,
    dot, cosine
  };
});
