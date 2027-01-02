// YouTube 优化助手 - 单元测试（Node vm + 假 DOM）
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const pluginDir = path.join(__dirname, '..');
const code = fs.readFileSync(path.join(pluginDir, 'content.js'), 'utf8');
const optionsCode = fs.readFileSync(path.join(pluginDir, 'options.js'), 'utf8');

let passed = 0;
let failed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    failed++;
    process.exitCode = 1;
    console.error('  ✗ ' + name + ' → ' + e.message);
  }
}
const assert = require('assert');
const tick = (ms) => new Promise(r => setTimeout(r, ms || 20));

// ---------------- 假 DOM ----------------
function makeEl(opts) {
  opts = opts || {};
  const el = {
    tagName: (opts.tag || 'div').toUpperCase(),
    id: opts.id || '',
    className: opts.className || '',
    style: {},
    attributes: Object.assign({}, opts.attributes || {}),
    children: [],
    parentElement: opts.parent || null,
    isConnected: opts.connected !== false,
    textContent: opts.text || '',
    innerHTML: '',
    title: opts.title || '',
    classList: {
      add(c) { el.className = (el.className + ' ' + c).trim(); },
      remove(c) { el.className = el.className.split(/\s+/).filter(x => x !== c).join(' '); },
      contains(c) { return el.className.split(/\s+/).includes(c); },
      toggle(c, force) {
        const has = el.className.split(/\s+/).includes(c);
        const want = force === undefined ? !has : !!force;
        if (want && !has) el.className = (el.className + ' ' + c).trim();
        if (!want && has) el.className = el.className.split(/\s+/).filter(x => x && x !== c).join(' ');
        return want;
      }
    },
    setAttribute(k, v) { el.attributes[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(el.attributes, k) ? el.attributes[k] : null; },
    removeAttribute(k) { delete el.attributes[k]; },
    appendChild(c) { el.children.push(c); c.parentElement = el; return c; },
    remove() { el.isConnected = false; },
    addEventListener() {},
    removeEventListener() {},
    querySelector(sel) {
      if (opts.queryFn) return opts.queryFn(sel);
      // 通用桩：设置页里的 chip.querySelector('.x') 这类调用要能拿到元素
      if (!el._q) el._q = {};
      if (!el._q[sel]) el._q[sel] = makeEl({});
      return el._q[sel];
    },
    querySelectorAll() { return []; },
    closest(sel) { return opts.closestFn ? opts.closestFn(sel) : null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 320, height: 180, right: 320, bottom: 180 }; }
  };
  return el;
}

function makeCard(o) {
  o = o || {};
  const titleEl = makeEl({ tag: 'a', id: 'video-title', text: o.title || '', attributes: { title: o.title || '' } });
  const chanEl = makeEl({
    tag: 'a', text: o.channel || '',
    attributes: { href: o.channelHref || ('/@' + (o.handle || 'someone')) }
  });
  const link = makeEl({ tag: 'a', attributes: { href: o.href || '/watch?v=abc123' } });
  const card = makeEl({
    tag: o.tag || 'ytd-rich-item-renderer',
    connected: o.connected !== false,
    queryFn: (sel) => {
      if (sel.includes('#video-title')) return titleEl;
      if (sel.includes('ytd-channel-name') || sel.includes('#channel-name')) return chanEl;
      if (sel.includes('/watch?v=')) return link;
      if (sel.includes('ytopt-badge')) return null;
      return null;
    },
    closestFn: (sel) => (sel.includes('#secondary') && o.inSecondary ? makeEl({ id: 'secondary' }) : null)
  });
  return { card, titleEl, chanEl, link };
}

// ---------------- content.js 运行环境 ----------------
function makeEnv(settings, pathname) {
  const messages = [];
  const docListeners = {};
  const document = {
    readyState: 'complete',
    body: makeEl({ tag: 'body' }),
    documentElement: makeEl({ tag: 'html' }),
    addEventListener(t, f) { (docListeners[t] = docListeners[t] || []).push(f); },
    removeEventListener() {},
    createElement(tag) { return makeEl({ tag }); },
    createTextNode(text) { return { nodeType: 3, textContent: String(text == null ? '' : text) }; },
    getElementById() { return null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    title: 'YouTube'
  };
  const windowObj = { addEventListener() {}, removeEventListener() {} };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    window: windowObj,
    document,
    location: { href: 'https://www.youtube.com' + (pathname || '/'), pathname: pathname || '/', search: '' },
    navigator: { language: 'zh-CN', userAgent: 'node' },
    setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    chrome: {
      runtime: {
        lastError: null,
        sendMessage(msg) {
          messages.push(msg);
          if (msg && msg.type === 'getSettings') {
            return Promise.resolve({ ok: true, settings: JSON.parse(JSON.stringify(settings)) });
          }
          return Promise.resolve({ ok: true });
        }
      },
      storage: { onChanged: { addListener() {} } }
    },
    Map, Set, WeakSet, JSON, Math, Date, Number, String, Object, Array, RegExp, Promise, Error
  };
  sandbox.window.document = document;
  sandbox.window.location = sandbox.location;
  vm.createContext(sandbox);
  const i18nCode = fs.readFileSync(path.join(pluginDir, 'i18n.js'), 'utf8');
  vm.runInContext(i18nCode, sandbox);
  return { sandbox, messages, document, settings };
}

function baseSettings(over) {
  return Object.assign({
    enabled: true,
    titleBlockKeywords: [],
    blockChannels: [],
    disTags: [],
    favTags: [],
    favWeights: {},
    dislikeSuppress: true,
    dislikeTopics: {},
    dislikeChannels: {},
    dislikeTags: {},
    dislikedTitles: [],
    suggestedKeywords: [],
    recentActions: [],
    deletedDislikeWords: {},
    hideRelated: true,
    markFav: true
  }, over || {});
}

(async function main() {
  console.log('YouTube 优化助手 - 单元测试');

  // ---------- 1. 标题关键词 ----------
  {
    const env = makeEnv(baseSettings({ titleBlockKeywords: ['剧透', 'Reaction'] }));
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    check('标题关键词命中（不区分大小写）', () => {
      assert.ok(I.matchTitleKeywords({ title: '这期给你们 reaction 一下' }));
      assert.strictEqual(I.matchTitleKeywords({ title: '正常视频标题' }), null);
    });

    check('全角/空格差异也能命中', () => {
      assert.ok(I.matchTitleKeywords({ title: 'ＲＥＡＣＴＩＯＮ 合集' }));
    });
  }

  // ---------- 2. 频道匹配 ----------
  {
    const env = makeEnv(baseSettings({ blockChannels: ['@BadChannel', '某UP主', 'UCabcdefghijklmnopqrstuv'] }));
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    check('按频道名精确匹配', () => {
      assert.ok(I.matchChannels({ channel: '某UP主' }));
      assert.strictEqual(I.matchChannels({ channel: '某UP主的日常' }), null);
    });
    check('按 @handle 匹配（大小写和 @ 都归一）', () => {
      assert.ok(I.matchChannels({ channel: 'x', handle: '@badchannel' }));
    });
    check('按 UC 频道 ID 匹配', () => {
      assert.ok(I.matchChannels({ channel: 'x', channelId: 'UCabcdefghijklmnopqrstuv' }));
    });
  }

  // ---------- 3. 喜欢权重 ----------
  {
    const env = makeEnv(baseSettings({
      favTags: ['动画', '音乐'],
      favWeights: { '动画': 9, '音乐': 3 }
    }));
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    check('喜欢标签按权重取最高（≥4 才算保护）', () => {
      const r = I.favMatch({ title: '动画 音乐 合集', channel: '' });
      assert.strictEqual(r.weight, 9, JSON.stringify(r));
      // 音乐权重 3 < 4，不参与保护，所以只有「动画」进 tags
      assert.strictEqual(r.tags.slice().sort().join(','), '动画', JSON.stringify(r.tags));
    });
    check('权重 3 的标签不参与保护', () => {
      const r = I.favMatch({ title: '音乐 现场', channel: '' });
      assert.strictEqual(r.weight, 0, JSON.stringify(r));
    });
  }

  // ---------- 4. 主题词权重 vs 喜欢权重 ----------
  {
    const s = baseSettings({
      favTags: ['动画'], favWeights: { '动画': 10 },
      dislikeTopics: { '直播回放': 14, '科普': 6, '抽象': 10 }
    });
    const env = makeEnv(s);
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    check('主题词权重 14 > 喜欢 10：隐藏', () => {
      const c = makeCard({ title: '直播回放 动画 第三期' });
      I.processCard(c.card);
      assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), 'topic', String(c.card.getAttribute('data-ytopt-hidden')));
    });
    check('主题词权重 6 < 喜欢 10：保留', () => {
      const c = makeCard({ title: '科普 动画 小知识' });
      I.processCard(c.card);
      assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), null);
    });
    check('权重相等（10 = 10）：保留，不误杀', () => {
      const c = makeCard({ title: '抽象 动画 整活' });
      I.processCard(c.card);
      assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), null);
    });
    check('权重 2 的主题词不触发隐藏（要点两次）', () => {
      const c = makeCard({ title: '某个 冷门词 视频' });
      const S = I.getSettings();
      S.dislikeTopics['冷门词'] = 2;
      I.processCard(c.card);
      assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), null);
    });
  }

  // ---------- 5. 标题关键词 vs 喜欢权重 ≥7 ----------
  {
    const make = (weight) => {
      const env = makeEnv(baseSettings({
        titleBlockKeywords: ['剧透'],
        favTags: ['动画'], favWeights: { '动画': weight }
      }));
      vm.runInContext(code, env.sandbox);
      return env;
    };
    const low = make(6); await tick(40);
    const high = make(7); await tick(40);
    check('喜欢权重 6：关键词照样隐藏', () => {
      const c = makeCard({ title: '剧透 动画 大结局' });
      low.sandbox.window.__ytoptInternals.processCard(c.card);
      assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), 'keyword');
    });
    check('喜欢权重 7：关键词被盖过，保留并打标', () => {
      const c = makeCard({ title: '剧透 动画 大结局' });
      high.sandbox.window.__ytoptInternals.processCard(c.card);
      assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), null);
      const badge = c.card.children.find(x => x.className === 'ytopt-badge');
      assert.ok(badge, '缺少推荐标记');
    });
  }

  // ---------- 6. 不感兴趣学习 ----------
  {
    const env = makeEnv(baseSettings());
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    const r = I.learnDislike({ title: '【原神】新版本实况 #玩梗# #游戏#', channel: '某频道', handle: '@abc', channelId: '' });
    check('点一次：话题和括号专名都进主题词，权重 2', () => {
      const S = I.getSettings();
      assert.strictEqual(S.dislikeTopics['原神'], 2, JSON.stringify(S.dislikeTopics));
      assert.strictEqual(S.dislikeTopics['玩梗'], 2, JSON.stringify(S.dislikeTopics));
      assert.strictEqual(S.dislikeTopics['游戏'], 2, JSON.stringify(S.dislikeTopics));
      assert.ok(r.learned.length >= 3, JSON.stringify(r.learned));
    });
    check('频道记一次（还没到隐藏门槛）', () => {
      const S = I.getSettings();
      assert.strictEqual(S.dislikeChannels['某频道'], 1);
    });
    check('生成一条可撤销的最近操作', () => {
      const S = I.getSettings();
      assert.strictEqual(S.recentActions.length, 1);
      const a = S.recentActions[0];
      assert.strictEqual(a.topics['原神'], 2);
      assert.strictEqual(a.channels['某频道'], 1);
      assert.strictEqual(a.tags['原神'], 1);
    });
    check('写库消息发出去了', () => {
      assert.ok(env.messages.some(m => m.type === 'saveSettings' && m.settings && m.settings.dislikeTopics));
    });

    check('撤销后权重回退到 0 并删除', () => {
      const S = I.getSettings();
      const id = S.recentActions[0].id;
      I.undoAction(id);
      assert.ok(!('原神' in I.getSettings().dislikeTopics), JSON.stringify(I.getSettings().dislikeTopics));
      assert.strictEqual(I.getSettings().recentActions.length, 0);
    });
  }

  // ---------- 7. 删掉的词不再学回来 ----------
  {
    const env = makeEnv(baseSettings({ deletedDislikeWords: { '原神': 1 } }));
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    check('删过的词不会被 learnDislike 学回来', () => {
      I.learnDislike({ title: '【原神】实况 #原神#', channel: '某频道' });
      const S = I.getSettings();
      assert.ok(!('原神' in S.dislikeTopics), JSON.stringify(S.dislikeTopics));
      assert.ok(!('原神' in S.dislikeTags), JSON.stringify(S.dislikeTags));
    });
    check('恢复之后可以重新学习', () => {
      I.restoreDeletedWord('原神');
      I.learnDislike({ title: '【原神】实况', channel: '' });
      assert.ok('原神' in I.getSettings().dislikeTopics);
    });
  }

  // ---------- 8. 不感兴趣的频道 ----------
  {
    const env = makeEnv(baseSettings());
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    I.learnDislike({ title: '第一期', channel: '烦人频道' });
    const c1 = makeCard({ title: '同一个频道的另一条', channel: '烦人频道' });
    I.processCard(c1.card);
    check('频道只点一次不隐藏', () => {
      assert.strictEqual(c1.card.getAttribute('data-ytopt-hidden'), null);
    });
    I.learnDislike({ title: '第二期', channel: '烦人频道' });
    const c2 = makeCard({ title: '同一个频道的第三条', channel: '烦人频道' });
    I.processCard(c2.card);
    check('频道点两次后隐藏', () => {
      assert.strictEqual(c2.card.getAttribute('data-ytopt-hidden'), 'dischannel', String(c2.card.getAttribute('data-ytopt-hidden')));
    });
  }

  // ---------- 9. 过滤范围 ----------
  {
    const env = makeEnv(baseSettings(), '/watch');
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    const inSide = makeCard({ title: '剧透 动画', inSecondary: true });
    const outside = makeCard({ title: '剧透 动画' });
    env.sandbox.window.__ytoptInternals.setSettings(Object.assign(I.getSettings(), { titleBlockKeywords: ['剧透'] }));
    I.processCard(inSide.card);
    check('视频页：右栏相关推荐会被过滤', () => {
      assert.strictEqual(inSide.card.getAttribute('data-ytopt-hidden'), 'keyword');
    });
    I.processCard(outside.card);
    check('视频页：不在右栏的卡片不动', () => {
      assert.strictEqual(outside.card.getAttribute('data-ytopt-hidden'), null);
    });

    const env2 = makeEnv(baseSettings({ hideRelated: false }), '/watch');
    vm.runInContext(code, env2.sandbox);
    await tick(40);
    const I2 = env2.sandbox.window.__ytoptInternals;
    const card2 = makeCard({ title: '剧透 动画', inSecondary: true });
    I2.getSettings().titleBlockKeywords = ['剧透'];
    I2.processCard(card2.card);
    check('关掉「右栏也过滤」后视频页不过滤', () => {
      assert.strictEqual(card2.card.getAttribute('data-ytopt-hidden'), null);
    });
  }

  // ---------- 10. 共同词分析 ----------
  {
    const env = makeEnv(baseSettings());
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;
    I.learnDislike({ title: '原神 抽卡 实况 第一期', channel: 'a' });
    I.learnDislike({ title: '原神 抽卡 实况 第二期', channel: 'b' });
    const r = I.learnDislike({ title: '原神 抽卡 实况 第三期', channel: 'c' });
    check('三条相似标题能分析出共同片段', () => {
      assert.ok(r.suggestions.length > 0, JSON.stringify(r.suggestions));
      assert.ok(r.suggestions.some(w => '原神抽卡实况'.includes(w) || w.includes('原神')), JSON.stringify(r.suggestions));
    });
  }

  // ---------- 11. 设置页：删词写墓碑 / 恢复 ----------
  {
    const settings = baseSettings({
      dislikeTopics: { '原神': 4 },
      dislikeTags: { '原神': 2 }
    });
    const env = makeOptionsEnv(settings);
    vm.runInContext(optionsCode, env.sandbox);
    await tick(40);
    const O = env.sandbox.window.__ytoptOptions;

    check('设置页删除词条会同步删两份并记墓碑', () => {
      const hit = O.removeWordEverywhere('原神');
      assert.strictEqual(hit.topics, 1);
      assert.strictEqual(hit.tags, 1);
      const S = O.getSettings();
      assert.ok(!('原神' in S.dislikeTopics) && !('原神' in S.dislikeTags));
      assert.ok(Object.keys(S.deletedDislikeWords).some(k => k === '原神'), JSON.stringify(S.deletedDislikeWords));
    });
    check('恢复能清掉墓碑', () => {
      assert.strictEqual(O.restoreDeletedWord('原神'), true);
      assert.ok(!Object.keys(O.getSettings().deletedDislikeWords).some(k => k === '原神'));
    });
  }

  // ---------- 12. v2.0.0 新版 DOM (yt-lockup-view-model) & Shorts ----------
  {
    const env = makeEnv(baseSettings({ hideShorts: true, titleBlockKeywords: ['spoiler'] }));
    vm.runInContext(code, env.sandbox);
    await tick(40);
    const I = env.sandbox.window.__ytoptInternals;

    check('yt-lockup-view-model 卡片提取标题和频道', () => {
      const tEl = makeEl({ tag: 'a', text: 'New Lockup Video Title', attributes: { href: '/watch?v=dQw4w9WgXcQ' } });
      const cEl = makeEl({ tag: 'a', text: 'CoolChannel', attributes: { href: '/@CoolChannel' } });
      const card = makeEl({
        tag: 'yt-lockup-view-model',
        queryFn: (sel) => {
          if (sel.includes('yt-lockup-metadata-view-model')) return tEl;
          if (sel.includes('yt-content-metadata-view-model')) return cEl;
          if (sel.includes('/watch?v=')) return tEl;
          return null;
        }
      });
      const info = I.extractInfo(card);
      assert.ok(info, 'extractInfo 返回 null');
      assert.strictEqual(info.title, 'New Lockup Video Title');
      assert.strictEqual(info.channel, 'CoolChannel');
      assert.strictEqual(info.handle, '@CoolChannel');
      assert.strictEqual(info.vid, 'dQw4w9WgXcQ');
    });

    check('hideShorts 开启时隐藏 Shorts 容器', () => {
      const shortEl = makeEl({ tag: 'ytd-rich-shelf-renderer' });
      const origQSA = env.document.querySelectorAll;
      env.document.querySelectorAll = (sel) => sel.includes('is-shorts') ? [shortEl] : [];
      I.processShorts();
      env.document.querySelectorAll = origQSA;
      assert.strictEqual(shortEl.getAttribute('data-ytopt-hidden'), 'shorts');
    });
  }

  // ---------- 13. ml/interest-ml.js ----------
  {
    const ML = require(path.join(pluginDir, 'ml', 'interest-ml.js'));
    check('interest-ml tokenize 剔除 YouTube UI 噪声词', () => {
      const toks = ML.tokenize('YouTube Shorts Subscribe 深度学习 实战教程');
      assert.ok(!toks.includes('youtube'), JSON.stringify(toks));
      assert.ok(!toks.includes('shorts'), JSON.stringify(toks));
      assert.ok(!toks.includes('subscribe'), JSON.stringify(toks));
      assert.ok(toks.some(t => t.includes('深度') || t.includes('学习')), JSON.stringify(toks));
    });

    check('interest-ml recordKey 支持 YouTube 11 位 vid', () => {
      assert.strictEqual(ML.recordKey({ vid: 'dQw4w9WgXcQ', title: 'abc' }), 'yt:dQw4w9WgXcQ');
      assert.strictEqual(ML.recordKey({ videoId: 'abcdefghijk', title: 'xyz' }), 'yt:abcdefghijk');
    });

    const corpus = [
      { vid: 'aaaaaaaaaa1', title: '原神 抽卡 深渊 实况', tags: ['原神', '深渊'], author: '游戏UP', ts: 1 },
      { vid: 'aaaaaaaaaa2', title: '原神 新版本 角色 测评', tags: ['原神', '攻略'], author: '游戏UP', ts: 2 },
      { vid: 'aaaaaaaaaa3', title: '原神 圣遗物 搭配 指南', tags: ['原神', '圣遗物'], author: '游戏UP', ts: 3 },
      { vid: 'bbbbbbbbbb1', title: 'RTX4090 显卡 跑分 测试', tags: ['显卡', '硬件'], author: '科技UP', ts: 4 },
      { vid: 'bbbbbbbbbb2', title: '显卡 散热 硅脂 更换 教程', tags: ['显卡', 'DIY'], author: '科技UP', ts: 5 },
      { vid: 'bbbbbbbbbb3', title: '电脑 装机 显卡 选购 指南', tags: ['显卡', '装机'], author: '科技UP', ts: 6 },
      { vid: 'cccccccccc1', title: '动画 新番 推荐 剧情 解析', tags: ['动画', '新番'], author: '动漫UP', ts: 7 },
      { vid: 'cccccccccc2', title: '动画 剧场版 影评 赏析', tags: ['动画', '影评'], author: '动漫UP', ts: 8 }
    ];
    const built = ML.buildProfile(corpus, { negatives: [{ title: '带货 直播 回放', tags: ['带货'], author: '广告号' }] });
    const profile = built && built.ok ? built.profile : null;
    check('interest-ml buildProfile 与 scoreVideo 正常聚类打分', () => {
      assert.ok(built.ok && profile && Array.isArray(profile.clusters) && profile.clusters.length >= 2, JSON.stringify(built));
      const sc = ML.scoreVideo(profile, { title: '原神 枫丹 抽卡', tags: ['原神'], author: '游戏UP' });
      assert.ok(sc && typeof sc.score === 'number' && sc.score >= 0 && sc.score <= 1, JSON.stringify(sc));
    });

    check('interest-ml pushTerms / matchTerms 命中补充词条', () => {
      const terms = ML.pushTerms(profile, {}, ['blender']);
      const res = ML.matchTerms({ title: 'Blender 4.0 建模教程', tags: [] }, terms);
      assert.ok(res && Array.isArray(res.hits) && res.hits.some(t => String(t).toLowerCase() === 'blender'), JSON.stringify(res));
    });

    check('interest-ml similarVideos 去重自身并按相似度排序', () => {
      const space = ML.makeSpace(corpus);
      const res = ML.similarVideos(space, corpus[0], 3, { minScore: 0.05 });
      assert.ok(res.ok && res.items.length >= 1);
      assert.ok(res.items.every(it => it.rec.vid !== corpus[0].vid));
    });

    check('interest-ml planExplore UCB1 返回有效探索簇和预算', () => {
      const plan = ML.planExplore(profile, {}, { rate: 0.2 });
      assert.ok(plan.ok && plan.budget === 2 && plan.exploreCluster >= 0);
    });
  }

  // ---------- 14. ml/insight.js ----------
  {
    const Insight = require(path.join(pluginDir, 'ml', 'insight.js'));
    check('insight 识别英文 YouTube 诈骗/引流评论并正常折叠', () => {
      const spam = Insight.scoreComment('DM me on WhatsApp for crypto forex profit! Check my profile https://scam.xyz');
      assert.ok(spam.score >= 0.45 && spam.hits.some(h => h.rule === 'ytScam'), JSON.stringify(spam));
      const strongSpam = Insight.scoreComment('DM me on WhatsApp! Check my profile https://scam.xyz earn $500');
      assert.ok(strongSpam.fold && strongSpam.score >= 0.55, JSON.stringify(strongSpam));
    });
    check('insight 正常英文讨论不会误折', () => {
      const normal = Insight.scoreComment('Great video! Thank you so much, anyone know what song plays at 2:30?');
      assert.strictEqual(normal.fold, false, JSON.stringify(normal));
    });
    check('insight learnFromAppeals 与 summarizeVideo 正常工作', () => {
      const ap = Insight.learnFromAppeals(['这是很好的教程视频', '推荐这个教程视频']);
      assert.ok(Array.isArray(ap) && ap.some(x => x.word === '教程'));
      const sum = Insight.summarizeVideo({
        title: 'WebGL 着色器入门', desc: '介绍片元着色器', comments: ['很清楚', '很清楚'], tags: ['WebGL', 'GLSL']
      });
      assert.ok(sum.bullets.length >= 1 && sum.note.includes('章节'));
    });
    check('insight frameFeatures 与 describeFrames 计算黑边/亮度特征', () => {
      const w = 16, h = 16;
      const data = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const isBar = (y < 2 || y >= h - 2);
          data[i] = isBar ? 0 : 100;
          data[i + 1] = isBar ? 0 : 120;
          data[i + 2] = isBar ? 0 : 140;
          data[i + 3] = 255;
        }
      }
      const f = Insight.frameFeatures({ data, width: w, height: h });
      const d = Insight.describeFrames([f]);
      assert.ok(f.letterbox > 0.5, 'letterbox=' + f.letterbox);
      assert.ok(d && d.tags.includes('电影黑边'), JSON.stringify(d));
    });
  }

  // ---------- 15. dl/srnet.js ----------
  {
    const DL = require(path.join(pluginDir, 'dl', 'srnet.js'));
    check('srnet halfToFloat / floatToHalf 往返精度正常', () => {
      [0, 0.5, 1, -0.25, 3.14].forEach(v => {
        const back = DL.halfToFloat(DL.floatToHalf(v));
        assert.ok(Math.abs(back - v) < 0.01, v + ' -> ' + back);
      });
    });
    check('srnet 解析真实 sr2x 权重并完成 CPU forward', () => {
      const json = JSON.parse(fs.readFileSync(path.join(pluginDir, 'dl', 'weights', 'sr2x.json'), 'utf8'));
      const bin = fs.readFileSync(path.join(pluginDir, 'dl', 'weights', 'sr2x.bin'));
      const model = DL.parseModel(json, bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.byteLength));
      const img = { w: 4, h: 4, data: new Float32Array(4 * 4 * 3).fill(0.5) };
      const out = DL.forward(img, model);
      assert.strictEqual(out.data.length, 4 * 4 * 3);
      for (let i = 0; i < out.data.length; i++) {
        assert.ok(Number.isFinite(out.data[i]) && out.data[i] >= 0 && out.data[i] <= 1);
      }
    });
  }

  // ---------- 16. enhancer.js 纯函数 ----------
  {
    const Enh = require(path.join(pluginDir, 'enhancer.js'));
    check('enhancer 包含全部 8 档预设', () => {
      ['off', 'repair', 'balanced', 'cinema', 'hdr', 'dolby', 'extreme', 'ai'].forEach(k => {
        assert.ok(Enh.PRESETS[k], '缺少预设 ' + k);
      });
    });
    check('enhancer 纯函数 histPercentile / peakNits / histDistance / contentSampleRect / nextAutoBrightness', () => {
      const h1 = new Uint32Array([10, 20, 30, 40]);
      const h2 = new Uint32Array([40, 30, 20, 10]);
      assert.ok(Enh.histPercentile(h1, 100, 0.5) > 0.4 && Enh.histPercentile(h1, 100, 0.5) < 0.8);
      assert.ok(Enh.peakNitsFromEncoded(1, 1) === 400);
      assert.ok(Enh.histDistance(h1, h1, 100) === 0);
      assert.ok(Enh.histDistance(h1, h2, 100) > 0.2);
      const rect = Enh.contentSampleRect(1280, 720, 16 / 9, 128);
      assert.strictEqual(rect.w, 128);
      const ab = Enh.nextAutoBrightness(0.02, 0, 0.2);
      assert.ok(ab.offset > 0 && ab.brightness > 0.02);
    });
  }

  // ---------- 17. background.js mergeSettings 替换语义 ----------
  {
    const Bg = require(path.join(pluginDir, 'background.js'));
    check('background mergeSettings 对新增词表字段整份替换', () => {
      const base = Bg.normalizeSettings({
        learnedTags: { a: 1, b: 2 },
        interestEdits: { 'k1': ['x'] },
        exploreStats: { '0': { n: 5, clicks: 1 } }
      });
      const merged = Bg.mergeSettings(base, {
        learnedTags: { a: 1 },
        interestEdits: {},
        exploreStats: {}
      });
      assert.ok(!('b' in merged.learnedTags));
      assert.strictEqual(Object.keys(merged.interestEdits).length, 0);
      assert.strictEqual(Object.keys(merged.exploreStats).length, 0);
    });
    check('background DEFAULT_SETTINGS 默认关闭画质增强', () => {
      assert.strictEqual(Bg.DEFAULT_SETTINGS.enhancer.enabled, false);
      assert.strictEqual(Bg.DEFAULT_SETTINGS.enhancer.preset, 'off');
    });
  }

  // ---------- 18. v2.1.0 ui-fx.js 交互动效与双主题 ----------
  {
    const Fx = require(path.join(pluginDir, 'ui-fx.js'));
    check('ui-fx setTheme 与 setMotionEnabled 状态切换', () => {
      const store = {};
      const origLS = global.localStorage;
      const origDoc = global.document;
      global.localStorage = { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = String(v); } };
      global.document = { documentElement: { dataset: {} }, querySelectorAll: () => [] };
      try {
        Fx.setTheme('neumorph');
        assert.strictEqual(Fx.getTheme(), 'neumorph');
        assert.strictEqual(global.document.documentElement.dataset.theme, 'neumorph');
        Fx.setTheme('aurora');
        assert.strictEqual(Fx.getTheme(), 'aurora');
        Fx.setMotionEnabled(false);
        assert.strictEqual(Fx.getMotionEnabled(), false);
        assert.strictEqual(global.document.documentElement.dataset.fxMotion, 'off');
        Fx.setMotionEnabled(true);
        assert.strictEqual(Fx.getMotionEnabled(), true);
        assert.strictEqual(global.document.documentElement.dataset.fxMotion, 'on');
      } finally {
        global.localStorage = origLS;
        global.document = origDoc;
      }
    });

    await new Promise((resolve) => {
      const el = { textContent: '' };
      Fx.scrambleText(el, 'YT21', { stepMs: 12 });
      const cancel = Fx.scrambleText(el, 'DONE', { stepMs: 12, onDone: resolve });
      assert.strictEqual(typeof cancel, 'function');
      setTimeout(resolve, 400);
    }).then(() => {
      check('ui-fx scrambleText 最终稳定锁定目标文本且无乱码残留', () => {
        const el = { textContent: '' };
        Fx.scrambleText(el, 'FINAL', { instant: true });
        assert.strictEqual(el.textContent, 'FINAL');
      });
    });

    check('options.html 与 popup.html 接入 ui-fx.js 与关键新元素', () => {
      const optHtml = fs.readFileSync(path.join(pluginDir, 'options.html'), 'utf8');
      const popHtml = fs.readFileSync(path.join(pluginDir, 'popup.html'), 'utf8');
      ['ui-fx.js', 'id="yt-gooey"', 'id="fx-theme-toggle"', 'id="fx-motion-toggle"', 'fx-refract-lens', 'fx-beam', 'fx-magnetic'].forEach(tok => {
        assert.ok(optHtml.includes(tok), 'options.html 缺少 ' + tok);
      });
      ['ui-fx.js', 'fx-beam', 'fx-magnetic', 'pop-bg'].forEach(tok => {
        assert.ok(popHtml.includes(tok), 'popup.html 缺少 ' + tok);
      });
    });
  }

  // ---------- 19. 回归测试：6 项核心 Bug 修复 ----------
  {
    // 19.1 TrustedHTML / 无 innerHTML / 无只读 dataset 赋值安全
    check('content.js 源码不含 innerHTML 赋值（TrustedHTML 兼容）', () => {
      assert.ok(!/\.innerHTML\s*=/.test(code), 'content.js 仍存在 innerHTML 赋值');
      assert.ok(!/\.innerHTML\b/.test(code), 'content.js 仍引用 innerHTML');
    });
    check('content.js / subtitle-roast.js / enhancer.js 不含只读 dataset 赋值', () => {
      for (const file of ['content.js', 'subtitle-roast.js', 'enhancer.js']) {
        const src = fs.readFileSync(path.join(pluginDir, file), 'utf8');
        assert.ok(!/\.dataset\s*=/.test(src), file + ' 仍存在 dataset 赋值');
      }
    });

    const ttEnv = makeEnv(baseSettings(), '/watch?v=testVid1234');
    ttEnv.sandbox.Insight = undefined;
    ttEnv.sandbox.self = ttEnv.sandbox.window;
    ttEnv.sandbox.window.innerWidth = 1280;
    ttEnv.sandbox.window.innerHeight = 720;
    const ttStorage = { ytoptPanelPos: JSON.stringify({ left: '9999px', top: '-200px' }) };
    ttEnv.sandbox.localStorage = {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(ttStorage, k) ? ttStorage[k] : null),
      setItem: (k, v) => { ttStorage[k] = String(v); },
      removeItem: (k) => { delete ttStorage[k]; }
    };
    const Insight = require(path.join(pluginDir, 'ml', 'insight.js'));
    ttEnv.sandbox.window.YtInsight = Insight;
    // 模拟严格 TrustedHTML + 真实只读 dataset 环境
    const origCreate = ttEnv.document.createElement.bind(ttEnv.document);
    ttEnv.document.createElement = (tag) => {
      const el = origCreate(tag);
      el.isConnected = false;
      el.insertAdjacentElement = (pos, node) => { el.children.push(node); node.isConnected = true; };
      Object.defineProperty(el, 'innerHTML', {
        get() { return ''; },
        set() { throw new TypeError("This document requires 'TrustedHTML' assignment."); }
      });
      Object.defineProperty(el, 'dataset', {
        get() {
          const ds = {};
          Object.keys(el.attributes || {}).forEach(k => {
            if (k.startsWith('data-')) {
              const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
              ds[camel] = el.attributes[k];
            }
          });
          return ds;
        }
      });
      return el;
    };
    const origBodyAppend = ttEnv.document.body.appendChild.bind(ttEnv.document.body);
    ttEnv.document.body.appendChild = (node) => {
      const res = origBodyAppend(node);
      if (node) node.isConnected = true;
      return res;
    };
    const hostEl = ttEnv.document.createElement('div');
    const titleEl = ttEnv.document.createElement('h1');
    titleEl.textContent = 'WebGL 教程';
    const spamBody = ttEnv.document.createElement('div');
    spamBody.textContent = 'DM me on WhatsApp! Check my profile https://scam.xyz earn $500';
    const spamNode = ttEnv.document.createElement('ytd-comment-thread-renderer');
    spamNode.querySelector = (sel) => sel.includes('#content-text') ? spamBody : null;
    spamBody.insertAdjacentElement = (pos, node) => { spamNode.children.push(node); };
    ttEnv.document.querySelector = (sel) => {
      if (sel.includes('#secondary-inner')) return hostEl;
      if (sel.includes('h1')) return titleEl;
      return null;
    };
    ttEnv.document.querySelectorAll = (sel) => {
      if (sel.includes('comment-thread-renderer')) return [spamNode];
      return [];
    };
    vm.runInContext(code, ttEnv.sandbox);
    await tick(40);
    const TT = ttEnv.sandbox.window.__ytoptInternals;
    check('TrustedHTML 与只读 dataset 环境下 createPanel / scanComments / renderSummaryCard 均正常工作且钳制越界位置', () => {
      TT.createPanel();
      TT.createPanel();
      const panels = ttEnv.document.body.children.filter(c => c.className === 'ytopt-panel');
      assert.strictEqual(panels.length, 1, '悬浮小窗应挂载且不重复');
      const clampedX = parseFloat(panels[0].style.left);
      const clampedY = parseFloat(panels[0].style.top);
      assert.ok(clampedX >= 0 && clampedX <= 1200, 'left 越界未钳制: ' + panels[0].style.left);
      assert.ok(clampedY >= 0 && clampedY <= 680, 'top 越界未钳制: ' + panels[0].style.top);
      TT.scanComments();
      assert.ok(spamNode.children.some(c => c.className === 'ytopt-spam-fold'), '垃圾评论折叠条未创建');
      TT.renderSummaryCard();
      assert.ok(hostEl.children.some(c => c.className === 'ytopt-summary-card'), '本机速览卡未创建');
    });

    // 19.2 enhancer DPR、2x 超分尺寸、无闪烁 dlMode=2
    const Enh = require(path.join(pluginDir, 'enhancer.js'));
    check('enhancer computeCanvasSize 考虑 devicePixelRatio 并限制 8K 上限', () => {
      const s2 = Enh.computeCanvasSize(1280, 720, 1.0, 1.0, 2);
      assert.strictEqual(s2.width, 2560);
      assert.strictEqual(s2.height, 1440);
      const sCap = Enh.computeCanvasSize(4000, 2250, 2.5, 1.0, 2);
      assert.ok(sCap.width <= 7680 && sCap.height <= 4320, JSON.stringify(sCap));
    });
    check('enhancer dlTargetSizeFor 支持低分辨率源 2× 超分且不超过 canvasW/dlCap', () => {
      const t360 = Enh.dlTargetSizeFor(640, 360, 1920, 1440, 2);
      assert.strictEqual(t360.srW, 1280);
      assert.strictEqual(t360.srH, 720);
      const t480 = Enh.dlTargetSizeFor(854, 480, 1600, 1440, 2);
      assert.strictEqual(t480.srW, 1440);
      const t720 = Enh.dlTargetSizeFor(1280, 720, 1920, 2048, 2);
      assert.strictEqual(t720.srW, 1920);
      const t720Cap = Enh.dlTargetSizeFor(1280, 720, 2560, 1440, 2);
      assert.strictEqual(t720Cap.srW, 1440);
    });
    check('enhancer decideDlFrame 在 dlMode=2 奇数帧复用残差避免频闪', () => {
      assert.deepStrictEqual(Enh.decideDlFrame({ enabled: true, mode: 2, tick: 1, hasResidual: false, sceneCut: false }), { compute: true, useResidual: true });
      assert.deepStrictEqual(Enh.decideDlFrame({ enabled: true, mode: 2, tick: 2, hasResidual: true, sceneCut: false }), { compute: true, useResidual: true });
      assert.deepStrictEqual(Enh.decideDlFrame({ enabled: true, mode: 2, tick: 3, hasResidual: true, sceneCut: false }), { compute: false, useResidual: true });
      assert.deepStrictEqual(Enh.decideDlFrame({ enabled: true, mode: 2, tick: 3, hasResidual: true, sceneCut: true }), { compute: true, useResidual: true });
      assert.deepStrictEqual(Enh.decideDlFrame({ enabled: false, mode: 2, tick: 2, hasResidual: true, sceneCut: false }), { compute: false, useResidual: false });
    });

    // 19.3 interestEdits 对象格式与旧数组格式兼容
    const ML = require(path.join(pluginDir, 'ml', 'interest-ml.js'));
    check('interest-ml editableTerms / pushTerms 兼容 { terms } 与旧纯数组格式', () => {
      const cluster = { id: 0, label: 'c0', terms: [{ term: '原神', weight: 1 }, { term: '崩铁', weight: 0.8 }] };
      const sig = ML.clusterSignature(cluster);
      assert.deepStrictEqual(ML.editableTerms(cluster, { [sig]: { terms: ['新词A', '新词B'] } }), ['新词A', '新词B']);
      assert.deepStrictEqual(ML.editableTerms(cluster, { [sig]: ['旧数组词'] }), ['旧数组词']);
      const profile = { clusters: [cluster] };
      const pt = ML.pushTerms(profile, { [sig]: { terms: ['已编辑词'] } }, []);
      assert.ok(pt.some(x => x.term === '已编辑词' && x.user === true), JSON.stringify(pt));
    });
    check('options.js 保存 interestEdits 时使用 { terms: next, updatedAt } 格式', () => {
      assert.ok(optionsCode.includes('settings.interestEdits[sig] = { terms: next, updatedAt: Date.now() };'));
      assert.ok(!/settings\.interestEdits\[sig\]\s*=\s*next\s*;/.test(optionsCode));
    });

    // 19.4 findCards 嵌套去重 + 移动端选择器
    const nestEnv = makeEnv(baseSettings());
    vm.runInContext(code, nestEnv.sandbox);
    await tick(40);
    const NI = nestEnv.sandbox.window.__ytoptInternals;
    check('findCards 对嵌套在 ytd-rich-item-renderer 内的 yt-lockup-view-model 去重，保留独立及移动端卡片', () => {
      const outer = makeEl({ tag: 'ytd-rich-item-renderer' });
      const inner = makeEl({ tag: 'yt-lockup-view-model', parent: outer });
      const standalone = makeEl({ tag: 'yt-lockup-view-model' });
      const mobile = makeEl({ tag: 'ytm-rich-item-renderer' });
      const root = {
        querySelectorAll: () => [outer, inner, standalone, mobile]
      };
      const cards = NI.findCards(root);
      assert.strictEqual(cards.length, 3, '应去重 inner，实际数量 ' + cards.length);
      assert.ok(cards.includes(outer) && cards.includes(standalone) && cards.includes(mobile));
      assert.ok(!cards.includes(inner));
    });

    // 19.5 SPA 过期 meta[name="keywords"] 防污染 + 新鲜 DOM hashtag 提取
    const spaEnv = makeEnv(baseSettings(), '/watch?v=newVid99999');
    spaEnv.sandbox.location.href = 'https://www.youtube.com/watch?v=newVid99999';
    const metaVidEl = makeEl({ tag: 'meta', attributes: { content: 'oldVid11111' } });
    const metaKwEl = makeEl({ tag: 'meta', attributes: { content: '旧视频标签A,旧视频标签B' } });
    const titleNode = makeEl({ tag: 'h1', text: 'New Video Title' });
    const htEl = makeEl({ tag: 'a', text: '#FreshTag' });
    spaEnv.document.querySelector = (sel) => {
      if (sel.includes('itemprop="videoId"')) return metaVidEl;
      if (sel.includes('name="keywords"')) return metaKwEl;
      if (sel.includes('h1')) return titleNode;
      return null;
    };
    spaEnv.document.querySelectorAll = (sel) => {
      if (sel.includes('/hashtag/')) return [htEl];
      return [];
    };
    vm.runInContext(code, spaEnv.sandbox);
    await tick(40);
    const SI = spaEnv.sandbox.window.__ytoptInternals;
    check('currentVideoInfo 拒绝过期 SPA meta keywords 并提取新鲜 DOM hashtag', () => {
      const infoStale = SI.currentVideoInfo();
      assert.ok(infoStale, 'infoStale 为空');
      assert.ok(!infoStale.tags.includes('旧视频标签A'), JSON.stringify(infoStale.tags));
      assert.ok(infoStale.tags.includes('FreshTag'), JSON.stringify(infoStale.tags));

      metaVidEl.setAttribute('content', 'newVid99999');
      const infoFresh = SI.currentVideoInfo();
      assert.ok(infoFresh.tags.includes('旧视频标签A'), JSON.stringify(infoFresh.tags));
      assert.ok(infoFresh.tags.includes('FreshTag'), JSON.stringify(infoFresh.tags));
    });

    // 19.6 纯英文/纯中文 YouTube 标题不感兴趣学习 + 英文共同词
    const ytLearnEnv = makeEnv(baseSettings());
    vm.runInContext(code, ytLearnEnv.sandbox);
    await tick(40);
    const LI = ytLearnEnv.sandbox.window.__ytoptInternals;
    check('learnDislike 可从无 #/【】 的纯英文与纯中文标题学习主题词', () => {
      const rEn = LI.learnDislike({ title: 'Minecraft Hardcore Survival Challenge', channel: 'GamerX' });
      assert.ok(rEn.learned.length >= 2, JSON.stringify(rEn));
      assert.ok(rEn.learned.includes('Minecraft') && rEn.learned.includes('Hardcore'), JSON.stringify(rEn.learned));
      const rZh = LI.learnDislike({ title: '原神 抽卡 破防了', channel: '某主播' });
      assert.ok(rZh.learned.includes('原神') && rZh.learned.includes('抽卡'), JSON.stringify(rZh.learned));
    });
    check('analyzeCommonWords 对英文标题提取完整英文词', () => {
      const e = makeEnv(baseSettings());
      vm.runInContext(code, e.sandbox);
      const I2 = e.sandbox.window.__ytoptInternals;
      I2.setSettings(baseSettings());
      I2.learnDislike({ title: 'Crypto scam giveaway episode one', channel: 'a' });
      I2.learnDislike({ title: 'Crypto scam giveaway episode two', channel: 'b' });
      const r3 = I2.learnDislike({ title: 'Crypto scam giveaway episode three', channel: 'c' });
      assert.ok(r3.suggestions.includes('crypto') && r3.suggestions.includes('giveaway'), JSON.stringify(r3.suggestions));
    });

    // 19.7 insight appealWords 降权
    check('insight scoreComment 接入 appealWords 可降低已申诉相似评论分数', () => {
      const text = 'Check my profile for great tutorial notes https://docs.example.com';
      const base = Insight.scoreComment(text, { foldAt: 0.45 });
      const appealWords = Insight.learnFromAppeals([
        'great tutorial notes shared here',
        'another great tutorial notes link'
      ]);
      const lowered = Insight.scoreComment(text, { foldAt: 0.45, appealWords });
      assert.ok(lowered.score < base.score, 'base=' + base.score + ' lowered=' + lowered.score);
      assert.ok(lowered.hits.some(h => h.rule === 'appeal'), JSON.stringify(lowered.hits));
    });
  }

  // ---------- 20. AI 生肉烤肉字幕（subtitle-roast.js + background.js Gemini API） ----------
  {
    const subCode = fs.readFileSync(path.join(pluginDir, 'subtitle-roast.js'), 'utf8');
    const Sub = require(path.join(pluginDir, 'subtitle-roast.js'));
    const Bg = require(path.join(pluginDir, 'background.js'));
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'));
    const optHtml = fs.readFileSync(path.join(pluginDir, 'options.html'), 'utf8');

    check('subtitle-roast.js 不含 innerHTML（TrustedHTML 兼容）', () => {
      assert.ok(!/\.innerHTML\b/.test(subCode), 'subtitle-roast.js 仍引用 innerHTML');
    });

    check('parseTimestampToSec 支持多种时间格式', () => {
      assert.strictEqual(Sub.parseTimestampToSec(12.3), 12.3);
      assert.strictEqual(Sub.parseTimestampToSec('45s'), 45);
      assert.strictEqual(Sub.parseTimestampToSec('01:02.5'), 62.5);
      assert.strictEqual(Sub.parseTimestampToSec('00:01:02,500'), 62.5);
      assert.ok(Number.isNaN(Sub.parseTimestampToSec('invalid')));
    });

    check('parseModelJson 支持纯 JSON、围栏 JSON 与 cues 对象', () => {
      const a = Sub.parseModelJson('[{"startSec":0,"endSec":2,"orig":"hi","zh":"嗨"}]');
      assert.strictEqual(a.length, 1);
      const b = Sub.parseModelJson('```json\n{"cues":[{"startSec":1,"endSec":3,"orig":"hello","zh":"你好"}]}\n```');
      assert.strictEqual(b.length, 1);
      assert.strictEqual(b[0].zh, '你好');
      assert.deepStrictEqual(Sub.parseModelJson('not json at all'), []);
    });

    check('normalizeSegmentCues 正确区分相对时间与绝对时间（不重复偏移）', () => {
      const rel = Sub.normalizeSegmentCues([
        { startSec: 2, endSec: 5, orig: 'a', zh: '甲' },
        { startSec: 10, endSec: 14, orig: 'b', zh: '乙' }
      ], 300, 600);
      assert.strictEqual(rel[0].start, 302);
      assert.strictEqual(rel[0].end, 305);
      assert.strictEqual(rel[1].start, 310);

      const abs = Sub.normalizeSegmentCues([
        { startSec: 302, endSec: 305, orig: 'a', zh: '甲' },
        { startSec: 310, endSec: 314, orig: 'b', zh: '乙' }
      ], 300, 600);
      assert.strictEqual(abs[0].start, 302);
      assert.strictEqual(abs[1].start, 310);
    });

    check('mergeCueLists 去重合并，findActiveCues 命中当前播放时间', () => {
      const merged = Sub.mergeCueLists(
        [{ start: 10, end: 13, orig: 'hello', zh: '你好' }],
        [
          { start: 10.2, end: 13.5, orig: 'hello!', zh: '你好' },
          { start: 15, end: 18, orig: 'world', zh: '世界' }
        ]
      );
      assert.strictEqual(merged.length, 2, JSON.stringify(merged));
      const active = Sub.findActiveCues(merged, 16);
      assert.strictEqual(active.length, 1);
      assert.strictEqual(active[0].zh, '世界');
    });

    check('buildSegments 合并过短尾段并兼容未知时长', () => {
      const segs = Sub.buildSegments(610, 300);
      assert.strictEqual(segs.length, 2);
      assert.strictEqual(segs[1].start, 300);
      assert.strictEqual(segs[1].end, 610);
      const live = Sub.buildSegments(NaN, 300);
      assert.deepStrictEqual(live, [{ start: 0, end: 300 }]);
    });

    check('exportSrt 支持 bilingual / zh / orig 三种格式', () => {
      const cues = [{ start: 1.5, end: 4.25, orig: 'Hello', zh: '你好' }];
      const bi = Sub.exportSrt(cues, 'bilingual');
      assert.ok(bi.includes('00:00:01,500 --> 00:00:04,250') && bi.includes('你好\r\nHello'), bi);
      const zh = Sub.exportSrt(cues, 'zh');
      assert.ok(zh.includes('你好') && !zh.includes('Hello'), zh);
      const orig = Sub.exportSrt(cues, 'orig');
      assert.ok(orig.includes('Hello') && !orig.includes('你好'), orig);
    });

    check('background buildGeminiInteractionsBody / GenerateContentBody 协议结构正确且无弃用参数', () => {
      const iUrl = Bg.buildGeminiInteractionsBody({
        model: 'gemini-3.5-flash-lite',
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        startSec: 0,
        endSec: 300,
        audioOnly: true,
        prompt: 'test'
      });
      assert.strictEqual(iUrl.input[1].type, 'video');
      assert.deepStrictEqual(iUrl.input[1].processing.content_layers, ['audio']);
      assert.strictEqual(iUrl.input[1].processing.end_offset, '300s');
      assert.strictEqual(iUrl.response_format.mime_type, 'application/json');
      assert.ok(!('temperature' in iUrl) && !('top_p' in iUrl) && !('top_k' in iUrl));

      const iAud = Bg.buildGeminiInteractionsBody({
        model: 'gemini-3.5-flash-lite',
        audioBase64: 'AAAA',
        audioMimeType: 'audio/webm',
        prompt: 'chunk'
      });
      assert.strictEqual(iAud.input[1].type, 'audio');
      assert.strictEqual(iAud.input[1].mime_type, 'audio/webm');

      const gUrl = Bg.buildGeminiGenerateContentBody({
        videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        startSec: 60,
        endSec: 120,
        prompt: 'test'
      });
      assert.strictEqual(gUrl.contents[0].parts[0].file_data.file_uri, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
      assert.strictEqual(gUrl.contents[0].parts[0].video_metadata.start_offset, '60s');

      const gAud = Bg.buildGeminiGenerateContentBody({
        audioBase64: 'BBBB',
        audioMimeType: 'audio/webm',
        prompt: 'chunk'
      });
      assert.strictEqual(gAud.contents[0].parts[0].inline_data.data, 'BBBB');
    });

    check('background extractGeminiText 兼容 steps / outputs / candidates', () => {
      assert.strictEqual(Bg.extractGeminiText({
        steps: [{ type: 'model_output', content: [{ type: 'text', text: '{"cues":[]}' }] }]
      }), '{"cues":[]}');
      assert.strictEqual(Bg.extractGeminiText({
        outputs: [{ text: 'from outputs' }]
      }), 'from outputs');
      assert.strictEqual(Bg.extractGeminiText({
        candidates: [{ content: { parts: [{ text: 'from candidates' }] } }]
      }), 'from candidates');
    });

    check('manifest 与 options.html 正确接入烤肉字幕模块与权限', () => {
      assert.ok(manifest.host_permissions.includes('https://generativelanguage.googleapis.com/*'));
      assert.ok(manifest.content_scripts[0].js.includes('subtitle-roast.js'));
      assert.ok(Array.isArray(manifest.optional_host_permissions));
      ['id="tab-subtitle"', 'id="sub-api-key"', 'id="sub-test-api"'].forEach(tok => {
        assert.ok(optHtml.includes(tok), 'options.html 缺少 ' + tok);
      });
    });
  }

  // ---------- 21. 二次元/日语歌曲烤肉增强语料（acg-corpus.js） ----------
  {
    const corpusCode = fs.readFileSync(path.join(pluginDir, 'acg-corpus.js'), 'utf8');
    const Corpus = require(path.join(pluginDir, 'acg-corpus.js'));
    const Bg = require(path.join(pluginDir, 'background.js'));
    const optHtml = fs.readFileSync(path.join(pluginDir, 'options.html'), 'utf8');

    check('acg-corpus.js 不含 innerHTML 且词条规模达标', () => {
      assert.ok(!/\.innerHTML\b/.test(corpusCode), 'acg-corpus.js 仍引用 innerHTML');
      const st = Corpus.getStats();
      assert.ok(st.totalGlossary >= 75, '术语条数不足: ' + st.totalGlossary);
      assert.ok(st.fewShotSong >= 5 && st.fewShotAcg >= 5, JSON.stringify(st));
    });

    check('detectStyle 正确识别日语热门歌曲、二次元/VTuber 与通用视频', () => {
      assert.strictEqual(Corpus.detectStyle({ title: 'YOASOBI「アイドル」Official Music Video' }), 'song');
      assert.strictEqual(Corpus.detectStyle({ title: '米津玄師 MV「Lemon」' }), 'song');
      assert.strictEqual(Corpus.detectStyle({ title: '【切り抜き】ホロライブ雑談まとめ' }), 'acg');
      assert.strictEqual(Corpus.detectStyle({ title: '【声優】釘宮理恵 対談' }), 'acg');
      assert.strictEqual(Corpus.detectStyle({ title: 'How to Build a Desk' }), 'general');
    });

    check('parseCustomGlossary 支持多种分隔符、忽略注释并去重', () => {
      const parsed = Corpus.parseCustomGlossary([
        '# 注释行',
        '// 另一种注释',
        '推し=主推',
        'まのさば：魔法少女的魔女审判',
        '星璃 -> Starlight',
        '推し=重复忽略'
      ].join('\n'));
      assert.strictEqual(parsed.length, 3, JSON.stringify(parsed));
      assert.strictEqual(parsed[0].zh, '主推');
      assert.strictEqual(parsed[1].zh, '魔法少女的魔女审判');
      assert.strictEqual(parsed[2].zh, 'Starlight');
    });

    check('selectGlossary 优先注入自定义词典与上下文命中项且遵守 maxItems', () => {
      const sel = Corpus.selectGlossary({
        mode: 'acg',
        title: 'ホロライブ 歌枠 雑談',
        customGlossary: '专属词=专属译名',
        maxItems: 8
      });
      assert.strictEqual(sel.length, 8);
      assert.strictEqual(sel[0].src, '专属词');
      assert.ok(sel.some(x => x.src === '歌枠' || x.src === '雑談'), JSON.stringify(sel));
    });

    check('background buildSubtitlePrompt 按领域自动注入风格规则、术语与示范句', () => {
      const songPrompt = Bg.buildSubtitlePrompt({
        title: 'YOASOBI「アイドル」Official Music Video',
        startSec: 0,
        endSec: 210,
        styleMode: 'auto',
        customGlossary: 'アイ=星野爱'
      });
      assert.ok(songPrompt.includes('歌词意译'), songPrompt);
      assert.ok(songPrompt.includes('アイ → 星野爱'), songPrompt);
      assert.ok(songPrompt.includes('优质熟肉风格示范'), songPrompt);

      const acgPrompt = Bg.buildSubtitlePrompt({
        title: '【切り抜き】ホロライブ雑談まとめ',
        startSec: 0,
        endSec: 300,
        styleMode: 'auto'
      });
      assert.ok(acgPrompt.includes('野生字幕组烤肉风'), acgPrompt);
      assert.ok(acgPrompt.includes('优质熟肉风格示范'), acgPrompt);

      const genPrompt = Bg.buildSubtitlePrompt({
        title: 'How to Build a Desk',
        startSec: 0,
        endSec: 300,
        styleMode: 'auto'
      });
      assert.ok(genPrompt.includes('简洁自然口语'), genPrompt);
      assert.ok(!genPrompt.includes('优质熟肉风格示范'), genPrompt);
    });

    check('options.html 正确接入 acg-corpus.js 与风格/词典控件', () => {
      ['acg-corpus.js', 'id="sub-style-mode"', 'id="sub-custom-glossary"'].forEach(tok => {
        assert.ok(optHtml.includes(tok), 'options.html 缺少 ' + tok);
      });
    });

    // 融合 B站优化助手 v3.9.3 校准成果的回归测试
    const Sub = require(path.join(pluginDir, 'subtitle-roast.js'));
    const manifest = JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'));
    check('postProcessTranslation 严格源语言锚定修复二次元/抽卡/热歌实测错译并保留正式敬语', () => {
      assert.strictEqual(Corpus.postProcessTranslation('推ししか勝たん！', '我只能赢！', { domain: 'acg' }), '我推天下第一！');
      assert.strictEqual(Corpus.postProcessTranslation('尊すぎて無理', '做起来太珍贵了', { domain: 'acg' }), '太戳人了受不了');
      assert.strictEqual(Corpus.postProcessTranslation('フラグ回収早すぎ', '收集旗帜太快了', { domain: 'acg' }), '回收Flag太快了');
      assert.strictEqual(Corpus.postProcessTranslation('ネタバレ注意', '扰流板注意', { domain: 'acg' }), '剧透注意');
      assert.strictEqual(Corpus.postProcessTranslation('スパチャありがとう', '水疗中心谢谢', { domain: 'acg' }), 'SC（醒目留言）谢谢');
      assert.strictEqual(Corpus.postProcessTranslation('今日は歌枠', '今天是歌曲插槽', { domain: 'acg' }), '今天是歌回');
      assert.strictEqual(Corpus.postProcessTranslation('この切り抜き職人神', '这个刀具神了', { domain: 'acg' }), '这个切片佬神了');
      assert.strictEqual(Corpus.postProcessTranslation('ガチャで爆死した', '用扭蛋死了', { domain: 'acg' }), '抽卡沉船');

      assert.strictEqual(Corpus.postProcessTranslation('サビ最高', '生锈最好', { isMusic: true }), '副歌最好');
      assert.strictEqual(Corpus.postProcessTranslation('ペンライト振って', '挥舞手电筒', { isMusic: true }), '挥舞荧光棒');
      assert.strictEqual(Corpus.postProcessTranslation('イントロ好き', '喜欢简介', { isMusic: true }), '喜欢前奏');
      assert.strictEqual(Corpus.postProcessTranslation('走馬灯に酔う', '沉醉于灯笼', { isMusic: true }), '沉醉于走马灯');
      assert.strictEqual(Corpus.postProcessTranslation('秒針を噛む', '咬住二手手', { isMusic: true }), '咬住秒针');
      assert.strictEqual(Corpus.postProcessTranslation('無敵の笑顔で荒らすメディア', '媒体巨魔带着无敌的微笑', { isMusic: true }), '以无敌的笑容席卷媒体');
      assert.strictEqual(Corpus.postProcessTranslation('ありがとう 悲しみよ', '谢谢，我很难过', { isMusic: true }), '谢谢，悲伤啊');

      // 非正式敬语去「您」，正式敬语保留「您」
      assert.strictEqual(Corpus.postProcessTranslation('もしもし、あなたのことが好き', '如果您喜欢', { domain: 'acg' }), '如果你喜欢');
      assert.strictEqual(Corpus.postProcessTranslation('ご利用ありがとうございます', '感谢您的使用', { domain: 'acg' }), '感谢您的使用');

      // 非日文英文/中文绝不误伤
      assert.strictEqual(Corpus.postProcessTranslation('This is a spoiler alert', '扰流板提醒', { sourceLang: 'en' }), '扰流板提醒');
    });

    check('normalizeSegmentCues 自动执行源语言锚定后处理', () => {
      const cues = Sub.normalizeSegmentCues([
        { startSec: 0, endSec: 3, orig: 'サビでペンライトを振る', zh: '在生锈处挥手电筒' }
      ], 0, 10, { styleMode: 'song' });
      assert.strictEqual(cues[0].zh, '在副歌处挥荧光棒');
    });

    check('hasExcessiveKanaEcho 识别假名回声并放行正常中文', () => {
      assert.strictEqual(Corpus.hasExcessiveKanaEcho([
        { zh: 'こんにちは' }, { zh: 'ありがとう' }, { zh: 'さようなら' }
      ]), true);
      assert.strictEqual(Corpus.hasExcessiveKanaEcho([
        { zh: '你好' }, { zh: '谢谢你' }, { zh: '再见了' }
      ]), false);
    });

    check('selectGlossary 去重短词子串并在 general 域跳过 円盤', () => {
      const acgSel = Corpus.selectGlossary({ mode: 'acg', title: '切り抜き職人', maxItems: 6 });
      assert.ok(acgSel.some(x => x.src === '切り抜き職人'));
      assert.ok(!acgSel.some(x => x.src === '切り抜き'));
      const genSel = Corpus.selectGlossary({ mode: 'general', title: '円盤の作り方', maxItems: 6 });
      assert.ok(!genSel.some(x => x.src === '円盤'));
    });

    check('manifest content_scripts 在 subtitle-roast.js 之前加载 acg-corpus.js', () => {
      const jsList = manifest.content_scripts[0].js;
      const idxCorpus = jsList.indexOf('acg-corpus.js');
      const idxSub = jsList.indexOf('subtitle-roast.js');
      assert.ok(idxCorpus >= 0 && idxSub > idxCorpus, JSON.stringify(jsList));
    });

    // 英文 / 粤语 / 闽南语增强语料与后处理回归测试
    check('detectStyle 正确识别英文口语、粤语与闽南语/台语视频并保留通用英语', () => {
      assert.strictEqual(Corpus.detectStyle({ title: 'MrBeast Challenge Reaction - No Cap This Is Unhinged' }), 'en');
      assert.strictEqual(Corpus.detectStyle({ title: '【粤语】試當真 黐線屈機世一' }), 'yue');
      assert.strictEqual(Corpus.detectStyle({ title: 'Beyond 海闊天空 廣東話' }), 'yue');
      assert.strictEqual(Corpus.detectStyle({ title: '【台語】逐家早安 拍謝啦 水啦' }), 'nan');
      assert.strictEqual(Corpus.detectStyle({ title: '茄子蛋 浪子回頭 閩南語' }), 'nan');
      assert.strictEqual(Corpus.detectStyle({ title: 'How to Build a Desk' }), 'general');
    });

    check('postProcessTranslation 修复英文俚语、粤语与闽南语常见错译且不误伤字面语境', () => {
      // 英文
      assert.strictEqual(Corpus.postProcessTranslation('Let him cook!', '让他做饭！', { sourceLang: 'en' }), '让他发挥！');
      assert.strictEqual(Corpus.postProcessTranslation("I'm cooked", '我被煮熟了', { sourceLang: 'en' }), '我完蛋了');
      assert.strictEqual(Corpus.postProcessTranslation('No cap this slaps', '没有帽子，太好听了', { sourceLang: 'en' }), '说真的，太好听了');
      assert.strictEqual(Corpus.postProcessTranslation('Messi is the GOAT', '梅西是山羊', { sourceLang: 'en' }), '梅西是史上最佳');
      assert.strictEqual(Corpus.postProcessTranslation('The goat eats grass on the farm', '这只山羊在农场吃草', { sourceLang: 'en' }), '这只山羊在农场吃草');
      assert.strictEqual(Corpus.postProcessTranslation('Go touch grass', '快去摸草', { sourceLang: 'en' }), '快去出门透透气');
      assert.strictEqual(Corpus.postProcessTranslation('Lives in my head rent free', '在我脑里免租金', { sourceLang: 'en' }), '在我脑里挥之不去');
      // 粤语
      assert.strictEqual(Corpus.postProcessTranslation('你黐線㗎？', '你粘线吗？', { domain: 'yue' }), '你疯了吗？');
      assert.strictEqual(Corpus.postProcessTranslation('呢招屈機到咁', '这招屈服到这样', { domain: 'yue' }), '这招开挂碾压到这样');
      assert.strictEqual(Corpus.postProcessTranslation('真係好黑人憎', '真的好黑人讨厌', { domain: 'yue' }), '真的好招人烦');
      assert.strictEqual(Corpus.postProcessTranslation('快啲收皮啦', '快点收起皮肤啦', { domain: 'yue' }), '快点闭嘴啦');
      // 闽南语 / 台语
      assert.strictEqual(Corpus.postProcessTranslation('母湯按呢啦', '妈妈的汤这样啦', { domain: 'nan' }), '不可以这样啦');
      assert.strictEqual(Corpus.postProcessTranslation('我巴豆妖啦', '我巴豆妖怪啦', { domain: 'nan' }), '我肚子饿啦');
      assert.strictEqual(Corpus.postProcessTranslation('這局水啦！', '这局是水啦！', { domain: 'nan' }), '这局太赞了！');
      assert.strictEqual(Corpus.postProcessTranslation('伊真龜毛', '他真乌龟毛', { domain: 'nan' }), '他真挑剔磨叽');
      assert.strictEqual(Corpus.postProcessTranslation('煮一鍋蝦米湯', '煮一锅虾米汤', { domain: 'nan' }), '煮一锅虾米汤');
      assert.strictEqual(Corpus.detectStyle({ title: '你咧供三小？聽你在呷洨豪洨' }), 'nan');
      assert.strictEqual(Corpus.postProcessTranslation('看三小', '看三个小', { domain: 'nan' }), '看什么看');
      assert.strictEqual(Corpus.postProcessTranslation('你在講三小', '你在讲三个小', { domain: 'nan' }), '你在讲什么鬼');
      assert.strictEqual(Corpus.postProcessTranslation('聽你在呷洨', '听你在吃洨', { domain: 'nan' }), '听你在胡说八道');
      assert.strictEqual(Corpus.postProcessTranslation('莫閣豪洨', '别再豪迈的洨', { domain: 'nan' }), '别再瞎扯吹牛');
      assert.strictEqual(Corpus.postProcessTranslation('真北七', '真北方七', { domain: 'nan' }), '真白痴');
      assert.strictEqual(Corpus.postProcessTranslation('有夠白目', '有够白眼睛', { domain: 'nan' }), '有够没眼力见');
    });

    check('buildSubtitlePrompt 为 en / yue / nan 注入对应规则、术语与示范句', () => {
      const enP = Bg.buildSubtitlePrompt({ title: 'MrBeast Challenge Reaction - No Cap', styleMode: 'auto' });
      assert.ok(enP.includes('英文口语 / YouTube 熟肉字幕') && enP.includes('优质熟肉风格示范'), enP);
      const yueP = Bg.buildSubtitlePrompt({ title: '【粤语】試當真 黐線屈機世一', styleMode: 'auto' });
      assert.ok(yueP.includes('粤语 / 港剧 / 粤语歌') && yueP.includes('优质熟肉风格示范'), yueP);
      const nanP = Bg.buildSubtitlePrompt({ title: '【台語】逐家早安 拍謝啦 水啦', styleMode: 'auto' });
      assert.ok(nanP.includes('闽南语 / 台语 / 台语歌') && nanP.includes('优质熟肉风格示范'), nanP);
    });

    check('options.html 包含 en / yue / nan 风格选项', () => {
      ['value="en"', 'value="yue"', 'value="nan"'].forEach(tok => {
        assert.ok(optHtml.includes(tok), 'options.html 缺少 ' + tok);
      });
    });

    // 融合 B站优化助手 v3.9.4 粤语校准成果的回归测试
    check('isCantoneseText 区分粤语口语与普通话/书面语粤语歌词', () => {
      assert.strictEqual(Corpus.isCantoneseText('佢尋日俾老細炒咗魷魚'), true);
      assert.strictEqual(Corpus.isCantoneseText('今天天气很好，我们去吃饭吧'), false);
      assert.strictEqual(Corpus.isCantoneseText('细雨带风湿透黄昏的街道'), false);
    });

    check('v3.9.4 防吐英文、未翻回显本地兜底及粤语惯用语矫正', () => {
      // 书面语粤语歌防吐英文
      assert.strictEqual(Corpus.isBrokenEnglishSpitout('细雨带风湿透黄昏的街道', 'Drizzle with rheumatism through the dusk street'), true);
      assert.strictEqual(
        Corpus.postProcessTranslation('细雨带风湿透黄昏的街道', 'Drizzle with rheumatism through the dusk street', { domain: 'yue' }),
        '细雨带风湿透黄昏的街道'
      );

      // 口语粤语原样回显或吐英文 -> 本地粤语兜底
      const echoFixed = Corpus.postProcessTranslation('佢尋日俾老細炒咗魷魚，依家大鑊啦。', '佢尋日俾老細炒咗魷魚，依家大鑊啦。', { domain: 'yue' });
      assert.ok(echoFixed.includes('昨天') && echoFixed.includes('被老板炒鱿鱼了') && echoFixed.includes('现在大事不妙'), echoFixed);
      const engFixed = Corpus.postProcessTranslation('佢尋日俾老細炒咗魷魚，依家大鑊啦。', 'He got fired yesterday by boss now big pot.', { domain: 'yue' });
      assert.ok(engFixed.includes('昨天') && engFixed.includes('被老板炒鱿鱼了'), engFixed);

      // 高频粤语惯用语错译矫正
      assert.strictEqual(Corpus.postProcessTranslation('尋日返工', '前天上班', { domain: 'yue' }), '昨天上班');
      assert.strictEqual(Corpus.postProcessTranslation('真係濕滯', '真是又湿又黏', { domain: 'yue' }), '真是倒霉难搞');
      assert.strictEqual(Corpus.postProcessTranslation('又食死貓', '又吃死猫', { domain: 'yue' }), '又背黑锅');
      assert.strictEqual(Corpus.postProcessTranslation('點夠洗呀', '怎么够洗呀', { domain: 'yue' }), '怎么够花呀');
      assert.strictEqual(Corpus.postProcessTranslation('好掛住你', '好挂着你', { domain: 'yue' }), '好想念你');
      assert.strictEqual(Corpus.postProcessTranslation('錫晒你', '亲晒你', { domain: 'yue' }), '最疼你');
      assert.strictEqual(Corpus.postProcessTranslation('記得帶遮着多件衫', '记得带遮住多件衣服', { domain: 'yue' }), '记得带伞多穿件衣服');
      assert.strictEqual(Corpus.postProcessTranslation('一定十卜', '一定十卜', { domain: 'yue' }), '一定支持');
      assert.strictEqual(Corpus.postProcessTranslation('派散水餅', '派散水饼', { domain: 'yue' }), '派离职点心');
      assert.strictEqual(Corpus.postProcessTranslation('去還卡數', '去还卡数', { domain: 'yue' }), '去还信用卡账单');

      // 粤语 prompt 含防吐英文书面语歌词规则
      const yuePrompt = Bg.buildSubtitlePrompt({ title: 'Beyond 海闊天空 廣東話', styleMode: 'auto' });
      assert.ok(yuePrompt.includes('严禁翻译成英文'), yuePrompt);
    });
  }

  // ---------- 22. v2.3.0 免 Key 谷歌自动翻译 + 歌曲歌词听译修复 ----------
  {
    const Pt = require(path.join(pluginDir, 'page-translate.js'));
    const Bg = require(path.join(pluginDir, 'background.js'));
    const Acg = require(path.join(pluginDir, 'acg-corpus.js'));
    const Roast = require(path.join(pluginDir, 'subtitle-roast.js'));

    check('page-translate.js 不含 innerHTML 与只读 dataset 赋值', () => {
      const src = fs.readFileSync(path.join(pluginDir, 'page-translate.js'), 'utf8');
      assert.ok(!/\.innerHTML\b/.test(src), 'page-translate.js 不应引用 innerHTML');
      assert.ok(!/\.dataset\s*=/.test(src), 'page-translate.js 不应赋值 dataset');
    });

    check('needsTranslation 正确识别日语/英文/粤语/闽南语并跳过普通中文与纯时间', () => {
      assert.strictEqual(Pt.needsTranslation('サムライハート(Some Like It Hot!!)'), true);
      assert.strictEqual(Pt.needsTranslation('Amazing live rock performance!'), true);
      assert.strictEqual(Pt.needsTranslation('佢尋日俾老細炒咗魷魚'), true);
      assert.strictEqual(Pt.needsTranslation('你咧供三小？'), true);
      assert.strictEqual(Pt.needsTranslation('今天天气真不错，适合在家听歌'), false);
      assert.strictEqual(Pt.needsTranslation('12:34'), false);
      assert.strictEqual(Pt.needsTranslation('https://youtu.be/abc123'), false);
    });

    check('extractCaptionTracksFromHtml / pickBestCaptionTrack / parseYoutubeJson3Captions 正常工作', () => {
      const fakeHtml = '<script>var ytInitialPlayerResponse = {"videoDetails":{"videoId":"jklgiZWYLlg"},"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=jklgiZWYLlg&lang=zh-Hans","languageCode":"zh-Hans"},{"baseUrl":"https://www.youtube.com/api/timedtext?v=jklgiZWYLlg&lang=ja&kind=asr","languageCode":"ja","kind":"asr"},{"baseUrl":"https://www.youtube.com/api/timedtext?v=jklgiZWYLlg&lang=en","languageCode":"en"}]}}};</script>';
      const mismatch = Pt.extractCaptionTracksFromHtml(fakeHtml, 'otherVid123');
      assert.strictEqual(mismatch.length, 0);
      const tracks = Pt.extractCaptionTracksFromHtml(fakeHtml, 'jklgiZWYLlg');
      assert.strictEqual(tracks.length, 3);
      const best = Pt.pickBestCaptionTrack(tracks);
      assert.strictEqual(best.languageCode, 'en'); // 人工轨道优先于 ASR，且跳过 zh-Hans

      const cues = Pt.parseYoutubeJson3Captions({
        events: [
          { tStartMs: 1000, dDurationMs: 2500, segs: [{ utf8: 'サムライハート' }] },
          { tStartMs: 3600, dDurationMs: 1000, segs: [{ utf8: '♪' }] },
          { tStartMs: 4800, dDurationMs: 2000, segs: [{ utf8: 'Some like it hot!' }] }
        ]
      });
      assert.strictEqual(cues.length, 2);
      assert.strictEqual(cues[0].start, 1);
      assert.strictEqual(cues[0].end, 3.5);
      assert.strictEqual(cues[0].orig, 'サムライハート');

      const xmlCues = Pt.parseYoutubeXmlCaptions('<transcript><text start="2.0" dur="3.0">Hello &amp; world</text></transcript>');
      assert.strictEqual(xmlCues.length, 1);
      assert.strictEqual(xmlCues[0].orig, 'Hello & world');
    });

    check('acg-corpus detectStyle 正确将 jklgiZWYLlg 乐队翻唱与 list=RD 电台识别为 song', () => {
      const style = Acg.detectStyle({
        title: 'サムライハート(Some Like It Hot!!) / 一家Dumb Rock!',
        url: 'https://www.youtube.com/watch?v=jklgiZWYLlg&list=RDjklgiZWYLlg&start_radio=1'
      });
      assert.strictEqual(style, 'song');

      const yueSong = Acg.detectStyle({
        title: 'Beyond 海闊天空 廣東話',
        url: 'https://www.youtube.com/watch?v=abc12345678&list=RDabc12345678&start_radio=1'
      });
      assert.strictEqual(yueSong, 'yue');
    });

    check('background buildSubtitlePrompt 在歌曲模式要求听译人声歌词且不误跳', () => {
      const p = Bg.buildSubtitlePrompt({
        title: 'サムライハート(Some Like It Hot!!)',
        channel: '一家Dumb Rock!',
        pageUrl: 'https://www.youtube.com/watch?v=jklgiZWYLlg&list=RDjklgiZWYLlg&start_radio=1',
        styleMode: 'auto'
      });
      assert.ok(p.includes('人声演唱歌词'), p);
      assert.ok(!p.includes('若完全无说话声，返回'), p);
      assert.ok(p.includes('严禁把人声唱歌当背景音乐跳过'), p);
    });

    check('background Google 翻译辅助纯函数与 mergeSettings(translate) 正常', () => {
      assert.strictEqual(Bg.resolveEffectiveSourceLang(['サムライハート'], 'auto'), 'ja');
      assert.strictEqual(Bg.resolveEffectiveSourceLang(['Hello world'], 'auto'), 'auto');
      assert.strictEqual(Bg.parseClients5Response(['第一句', '第二句'], 2), '第一句\n第二句');
      assert.strictEqual(Bg.parseClients5Response([['Hello', 'en'], ['World', 'en']], 2), 'Hello\nWorld');
      const chunks = Bg.chunkForGoogleBatch(Array.from({ length: 25 }, (_, i) => 'Line ' + i));
      assert.strictEqual(chunks.length, 2);
      assert.strictEqual(chunks[0].length, 18);
      assert.strictEqual(chunks[1].length, 7);

      const merged = Bg.mergeSettings(Bg.DEFAULT_SETTINGS, { translate: { enabled: false } });
      assert.strictEqual(merged.translate.enabled, false);
      assert.strictEqual(merged.translate.translateTitles, true);
      assert.strictEqual(merged.translate.translateCaptions, true);
    });

    check('subtitle-roast loadExternalCues 载入自带字幕并支持导出 SRT', () => {
      const res = Roast.loadExternalCues('testcc12345', [
        { start: 0, end: 2.5, orig: 'Some like it hot!', zh: '有些人偏爱炽热！' }
      ], { source: 'yt-cc', lang: 'en', isAuto: false });
      assert.strictEqual(res.ok, true);
      assert.strictEqual(Roast.getStatus().source, 'yt-cc');
      assert.strictEqual(Roast.getStatus().cueCount, 1);
      const srt = Roast.exportSrt([{ start: 0, end: 2.5, orig: 'Some like it hot!', zh: '有些人偏爱炽热！' }], 'bilingual');
      assert.ok(srt.includes('有些人偏爱炽热！') && srt.includes('Some like it hot!'));
      Roast.onNavigate();
    });

    check('manifest v2.5.3 包含 Google 翻译域权限并按序注入 page-translate.js', () => {
      const mf = JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'));
      assert.strictEqual(mf.version, '2.5.3');
      assert.ok(mf.host_permissions.includes('https://translate.googleapis.com/*'));
      assert.ok(mf.host_permissions.includes('https://clients5.google.com/*'));
      const js = mf.content_scripts[0].js;
      const idxR = js.indexOf('subtitle-roast.js');
      const idxP = js.indexOf('page-translate.js');
      const idxC = js.indexOf('content.js');
      assert.ok(idxR >= 0 && idxP > idxR && idxC > idxP, JSON.stringify(js));
    });
  }

  // ---------- 23. v2.4.0 免费 LRCLIB 同步歌词库 & 本机离线 Whisper ----------
  {
    const Bg = require(path.join(pluginDir, 'background.js'));
    const Pt = require(path.join(pluginDir, 'page-translate.js'));
    const Roast = require(path.join(pluginDir, 'subtitle-roast.js'));

    check('cleanSongTitleForLyrics 清洗 YouTube 翻唱/MV 噪音并保留副标题核心词', () => {
      const info = Bg.cleanSongTitleForLyrics('サムライハート(Some Like It Hot!!) / 一家Dumb Rock! [Official Cover MV]', '一家Dumb Rock! - Topic');
      assert.ok(info.primaryQuery.includes('サムライハート'), info.primaryQuery);
      assert.ok(info.primaryQuery.includes('Some Like It Hot'), info.primaryQuery);
      assert.ok(!/official|cover|\bmv\b/i.test(info.primaryQuery), info.primaryQuery);
      assert.strictEqual(info.fallbackQuery, 'サムライハート');
    });

    check('pickBestLrcCandidate 在同名老歌与正确副标题版本间精准选中目标曲目', () => {
      const meta = Bg.cleanSongTitleForLyrics('サムライハート(Some Like It Hot!!)', 'SPYAIR');
      meta.duration = 191;
      const list = [
        { id: 1, trackName: 'サムライハート', artistName: '森口博子', duration: 259, syncedLyrics: '[00:26.89] 剣をかざして\n[00:33.46] My heart\n[00:40.59] 何を\n[00:43.99] 誰を' },
        { id: 2, trackName: 'サムライハート (Some Like It Hot!!)', artistName: 'SPYAIR', duration: 191, syncedLyrics: '[00:05.00] どっか上の空で\n[00:09.00] サムライハート\n[00:13.00] Hey hey\n[00:17.00] 燃えて' }
      ];
      const best = Bg.pickBestLrcCandidate(list, meta);
      assert.ok(best && best.id === 2, JSON.stringify(best));
    });

    check('parseLrcLyrics 支持多时间戳、offset 偏移与元数据过滤（Bg 与 Pt 一致）', () => {
      const lrc = '[ar:SPYAIR]\n[ti:Samurai Heart]\n[offset:500]\n[00:10.00][01:20.50] サビ歌詞だよ\n[00:14.20] 次の行\n';
      const c1 = Bg.parseLrcLyrics(lrc, 180);
      const c2 = Pt.parseLrcLyrics(lrc, 180);
      assert.deepStrictEqual(c1, c2);
      assert.strictEqual(c1.length, 3);
      assert.strictEqual(c1[0].start, 10.5);
      assert.strictEqual(c1[0].orig, 'サビ歌詞だよ');
      assert.strictEqual(c1[2].start, 81);
    });

    check('isLocalAsrEndpoint 仅放行本机地址并拒绝外网地址', () => {
      assert.strictEqual(Bg.isLocalAsrEndpoint('http://127.0.0.1:8091'), true);
      assert.strictEqual(Bg.isLocalAsrEndpoint('http://localhost:8091/v1'), true);
      assert.strictEqual(Bg.isLocalAsrEndpoint('https://evil.example.com/v1'), false);
      assert.strictEqual(Bg.isLocalAsrEndpoint('http://192.168.1.10:8091'), false);
    });

    check('extractLocalAsrCues 兼容 OpenAI verbose_json / cues / 纯文本', () => {
      const a = Bg.extractLocalAsrCues({ segments: [{ start: 0, end: 2.5, text: 'こんにちは' }] });
      assert.strictEqual(a.length, 1);
      assert.strictEqual(a[0].orig, 'こんにちは');
      const b = Bg.extractLocalAsrCues({ cues: [{ startSec: 1.2, endSec: 3.4, orig: 'Hello' }] });
      assert.strictEqual(b[0].start, 1.2);
      const c = Bg.extractLocalAsrCues({ text: 'Solo line' }, 5);
      assert.strictEqual(c[0].end, 5);
    });

    check('subtitle-roast 无 Key 时自动切 local 引擎并支持 ±0.5s 时间轴偏移', () => {
      Roast.applyConfig({ engine: 'auto', apiKey: '', localAsrEnabled: true });
      assert.strictEqual(Roast.getStatus().engine, 'local');
      Roast.applyConfig({ engine: 'auto', apiKey: 'AIzaTestKey', localAsrEnabled: true });
      assert.strictEqual(Roast.getStatus().engine, 'gemini');
      Roast.applyConfig({ engine: 'local', apiKey: 'AIzaTestKey', localAsrEnabled: true });
      assert.strictEqual(Roast.getStatus().engine, 'local');

      assert.strictEqual(Roast.nudgeOffset(0.5), 0.5);
      assert.strictEqual(Roast.nudgeOffset(-1.0), -0.5);
      assert.strictEqual(Roast.getStatus().offsetSec, -0.5);
      assert.strictEqual(Roast.resetOffset(), 0);
      Roast.applyConfig({ engine: 'auto', apiKey: '', localAsrEnabled: true });
    });

    check('manifest v2.5.3 含 lrclib 与 127.0.0.1:8091 权限、autoLocalAsr 默认开启且核心脚本零违规', () => {
      const mf = JSON.parse(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'));
      assert.strictEqual(mf.version, '2.5.3');
      assert.strictEqual(Bg.DEFAULT_SUBTITLE_SETTINGS.autoLocalAsr, true);
      assert.strictEqual(typeof Roast.maybeAutoStartLocalAsr, 'function');
      assert.ok(mf.host_permissions.includes('https://lrclib.net/*'));
      assert.ok(mf.host_permissions.includes('http://127.0.0.1:8091/*'));
      assert.ok(mf.host_permissions.includes('http://localhost:8091/*'));
      for (const f of ['i18n.js', 'content.js', 'subtitle-roast.js', 'page-translate.js', 'acg-corpus.js']) {
        const src = fs.readFileSync(path.join(pluginDir, f), 'utf8');
        assert.ok(!/\.innerHTML\b/.test(src), f + ' 不应引用 innerHTML');
        assert.ok(!/\.dataset\s*=/.test(src), f + ' 不应赋值 dataset');
      }
    });
  }

  // ---------- 24. v2.4.4 中国大陆建政内容屏蔽引擎（仅限大陆） + 恢复钩子 ----------
  {
    const Bg = require(path.join(pluginDir, 'background.js'));

    check('DEFAULT_SETTINGS 与 normalizeSettings 默认开启 hidePolitics 且保留显式 false', () => {
      assert.strictEqual(Bg.DEFAULT_SETTINGS.hidePolitics, true);
      assert.strictEqual(Bg.normalizeSettings({}).hidePolitics, true);
      assert.strictEqual(Bg.normalizeSettings({ hidePolitics: false }).hidePolitics, false);
    });

    check('mergeRecoveredSettings 无损合并恢复标签、权重与屏蔽词', () => {
      const merged = Bg.mergeRecoveredSettings(
        { favTags: ['新标签'], favWeights: { '新标签': 6 }, titleBlockKeywords: [], blockChannels: [] },
        { favTags: ['anime', 'アニメ', '漫画'], favWeights: { anime: 4, 'アニメ': 4, '漫画': 4 }, titleBlockKeywords: ['显卡'] }
      );
      assert.ok(merged.favTags.includes('anime') && merged.favTags.includes('新标签'));
      assert.strictEqual(merged.favWeights['新标签'], 6);
      assert.strictEqual(merged.favWeights.anime, 4);
      assert.ok(merged.titleBlockKeywords.includes('显卡'));
      assert.strictEqual(merged._recoveredDefault20261229, true);
    });

    const env = makeEnv(baseSettings({ hidePolitics: true }));
    vm.runInContext(code, env.sandbox);
    await tick();
    const I = env.sandbox.window.__ytoptInternals;

    check('中国大陆建政强特征（简中/繁中/英/日）与大陆建政频道直接命中并隐藏卡片', () => {
      const samples = [
        { title: '深度解析：中国时政与中南海权斗', channel: '某博主' },
        { title: '台海局勢與兩岸統一分析', channel: '某頻道' },
        { title: 'US China trade war and geopolitics explained', channel: 'WorldTalk' },
        { title: '【国際政治】台湾有事と中国共産党の行方', channel: 'ニュース解説' },
        { title: '今天聊聊这个热门话题', channel: '文昭谈古论今' },
        { title: 'Latest update on the situation', channel: 'China Uncensored' }
      ];
      for (const s of samples) {
        const hit = I.matchPolitics(s);
        assert.ok(hit && hit.score >= 4, '应命中大陆建政: ' + JSON.stringify(s));
        const c = makeCard(s);
        I.processCard(c.card);
        assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), 'politics', '应隐藏卡片: ' + s.title);
      }
    });

    check('中国大陆人物/机构与政治框架共现拦截，非中国大陆政治内容不屏蔽', () => {
      const blocked = [
        { title: '中国外交部回应美方关税制裁', channel: '财经观察' },
        { title: 'Beijing crackdown on censorship and human rights', channel: 'Daily Report' },
        { title: '习近平最新表态与中美外交局势', channel: '国际频道' }
      ];
      for (const s of blocked) {
        assert.ok(I.matchPolitics(s), '应命中大陆组合规则: ' + s.title);
      }
      const nonChinaPolitics = [
        { title: 'Trump announces new tariffs on Europe', channel: 'Daily News' },
        { title: '普京最新表态：俄乌停火与和谈条件', channel: '国际频道' },
        { title: '【日本政局】自民党総裁選と衆議院選挙', channel: 'ニュース解説' },
        { title: '台湾立法院蓝白合选情民调分析', channel: '台湾时事' },
        { title: 'Fox News: Senate midterm election debate', channel: 'Fox News' }
      ];
      for (const s of nonChinaPolitics) {
        assert.strictEqual(I.matchPolitics(s), null, '非中国大陆政治不应屏蔽: ' + s.title);
        const c = makeCard(s);
        I.processCard(c.card);
        assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), null);
      }
    });

    check('防误伤保护避免旅游 / 战略游戏 / 二次元 / 音乐被误隐藏', () => {
      const safe = [
        { title: '北京旅游攻略 故宫美食 Vlog', channel: '旅行日记' },
        { title: '【钢铁雄心4】中国开战 实况攻略', channel: 'P社玩家' },
        { title: 'SPYAIR - サムライハート Official MV', channel: 'SPYAIR' },
        { title: 'RTX 5090 深度评测 4K 游戏测试', channel: '科技评测' }
      ];
      for (const s of safe) {
        assert.strictEqual(I.matchPolitics(s), null, '防误伤失败: ' + s.title);
        const c = makeCard(s);
        I.processCard(c.card);
        assert.strictEqual(c.card.getAttribute('data-ytopt-hidden'), null);
      }
    });

    {
      const envFav = makeEnv(baseSettings({ hidePolitics: true, favTags: ['历史科普'], favWeights: { '历史科普': 8 } }));
      vm.runInContext(code, envFav.sandbox);
      await tick();
      const envOff = makeEnv(baseSettings({ hidePolitics: false }));
      vm.runInContext(code, envOff.sandbox);
      await tick();

      check('高权重喜欢标签（≥7）可覆盖建政屏蔽，关闭 hidePolitics 后不再隐藏', () => {
        const c1 = makeCard({ title: '中国时政评论 历史科普 特别篇', channel: '某博主' });
        envFav.sandbox.window.__ytoptInternals.processCard(c1.card);
        assert.strictEqual(c1.card.getAttribute('data-ytopt-hidden'), null);

        const c2 = makeCard({ title: '深度解析：中国时政与中南海权斗', channel: '文昭谈古论今' });
        envOff.sandbox.window.__ytoptInternals.processCard(c2.card);
        assert.strictEqual(c2.card.getAttribute('data-ytopt-hidden'), null);
      });
    }

    check('mergePositivePreferences 仅合并喜好与兴趣，严格忽略全部不感兴趣/屏蔽/黑名单字段', () => {
      const cur = Bg.normalizeSettings({
        favTags: ['已有喜欢'],
        favWeights: { '已有喜欢': 5 },
        disTags: ['原不喜欢'],
        titleBlockKeywords: ['原屏蔽'],
        blockChannels: ['@KeepBlocked'],
        dislikeTopics: { '原主题': 4 },
        watchLog: [{ vid: 'yt111111111', title: '原视频', kind: 'watch', ts: 100 }]
      });
      const src = {
        favTags: ['动画', '二次元精选'],
        favWeights: { '动画': 10, '已有喜欢': 3 },
        interestCustomClusters: [{ id: 'test_cluster_1', name: '测试兴趣簇', terms: ['词条A', '词条B'] }],
        interestExtra: ['扩展词A', '扩展词B'],
        interestEdits: { 'sig1': { terms: ['扩展词A'] } },
        learnedTags: { '二次元': 147 },
        watchLog: [
          { bvid: 'BV1good', title: '好视频', kind: 'watch', tags: ['二次元'], ts: 200 },
          { bvid: 'BV1bad', title: '不感兴趣视频', kind: 'dislike', tags: ['雷'], ts: 300 }
        ],
        interestModel: { k: 2, clusters: [{ id: 0, share: 0.6 }, { id: 1, share: 0.4 }] },
        // 负向字段：必须全部被忽略
        disTags: ['B站不喜欢'],
        titleBlockKeywords: ['B站屏蔽词'],
        blockChannels: ['@BiliBlock'],
        dislikeTopics: { 'B站主题': 99 },
        dislikeChannels: { 'B站厌恶': 9 },
        dislikeTags: { 'B站标签': 9 },
        dislikedTitles: ['不想看'],
        deletedDislikeWords: { '墓碑': 999 },
        suggestedKeywords: ['建议屏蔽'],
        recentActions: [{ id: 'a1', title: 'dislike' }],
        biliBlacklist: [{ mid: '123', name: '黑名单UP' }],
        localBlacklist: [{ mid: '456', name: '本地黑名单' }],
        spamAppeals: ['appeal']
      };
      const merged = Bg.mergePositivePreferences(cur, src);
      assert.ok(merged.favTags.includes('已有喜欢') && merged.favTags.includes('动画') && merged.favTags.includes('二次元精选'));
      assert.strictEqual(merged.favWeights['已有喜欢'], 5, '不应被较低权重覆盖');
      assert.strictEqual(merged.favWeights['动画'], 10);
      assert.strictEqual(merged.interestCustomClusters.length, 1);
      assert.strictEqual(merged.interestCustomClusters[0].name, '测试兴趣簇');
      assert.ok(merged.interestExtra.includes('扩展词A') && merged.interestExtra.includes('扩展词B'));
      assert.strictEqual(merged.learnedTags['二次元'], 147);
      assert.strictEqual(merged.watchLog.length, 2, '仅保留正向 watchLog，排除 dislike');
      assert.ok(merged.watchLog.every(w => w.kind !== 'dislike'));
      assert.strictEqual(merged.interestModel.clusters.length, 2);
      // 负向字段必须 100% 保持 cur 原值，绝对不被污染
      assert.deepStrictEqual(merged.disTags, ['原不喜欢']);
      assert.deepStrictEqual(merged.titleBlockKeywords, ['原屏蔽']);
      assert.deepStrictEqual(merged.blockChannels, ['@KeepBlocked']);
      assert.deepStrictEqual(merged.dislikeTopics, { '原主题': 4 });
      assert.deepStrictEqual(merged.dislikeChannels, {});
      assert.deepStrictEqual(merged.dislikeTags, {});
      assert.deepStrictEqual(merged.dislikedTitles, []);
      assert.deepStrictEqual(merged.deletedDislikeWords, {});
      assert.deepStrictEqual(merged.suggestedKeywords, []);
      assert.deepStrictEqual(merged.recentActions, []);
      assert.deepStrictEqual(merged.spamAppeals, []);
    });

    check('options.html 与 popup.html 包含建政屏蔽开关与仅导入喜好偏好按钮', () => {
      const optHtml = fs.readFileSync(path.join(pluginDir, 'options.html'), 'utf8');
      const popHtml = fs.readFileSync(path.join(pluginDir, 'popup.html'), 'utf8');
      assert.ok(optHtml.includes('id="row-hide-politics"'), 'options.html 缺少 row-hide-politics');
      assert.ok(optHtml.includes('id="opt-hide-politics"'), 'options.html 缺少 opt-hide-politics');
      assert.ok(optHtml.includes('id="import-prefs-only"'), 'options.html 缺少 import-prefs-only');
      assert.ok(popHtml.includes('id="row-hide-politics"'), 'popup.html 缺少 row-hide-politics');
      assert.ok(popHtml.includes('id="q-hide-politics"'), 'popup.html 缺少 q-hide-politics');
    });

    {
      const envLang = makeEnv(baseSettings({ hidePolitics: true, hideTitleBlock: true, titleBlockKeywords: ['剧透'] }));
      vm.runInContext(code, envLang.sandbox);
      await tick();
      const IL = envLang.sandbox.window.__ytoptInternals;
      const X = envLang.sandbox.XI18N;
      const polCard = makeCard({ title: '深度解析：中国时政与中南海权斗', channel: '某博主' });
      const kwCard = makeCard({ title: '剧透预警：最终话剧情分析', channel: '某动漫频道' });
      const polCardJa = makeCard({ title: '【国際政治】台湾有事と中国共産党の行方', channel: 'ニュース解説' });
      const polCardTw = makeCard({ title: '中共黨魁中南海權鬥最新內幕分析', channel: '時政評論' });

      check('建政隐藏仅在 zh-CN 界面启用，切换 zh-TW/en/ja 立即恢复建政卡片且保留其他屏蔽', () => {
        assert.strictEqual(X.getLang(), 'zh-CN');
        assert.strictEqual(IL.isPoliticsEnabled(), true);
        IL.processCard(polCard.card);
        IL.processCard(kwCard.card);
        assert.strictEqual(polCard.card.getAttribute('data-ytopt-hidden'), 'politics');
        assert.strictEqual(kwCard.card.getAttribute('data-ytopt-hidden'), 'keyword');

        X.setLang('zh-TW');
        assert.strictEqual(IL.isPoliticsEnabled(), false);
        assert.strictEqual(polCard.card.getAttribute('data-ytopt-hidden'), null);
        assert.strictEqual(polCard.card.style.display, '');
        assert.strictEqual(kwCard.card.getAttribute('data-ytopt-hidden'), 'keyword');
        IL.processCard(polCardTw.card);
        assert.strictEqual(polCardTw.card.getAttribute('data-ytopt-hidden'), null);

        X.setLang('en');
        assert.strictEqual(IL.isPoliticsEnabled(), false);
        IL.processCard(polCard.card);
        assert.strictEqual(polCard.card.getAttribute('data-ytopt-hidden'), null);

        X.setLang('ja');
        assert.strictEqual(IL.isPoliticsEnabled(), false);
        IL.processCard(polCardJa.card);
        assert.strictEqual(polCardJa.card.getAttribute('data-ytopt-hidden'), null);

        X.setLang('zh-CN');
        assert.strictEqual(IL.isPoliticsEnabled(), true);
        IL.processCard(polCard.card);
        assert.strictEqual(polCard.card.getAttribute('data-ytopt-hidden'), 'politics');
      });
    }

    // ---- 首页网格自动补位与新版 Shorts 货架清理 ----
    {
      const makeGridEl = (tag, opts = {}) => {
        const classes = new Set(opts.classes || []);
        const attrs = Object.assign({}, opts.attrs || {});
        const el = {
          tagName: tag.toUpperCase(),
          children: opts.children || [],
          parentElement: null,
          style: Object.assign({}, opts.style || {}),
          classList: {
            add(c) { classes.add(c); },
            remove(c) { classes.delete(c); },
            contains(c) { return classes.has(c); }
          },
          getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
          setAttribute(k, v) { attrs[k] = String(v); },
          removeAttribute(k) { delete attrs[k]; },
          hasAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k); },
          matches(sel) {
            return sel.split(',').some(part => {
              const s = part.trim();
              if (s === 'ytd-rich-grid-renderer') return el.tagName === 'YTD-RICH-GRID-RENDERER';
              if (s === 'ytd-rich-grid-row') return el.tagName === 'YTD-RICH-GRID-ROW';
              if (s === '#contents' || s === '#contents.ytd-rich-grid-renderer') return el.getAttribute('id') === 'contents';
              if (s === '[data-ytopt-hidden]') return el.hasAttribute('data-ytopt-hidden');
              if (s === '[data-ytopt-order]') return el.hasAttribute('data-ytopt-order');
              if (s === 'ytd-rich-section-renderer') return el.tagName === 'YTD-RICH-SECTION-RENDERER';
              if (s === 'ytd-rich-shelf-renderer:not([is-shorts])') return el.tagName === 'YTD-RICH-SHELF-RENDERER' && !el.hasAttribute('is-shorts');
              if (s === 'ytd-rich-item-renderer:not([data-ytopt-hidden])') return el.tagName === 'YTD-RICH-ITEM-RENDERER' && !el.hasAttribute('data-ytopt-hidden');
              if (s === 'ytm-shorts-lockup-view-model' || s === 'ytm-shorts-lockup-view-model-v2') return el.tagName === s.toUpperCase();
              if (s === 'a[href^="/shorts/"]') return el.tagName === 'A' && String(el.getAttribute('href') || '').startsWith('/shorts/');
              return false;
            });
          },
          querySelectorAll(sel) {
            const out = [];
            const walk = (n) => {
              (n.children || []).forEach(ch => {
                if (ch.matches && ch.matches(sel)) out.push(ch);
                walk(ch);
              });
            };
            walk(el);
            return out;
          },
          querySelector(sel) {
            if (sel === ':scope > #contents') {
              return (el.children || []).find(ch => ch.getAttribute && ch.getAttribute('id') === 'contents') || null;
            }
            const found = el.querySelectorAll(sel);
            return found.length ? found[0] : null;
          },
          closest(sel) {
            let cur = el;
            while (cur) {
              if (cur.matches && cur.matches(sel)) return cur;
              cur = cur.parentElement;
            }
            return null;
          }
        };
        el.children.forEach(ch => { ch.parentElement = el; });
        return el;
      };

      check('reflowHomeGrid 在存在 ytd-rich-grid-row 且有隐藏卡片时启用 .ytopt-grid-reflow，unhideAll 后清理', () => {
        const c1 = makeGridEl('ytd-rich-item-renderer');
        const c2 = makeGridEl('ytd-rich-item-renderer');
        const rowInner = makeGridEl('div', { attrs: { id: 'contents' }, children: [c1, c2] });
        const row = makeGridEl('ytd-rich-grid-row', { children: [rowInner] });
        const contents = makeGridEl('div', { attrs: { id: 'contents' }, children: [row] });
        const grid = makeGridEl('ytd-rich-grid-renderer', { attrs: { 'items-per-row': '3' }, children: [contents] });

        const env = makeEnv({ enabled: true });
        env.sandbox.document.querySelectorAll = (sel) => {
          if (sel === 'ytd-rich-grid-renderer') return [grid];
          if (sel === 'ytd-rich-grid-renderer.ytopt-grid-reflow') return grid.classList.contains('ytopt-grid-reflow') ? [grid] : [];
          if (sel === '[data-ytopt-hidden]') return grid.querySelectorAll('[data-ytopt-hidden]');
          if (sel === '[data-ytopt-order]') return grid.querySelectorAll('[data-ytopt-order]');
          return [];
        };
        vm.runInContext(fs.readFileSync(path.join(pluginDir, 'content.js'), 'utf8'), env.sandbox);
        const IL = env.sandbox.window.__ytoptInternals;
        IL.hideCard(c2, 'manual');
        IL.reflowHomeGrid();
        assert.strictEqual(grid.classList.contains('ytopt-grid-reflow'), true);
        IL.unhideAll();
        assert.strictEqual(grid.classList.contains('ytopt-grid-reflow'), false);
        assert.strictEqual(c2.getAttribute('data-ytopt-hidden'), null);
      });

      check('reflowHomeGrid 通过 CSS order 将分隔架后卡片前补填满残行，零 DOM 搬运', () => {
        const cards = [1, 2, 3, 4, 5, 6, 7].map(i => makeGridEl('ytd-rich-item-renderer', { attrs: { id: 'c' + i } }));
        const hiddenCard = makeGridEl('ytd-rich-item-renderer', { attrs: { id: 'ch' } });
        const barrier = makeGridEl('ytd-rich-section-renderer', { attrs: { id: 'sec' } });
        const children = [cards[0], cards[1], cards[2], cards[3], cards[4], hiddenCard, barrier, cards[5], cards[6]];
        const contents = makeGridEl('div', { attrs: { id: 'contents' }, children });
        const grid = makeGridEl('ytd-rich-grid-renderer', { attrs: { 'items-per-row': '3' }, children: [contents] });

        const env = makeEnv({ enabled: true });
        env.sandbox.document.querySelectorAll = (sel) => {
          if (sel === 'ytd-rich-grid-renderer') return [grid];
          if (sel === 'ytd-rich-grid-renderer.ytopt-grid-reflow') return grid.classList.contains('ytopt-grid-reflow') ? [grid] : [];
          if (sel === '[data-ytopt-order]') return grid.querySelectorAll('[data-ytopt-order]');
          return [];
        };
        vm.runInContext(fs.readFileSync(path.join(pluginDir, 'content.js'), 'utf8'), env.sandbox);
        const IL = env.sandbox.window.__ytoptInternals;
        IL.hideCard(hiddenCard, 'manual');
        IL.reflowHomeGrid();

        const orderOf = (el) => Number(el.style.order);
        assert.ok(orderOf(cards[5]) > 0 && orderOf(barrier) > 0, '应设置 CSS order');
        assert.ok(orderOf(cards[5]) < orderOf(barrier), '分隔架后的第 6 张卡片应被前补到分隔架之前');
        assert.ok(orderOf(cards[6]) > orderOf(barrier), '第 7 张卡片应留在分隔架之后');
        assert.strictEqual(contents.children.indexOf(cards[5]), 7, '不应搬运任何 DOM 节点');
      });

      check('processShorts 隐藏新版 grid-shelf-view-model Shorts 货架及其外层空 section', () => {
        const shortLink = makeGridEl('a', { attrs: { href: '/shorts/abc123' } });
        const shelf = makeGridEl('grid-shelf-view-model', { children: [shortLink] });
        const sec = makeGridEl('ytd-rich-section-renderer', { children: [shelf] });

        const env = makeEnv({ enabled: true, hideShorts: true });
        env.sandbox.document.querySelectorAll = (sel) => {
          if (sel === 'grid-shelf-view-model') return [shelf];
          return [];
        };
        vm.runInContext(fs.readFileSync(path.join(pluginDir, 'content.js'), 'utf8'), env.sandbox);
        const IL = env.sandbox.window.__ytoptInternals;
        IL.setSettings({ enabled: true, hideShorts: true });
        IL.processShorts();
        assert.strictEqual(shelf.getAttribute('data-ytopt-hidden'), 'shorts');
        assert.strictEqual(sec.getAttribute('data-ytopt-hidden'), 'shorts');
      });
    }
  }

  console.log('\n' + (failed ? '❌ 有测试失败' : '✅ 全部通过') + '（' + passed + ' 项）');
})();

// ---------------- 设置页运行环境 ----------------
function makeOptionsEnv(settings) {
  const sent = [];
  const byId = {};
  const doc = {
    getElementById(id) {
      if (!byId[id]) byId[id] = makeEl({ id });
      return byId[id];
    },
    querySelector() { return makeEl({}); },
    querySelectorAll() { return []; },
    createElement() { return makeEl({}); },
    addEventListener() {},
    body: makeEl({})
  };
  const sandbox = {
    console: { log() {}, warn() {}, error() {} },
    window: {},
    document: doc,
    location: { href: 'chrome-extension://x/options.html' },
    setTimeout, clearTimeout,
    JSON, Math, Date, Number, String, Object, Array, RegExp, Promise, Error,
    chrome: {
      runtime: {
        lastError: null,
        getManifest: () => ({ version: '1.0.0' }),
        sendMessage(msg) {
          sent.push(msg);
          if (msg.type === 'getSettings') return Promise.resolve({ ok: true, settings: JSON.parse(JSON.stringify(settings)) });
          return Promise.resolve({ ok: true });
        }
      }
    }
  };
  sandbox.window.document = doc;
  vm.createContext(sandbox);
  const i18nCode = fs.readFileSync(path.join(pluginDir, 'i18n.js'), 'utf8');
  vm.runInContext(i18nCode, sandbox);
  return { sandbox, sent };
}
