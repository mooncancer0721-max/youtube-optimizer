// YouTube 优化助手 v2.5.0 - 设置页逻辑
(function () {
  'use strict';

  const InterestML = (typeof window !== 'undefined' && window.YtInterestML) ? window.YtInterestML : null;
  const Enhancer = (typeof window !== 'undefined' && window.YtEnhancer) ? window.YtEnhancer : null;
  const SubtitleRoast = (typeof window !== 'undefined' && window.YtSubtitleRoast) ? window.YtSubtitleRoast : null;
  const AcgCorpus = (typeof window !== 'undefined' && window.YtAcgCorpus) ? window.YtAcgCorpus : null;

  function getI18n() {
    if (typeof globalThis !== 'undefined' && globalThis.XI18N) return globalThis.XI18N;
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

  const DEFAULT_SUBTITLE = {
    enabled: true,
    engine: 'auto',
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
  const DEFAULT_TRANSLATE = {
    enabled: true,
    translateTitles: true,
    translateComments: true,
    translateDesc: true,
    translateCaptions: true,
    autoLyrics: true,
    targetLang: 'zh-CN',
    bilingual: true
  };
  const KNOWN_SUB_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-4-hydrogen', 'gemini-3.8-flash'];

  const DEFAULT_ENH_PARAMS = (Enhancer && Enhancer.PARAM_DEFAULTS) ? Enhancer.PARAM_DEFAULTS : {
    sharpness: 0.6, contrast: 0.04, saturation: 0.05, brightness: 0.02,
    hdrStrength: 0, denoise: 0.2, repair: 0.35, detail: 0.12, dither: 1,
    deblock: 0.45, temporal: 0.22, dvMode: 0, dvStrength: 0.85,
    renderScale: 1.0, vibrance: 0.08, toneCurve: 0.03,
    dynLevels: 1, autoPerf: 1, dlMode: 0, dlStrength: 0.6, dlCap: 1440
  };

  let settings = null;
  let i18nBound = false;
  const $ = (id) => document.getElementById(id);
  const on = (id, ev, fn) => { const el = $(id); if (el && el.addEventListener) el.addEventListener(ev, fn); };

  function makeEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = String(text);
    return el;
  }

  function makeEmpty(text) {
    return makeEl('div', 'empty', text);
  }

  function norm(s) { return String(s == null ? '' : s).trim().toLowerCase(); }
  function send(msg) {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch (e) {
      return Promise.resolve(null);
    }
  }

  function showStatus(text, ok) {
    const el = $('save-status');
    if (!el) return;
    el.textContent = text;
    el.style.color = ok === false ? '#ff6b6b' : '#4ade80';
    clearTimeout(showStatus._t);
    showStatus._t = setTimeout(() => { el.textContent = ''; }, 3000);
  }

  function ensureShape(s) {
    const out = s && typeof s === 'object' ? s : {};
    if (typeof out.enabled !== 'boolean') out.enabled = true;
    if (typeof out.hideRelated !== 'boolean') out.hideRelated = true;
    if (typeof out.markFav !== 'boolean') out.markFav = true;
    if (typeof out.dislikeSuppress !== 'boolean') out.dislikeSuppress = true;
    if (typeof out.hideShorts !== 'boolean') out.hideShorts = false;
    if (typeof out.hideBlack !== 'boolean') out.hideBlack = true;
    if (typeof out.hideTitleBlock !== 'boolean') out.hideTitleBlock = true;
    if (typeof out.hidePolitics !== 'boolean') out.hidePolitics = true;
    if (typeof out.hideDis !== 'boolean') out.hideDis = true;
    if (typeof out.interestLearning !== 'boolean') out.interestLearning = true;
    if (typeof out.markInterest !== 'boolean') out.markInterest = true;
    if (!Number.isFinite(Number(out.interestMinScore))) out.interestMinScore = 0.45;
    ['titleBlockKeywords', 'blockChannels', 'disTags', 'favTags', 'dislikedTitles',
      'suggestedKeywords', 'recentActions', 'titleTypoIgnored', 'watchLog',
      'interestHidden', 'interestExtra', 'interestCustomClusters', 'spamAppeals'].forEach(k => {
      if (!Array.isArray(out[k])) out[k] = [];
    });
    ['dislikeTopics', 'dislikeChannels', 'dislikeTags', 'favWeights',
      'deletedDislikeWords', 'learnedTags', 'interestEdits', 'exploreStats'].forEach(k => {
      if (!out[k] || typeof out[k] !== 'object' || Array.isArray(out[k])) out[k] = {};
    });
    out.insight = Object.assign({ commentGuard: true, spamFoldAt: 0.55, explore: 0.2, summary: true, frameType: true }, out.insight || {});
    const enh = out.enhancer && typeof out.enhancer === 'object' ? out.enhancer : {};
    out.enhancer = Object.assign({ enabled: false, preset: 'off', autoBrightness: true, paramsVersion: 7 }, enh, {
      paramsVersion: 7,
      params: Object.assign({}, DEFAULT_ENH_PARAMS, enh.params || {})
    });
    out.subtitle = Object.assign({}, DEFAULT_SUBTITLE, out.subtitle && typeof out.subtitle === 'object' ? out.subtitle : {});
    out.translate = Object.assign({}, DEFAULT_TRANSLATE, out.translate && typeof out.translate === 'object' ? out.translate : {});
    return out;
  }

  function syncApiKeyToggleLabel() {
    const inp = $('sub-api-key');
    const btn = $('sub-api-key-toggle');
    if (!inp || !btn) return;
    btn.textContent = inp.type === 'text' ? _t('common.hide', null, '隐藏') : _t('common.show', null, '显示');
  }

  function syncPoliticsVisibility() {
    const i18n = getI18n();
    const isZh = !i18n || typeof i18n.getLang !== 'function' || i18n.getLang() === 'zh-CN';
    const row = $('row-hide-politics') || ($('opt-hide-politics') && $('opt-hide-politics').closest && $('opt-hide-politics').closest('.row'));
    if (row) {
      row.hidden = !isZh;
      row.style.display = isZh ? '' : 'none';
    }
  }

  function bindI18nSync() {
    const i18n = getI18n();
    if (i18nBound || !i18n || typeof i18n.onChange !== 'function') return;
    i18nBound = true;
    i18n.onChange(() => {
      syncPoliticsVisibility();
      if (!settings) return;
      const glossaryEl = $('sub-custom-glossary');
      const glossaryText = glossaryEl ? glossaryEl.value : (settings.subtitle && settings.subtitle.customGlossary) || '';
      updateCorpusStatsUI(glossaryText);
      syncApiKeyToggleLabel();
      renderAll();
    });
  }

  async function load() {
    const i18n = getI18n();
    if (i18n && typeof i18n.init === 'function') {
      try { await i18n.init(); } catch (_e) { /* ignore */ }
    }
    bindI18nSync();
    const r = await send({ type: 'getSettings' });
    settings = ensureShape(r && r.ok ? r.settings : null);
    try {
      const verEl = $('ext-version');
      if (verEl && chrome.runtime && chrome.runtime.getManifest) {
        verEl.textContent = 'v' + chrome.runtime.getManifest().version;
      }
    } catch (e) { /* ignore */ }
    fillForm();
    renderAll();
    bindEvents();
    bindStorageSync();
  }

  function fillForm() {
    const setChk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
    const setVal = (id, v) => { const el = $(id); if (el) el.value = String(v); };
    const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = String(v); };

    setChk('opt-enabled', settings.enabled);
    setChk('opt-related', settings.hideRelated !== false);
    setChk('opt-mark', settings.markFav !== false);
    setChk('opt-suppress', settings.dislikeSuppress !== false);
    setChk('opt-hide-shorts', settings.hideShorts);
    setChk('opt-hide-black', settings.hideBlack !== false);
    setChk('opt-hide-title', settings.hideTitleBlock !== false);
    setChk('opt-hide-politics', settings.hidePolitics !== false);
    syncPoliticsVisibility();
    setChk('opt-hide-dis', settings.hideDis !== false);

    setChk('opt-mark-interest', settings.markInterest !== false);
    setChk('opt-interest-learning', settings.interestLearning !== false);
    const thr = Math.round((Number(settings.interestMinScore) || 0.45) * 100);
    setVal('interest-threshold', thr);
    setTxt('interest-threshold-val', thr);

    const ins = settings.insight || {};
    setChk('opt-comment-guard', ins.commentGuard !== false);
    const spamPct = Math.round((Number.isFinite(Number(ins.spamFoldAt)) ? Number(ins.spamFoldAt) : 0.55) * 100);
    setVal('opt-spam-fold', spamPct);
    setTxt('opt-spam-fold-val', spamPct + '%');
    setChk('opt-summary', ins.summary !== false);
    setChk('opt-frame-type', ins.frameType !== false);
    const expPct = Math.round((Number.isFinite(Number(ins.explore)) ? Number(ins.explore) : 0.2) * 100);
    setVal('opt-explore', expPct);
    setTxt('opt-explore-val', expPct + '%');

    fillEnhancerForm();
    fillSubtitleForm();
  }

  function fillSubtitleForm() {
    const sub = Object.assign({}, DEFAULT_SUBTITLE, settings.subtitle || {});
    const tr = Object.assign({}, DEFAULT_TRANSLATE, settings.translate || {});
    const setChk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
    const setVal = (id, v) => { const el = $(id); if (el) el.value = String(v); };

    setChk('tr-enabled', tr.enabled !== false);
    setChk('tr-titles', tr.translateTitles !== false);
    setChk('tr-comments', tr.translateComments !== false);
    setChk('tr-desc', tr.translateDesc !== false);
    setChk('tr-captions', tr.translateCaptions !== false);
    setChk('tr-auto-lyrics', tr.autoLyrics !== false);
    setChk('tr-bilingual', tr.bilingual !== false);

    setVal('sub-engine', sub.engine || 'auto');
    setChk('sub-local-asr-enabled', sub.localAsrEnabled !== false);
    setChk('sub-auto-local-asr', sub.autoLocalAsr !== false);
    setVal('sub-local-asr-url', sub.localAsrUrl || 'http://127.0.0.1:8091');

    setVal('sub-api-key', sub.apiKey || '');
    setVal('sub-base-url', sub.baseUrl || DEFAULT_SUBTITLE.baseUrl);
    setVal('sub-api-mode', sub.apiMode || 'auto');
    setChk('sub-enabled', sub.enabled !== false);
    setVal('sub-display-mode', sub.displayMode || 'bilingual');
    setVal('sub-style-mode', sub.styleMode || 'auto');
    setVal('sub-custom-glossary', sub.customGlossary || '');
    updateCorpusStatsUI(sub.customGlossary || '');
    setVal('sub-segment-sec', sub.segmentSec || 300);
    setVal('sub-live-chunk-sec', sub.liveChunkSec || 8);
    setChk('sub-audio-only', sub.audioOnly !== false);
    setChk('sub-auto-fallback', sub.autoFallbackLive !== false);
    setVal('sub-font-size', sub.fontSize || 20);
    if ($('val-sub-font-size')) $('val-sub-font-size').textContent = String(sub.fontSize || 20);

    const modelSel = $('sub-model');
    const modelCustom = $('sub-model-custom');
    const curModel = sub.model || DEFAULT_SUBTITLE.model;
    if (KNOWN_SUB_MODELS.includes(curModel)) {
      if (modelSel) modelSel.value = curModel;
      if (modelCustom) { modelCustom.style.display = 'none'; modelCustom.value = ''; }
    } else {
      if (modelSel) modelSel.value = 'custom';
      if (modelCustom) { modelCustom.style.display = 'inline-block'; modelCustom.value = curModel; }
    }
    syncApiKeyToggleLabel();
  }

  function readSubtitleModel() {
    const sel = $('sub-model');
    const custom = $('sub-model-custom');
    if (sel && sel.value === 'custom') {
      return (custom && custom.value ? custom.value : '').trim() || DEFAULT_SUBTITLE.model;
    }
    return (sel && sel.value) ? sel.value : DEFAULT_SUBTITLE.model;
  }

  function updateCorpusStatsUI(customText) {
    const statsEl = $('sub-corpus-stats');
    if (statsEl && AcgCorpus && typeof AcgCorpus.getStats === 'function') {
      const st = AcgCorpus.getStats();
      const totalShots = (st.fewShotAcg || 0) + (st.fewShotSong || 0) + (st.fewShotEn || 0) + (st.fewShotYue || 0) + (st.fewShotNan || 0);
      statsEl.textContent = _t('opt.sub.corpusStats', {
        total: st.totalGlossary,
        vtuber: st.vtuberCount,
        acg: st.acgCount,
        song: st.songCount,
        en: st.enCount || 0,
        yue: st.yueCount || 0,
        nan: st.nanCount || 0,
        shots: totalShots
      });
    }
    const cntEl = $('sub-glossary-count');
    if (cntEl && AcgCorpus && typeof AcgCorpus.parseCustomGlossary === 'function') {
      cntEl.textContent = String(AcgCorpus.parseCustomGlossary(customText || '').length);
    }
  }

  async function ensureHostPermission(baseUrl) {
    if (typeof chrome === 'undefined' || !chrome.permissions || !chrome.permissions.request) return true;
    try {
      const u = new URL(baseUrl || DEFAULT_SUBTITLE.baseUrl);
      if (u.hostname === 'generativelanguage.googleapis.com') return true;
      const origin = u.origin + '/*';
      const has = await chrome.permissions.contains({ origins: [origin] }).catch(() => false);
      if (has) return true;
      return await chrome.permissions.request({ origins: [origin] }).catch(() => false);
    } catch (_e) {
      return true;
    }
  }

  const ENH_RANGE_KEYS = [
    ['sharpness', 2], ['contrast', 2], ['saturation', 2], ['vibrance', 2],
    ['brightness', 2], ['toneCurve', 2], ['detail', 2], ['denoise', 2],
    ['repair', 2], ['deblock', 2], ['temporal', 2], ['hdrStrength', 2],
    ['dvStrength', 2], ['dlStrength', 2], ['dlCap', 0]
  ];

  function fillEnhancerForm() {
    const enh = settings.enhancer || { enabled: false, preset: 'off', autoBrightness: true, params: DEFAULT_ENH_PARAMS };
    const p = enh.params || DEFAULT_ENH_PARAMS;
    const setChk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
    const setVal = (id, v) => { const el = $(id); if (el) el.value = String(v); };

    setChk('enh-enabled', enh.enabled);
    setChk('enh-auto-brightness', enh.autoBrightness !== false);
    setChk('enh-dither', Number(p.dither) > 0.5);
    setChk('enh-dynLevels', Number(p.dynLevels) > 0.5);
    setChk('enh-autoPerf', Number(p.autoPerf) > 0.5);
    setVal('enh-dvMode', Number(p.dvMode) > 0.5 ? '1' : '0');
    setVal('enh-dlMode', String(Math.round(Number(p.dlMode) || 0)));
    setVal('enh-renderScale', String(Number(p.renderScale) || 1));

    ENH_RANGE_KEYS.forEach(([k, dec]) => {
      const val = Number.isFinite(Number(p[k])) ? Number(p[k]) : DEFAULT_ENH_PARAMS[k];
      setVal('enh-' + k, val);
      const lbl = $('val-' + k);
      if (lbl) lbl.textContent = dec > 0 ? val.toFixed(dec) : String(Math.round(val));
    });

    const activePreset = enh.enabled ? (enh.preset || 'balanced') : 'off';
    document.querySelectorAll('#enh-preset-row .preset').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.preset === activePreset);
    });
  }

  async function save(extra) {
    const payload = Object.assign({
      enabled: settings.enabled,
      hideRelated: settings.hideRelated,
      markFav: settings.markFav,
      dislikeSuppress: settings.dislikeSuppress,
      hideShorts: settings.hideShorts,
      hideBlack: settings.hideBlack,
      hideTitleBlock: settings.hideTitleBlock,
      hideDis: settings.hideDis,
      titleBlockKeywords: settings.titleBlockKeywords,
      blockChannels: settings.blockChannels,
      disTags: settings.disTags,
      favTags: settings.favTags,
      favWeights: settings.favWeights,
      dislikeTopics: settings.dislikeTopics,
      dislikeChannels: settings.dislikeChannels,
      dislikeTags: settings.dislikeTags,
      deletedDislikeWords: settings.deletedDislikeWords,
      suggestedKeywords: settings.suggestedKeywords,
      recentActions: settings.recentActions,
      dislikedTitles: settings.dislikedTitles,
      learnedTags: settings.learnedTags,
      titleTypoIgnored: settings.titleTypoIgnored,
      watchLog: settings.watchLog,
      interestModel: settings.interestModel,
      interestLearning: settings.interestLearning,
      markInterest: settings.markInterest,
      interestMinScore: settings.interestMinScore,
      interestEdits: settings.interestEdits,
      interestHidden: settings.interestHidden,
      interestExtra: settings.interestExtra,
      interestCustomClusters: settings.interestCustomClusters,
      insight: settings.insight,
      exploreStats: settings.exploreStats,
      spamAppeals: settings.spamAppeals,
      enhancer: settings.enhancer,
      subtitle: settings.subtitle
    }, extra || {});
    const r = await send({ type: 'saveSettings', settings: payload });
    if (r && r.ok === false) showStatus(_t('opt.msg.saveFailed', { error: r.error || '' }), false);
    return r;
  }

  async function saveAndRender(msg) {
    await save();
    renderAll();
    if (msg) showStatus(msg);
  }

  // ============ 通用 chips ============
  function renderChips(listId, countId, items, cls, onRemove) {
    const list = $(listId);
    if (!list) return;
    list.textContent = '';
    const arr = items || [];
    if (countId && $(countId)) $(countId).textContent = arr.length;
    if (!arr.length) {
      list.appendChild(makeEmpty(_t('common.empty')));
      return;
    }
    arr.forEach((word) => {
      const chip = makeEl('span', 'chip ' + (cls || ''));
      chip.appendChild(makeEl('span', '', word));
      const x = makeEl('span', 'x', '✕');
      x.title = _t('common.delete');
      x.addEventListener('click', () => onRemove(word));
      chip.appendChild(x);
      list.appendChild(chip);
    });
  }

  function addFromInput(inputId, field) {
    const input = $(inputId);
    if (!input) return;
    const raw = (input.value || '').trim();
    if (!raw) return;
    const words = raw.split(/[,，;；\n]+/).map(s => s.trim()).filter(Boolean);
    const cur = settings[field] || [];
    const seen = new Set(cur.map(norm));
    words.forEach(w => { if (!seen.has(norm(w))) { cur.push(w); seen.add(norm(w)); } });
    settings[field] = cur;
    input.value = '';
    saveAndRender(_t('opt.msg.added'));
  }

  // ============ 错字提示（移植自 bilibili-optimizer） ============
  const CJK_WORD_RE = /^[\u4e00-\u9fa5]{2,6}$/;
  function oneCharApart(a, b) {
    if (a === b || a.length !== b.length) return false;
    let diff = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i] && ++diff > 1) return false;
    return diff === 1;
  }
  function renderTitleTypo() {
    const box = $('title-typo');
    if (!box) return;
    box.textContent = '';
    const ignored = new Set((settings.titleTypoIgnored || []).map(norm));
    const learned = Object.entries(settings.learnedTags || {}).filter(([, n]) => Number(n) >= 2);
    if (!learned.length) return;

    (settings.titleBlockKeywords || []).forEach(kw => {
      if (!CJK_WORD_RE.test(kw) || ignored.has(norm(kw))) return;
      if (learned.some(([t]) => norm(t) === norm(kw))) return;
      let best = null;
      learned.forEach(([t, n]) => {
        if (CJK_WORD_RE.test(t) && oneCharApart(kw, t) && (!best || n > best.n)) best = { t, n };
      });
      if (!best) return;
      const row = makeEl('div', 'typo-row');
      const msg = makeEl('span');
      msg.appendChild(makeEl('span', '', _t('opt.msg.typoRow', { kw })));
      msg.appendChild(makeEl('b', '', best.t));
      msg.appendChild(makeEl('span', '', _t('opt.msg.typoRowEnd')));
      const fixBtn = makeEl('button', 'btn mini', _t('opt.msg.typoFixBtn', { word: best.t }));
      fixBtn.type = 'button';
      fixBtn.setAttribute('data-act', 'fix');
      fixBtn.addEventListener('click', () => {
        settings.titleBlockKeywords = settings.titleBlockKeywords.map(x => x === kw ? best.t : x);
        settings.titleBlockKeywords = [...new Set(settings.titleBlockKeywords)];
        saveAndRender(_t('opt.msg.typoFixed', { word: best.t }));
      });
      const ignBtn = makeEl('button', 'btn mini', _t('opt.msg.typoIgnoreBtn'));
      ignBtn.type = 'button';
      ignBtn.setAttribute('data-act', 'ignore');
      ignBtn.addEventListener('click', () => {
        settings.titleTypoIgnored.push(kw);
        saveAndRender(_t('opt.msg.typoIgnored'));
      });
      row.appendChild(msg);
      row.appendChild(fixBtn);
      row.appendChild(ignBtn);
      box.appendChild(row);
    });
  }

  // ============ 词条墓碑逻辑（保持原有契约） ============
  function markDeleted(word) {
    if (!settings.deletedDislikeWords) settings.deletedDislikeWords = {};
    const key = norm(word);
    const existing = Object.keys(settings.deletedDislikeWords).find(k => norm(k) === key);
    settings.deletedDislikeWords[existing || word] = Date.now();
  }

  function restoreDeletedWord(word) {
    const key = norm(word);
    let hit = false;
    Object.keys(settings.deletedDislikeWords || {}).forEach(k => {
      if (norm(k) === key) { delete settings.deletedDislikeWords[k]; hit = true; }
    });
    return hit;
  }

  function removeWordEverywhere(word) {
    const key = norm(word);
    const hit = { topics: 0, tags: 0 };
    Object.keys(settings.dislikeTopics || {}).forEach(k => {
      if (norm(k) === key) { delete settings.dislikeTopics[k]; hit.topics++; }
    });
    Object.keys(settings.dislikeTags || {}).forEach(k => {
      if (norm(k) === key) { delete settings.dislikeTags[k]; hit.tags++; }
    });
    markDeleted(word);
    return hit;
  }

  // ============ 渲染全部 ============
  function renderAll() {
    renderChips('title-list', 'title-count', settings.titleBlockKeywords, 'tag', (w) => {
      settings.titleBlockKeywords = (settings.titleBlockKeywords || []).filter(x => x !== w);
      settings.titleTypoIgnored = (settings.titleTypoIgnored || []).filter(x => norm(x) !== norm(w));
      saveAndRender(_t('opt.msg.kwDeleted', { word: w }));
    });
    renderTitleTypo();

    renderChips('channel-list', 'channel-count', settings.blockChannels, 'chan', (w) => {
      settings.blockChannels = (settings.blockChannels || []).filter(x => x !== w);
      saveAndRender(_t('opt.msg.chDeleted', { word: w }));
    });

    renderChips('dis-list', 'dis-count', settings.disTags, 'dis', (w) => {
      settings.disTags = (settings.disTags || []).filter(x => x !== w);
      saveAndRender(_t('opt.msg.disDeleted', { word: w }));
    });

    renderFav();
    renderTopics();
    renderDTags();
    renderDeleted();
    renderSug();
    renderRecent();
    renderLearned();
    renderInterest();
    renderInsight();
    renderSubtitleCache();
  }

  async function renderSubtitleCache() {
    const list = $('sub-cache-list');
    const countEl = $('sub-cache-count');
    if (!list) return;
    const r = await send({ type: 'listSubtitleCache' });
    const items = (r && r.ok && Array.isArray(r.items)) ? r.items : [];
    if (countEl) countEl.textContent = items.length;
    list.textContent = '';
    if (!items.length) {
      list.appendChild(makeEmpty(_t('opt.msg.cacheEmpty')));
      return;
    }
    items.forEach(it => {
      const row = makeEl('div', 'recent-row');
      const when = it.updatedAt ? new Date(it.updatedAt) : null;
      const time = when ? (when.getMonth() + 1) + '-' + when.getDate() + ' ' +
        String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') : '';
      const main = makeEl('div', 'recent-main');
      const tDiv = makeEl('div', 'recent-title', it.title || it.vid);
      tDiv.title = it.title || it.vid;
      const srcLabel = it.source === 'live' ? _t('opt.msg.cacheSrcLive') : _t('opt.msg.cacheSrcFull');
      const mDiv = makeEl('div', 'recent-meta', _t('opt.msg.cacheMeta', {
        vid: it.vid,
        count: it.cueCount || 0,
        source: srcLabel,
        time: time ? ' · ' + time : ''
      }));
      main.appendChild(tDiv);
      main.appendChild(mDiv);

      const expBtn = makeEl('button', 'btn mini', _t('common.exportSrt'));
      expBtn.type = 'button';
      expBtn.addEventListener('click', async () => {
        const res = await send({ type: 'getSubtitleCache', vid: it.vid });
        if (!res || !res.ok || !res.entry || !Array.isArray(res.entry.cues) || !SubtitleRoast) return;
        const srt = SubtitleRoast.exportSrt(res.entry.cues, settings.subtitle.displayMode || 'bilingual');
        if (!srt) return;
        const blob = new Blob(['\uFEFF' + srt], { type: 'application/x-subrip;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = it.vid + '.srt';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });

      const delBtn = makeEl('button', 'btn mini', _t('common.delete'));
      delBtn.type = 'button';
      delBtn.addEventListener('click', async () => {
        await send({ type: 'deleteSubtitleCache', vid: it.vid });
        renderSubtitleCache();
        showStatus(_t('opt.msg.cacheDeleted', { vid: it.vid }));
      });

      row.appendChild(main);
      row.appendChild(expBtn);
      row.appendChild(delBtn);
      list.appendChild(row);
    });
  }

  function favWeightOfLocal(tag) {
    const key = norm(tag);
    for (const [k, v] of Object.entries(settings.favWeights || {})) {
      if (norm(k) !== key) continue;
      const n = Math.round(Number(v));
      return Number.isFinite(n) && n > 0 ? Math.min(10, Math.max(1, n)) : 4;
    }
    return 4;
  }

  function renderFav() {
    const list = $('fav-list');
    if (!list) return;
    const arr = settings.favTags || [];
    if ($('fav-count')) $('fav-count').textContent = arr.length;
    list.textContent = '';
    if (!arr.length) { list.appendChild(makeEmpty(_t('common.empty'))); return; }
    arr.forEach((tag) => {
      const chip = makeEl('span', 'chip fav');
      chip.appendChild(makeEl('span', '', tag));
      const input = makeEl('input', 'w');
      input.type = 'number';
      input.min = '1';
      input.max = '10';
      input.value = String(favWeightOfLocal(tag));
      input.addEventListener('change', () => {
        const v = Math.min(10, Math.max(1, Math.round(Number(input.value) || 4)));
        input.value = v;
        const key = Object.keys(settings.favWeights || {}).find(k => norm(k) === norm(tag)) || tag;
        settings.favWeights[key] = v;
        saveAndRender(_t('opt.msg.weightChanged', { val: v }));
      });
      const x = makeEl('span', 'x', '✕');
      x.title = _t('common.delete');
      x.addEventListener('click', () => {
        settings.favTags = (settings.favTags || []).filter(x2 => x2 !== tag);
        const key = Object.keys(settings.favWeights || {}).find(k => norm(k) === norm(tag));
        if (key) delete settings.favWeights[key];
        saveAndRender(_t('opt.msg.favDeleted', { tag }));
      });
      chip.appendChild(input);
      chip.appendChild(x);
      list.appendChild(chip);
    });
  }

  function renderTopics() {
    const list = $('topic-list');
    if (!list) return;
    const entries = Object.entries(settings.dislikeTopics || {}).sort((a, b) => b[1] - a[1]);
    if ($('topic-count')) $('topic-count').textContent = entries.length;
    list.textContent = '';
    if (!entries.length) { list.appendChild(makeEmpty(_t('opt.msg.topicsEmpty'))); return; }
    entries.forEach(([word, weight]) => {
      const chip = makeEl('span', 'chip dis');
      chip.appendChild(makeEl('span', '', word));
      chip.appendChild(makeEl('span', 'cnt', '×' + weight));
      const x = makeEl('span', 'x', '✕');
      x.title = _t('common.delete');
      x.addEventListener('click', () => {
        removeWordEverywhere(word);
        saveAndRender(_t('opt.msg.wordDeletedTomb', { word }));
      });
      chip.appendChild(x);
      list.appendChild(chip);
    });
  }

  function renderDTags() {
    const list = $('dtag-list');
    if (!list) return;
    const entries = Object.entries(settings.dislikeTags || {}).sort((a, b) => b[1] - a[1]);
    if ($('dtag-count')) $('dtag-count').textContent = entries.length;
    list.textContent = '';
    if (!entries.length) { list.appendChild(makeEmpty(_t('opt.msg.recordsEmpty'))); return; }
    entries.forEach(([word, count]) => {
      const chip = makeEl('span', 'chip');
      chip.appendChild(makeEl('span', '', word));
      chip.appendChild(makeEl('span', 'cnt', '×' + count));
      const plus = makeEl('span', 'plus', '＋');
      plus.title = _t('opt.msg.addDislikeTitle');
      plus.addEventListener('click', () => {
        settings.dislikeTopics[word] = Math.max(Number(settings.dislikeTopics[word]) || 0, 4);
        restoreDeletedWord(word);
        saveAndRender(_t('opt.msg.dtagAdded', { word }));
      });
      const x = makeEl('span', 'x', '✕');
      x.title = _t('common.delete');
      x.addEventListener('click', () => {
        removeWordEverywhere(word);
        saveAndRender(_t('opt.msg.wordDeletedTomb', { word }));
      });
      chip.appendChild(plus);
      chip.appendChild(x);
      list.appendChild(chip);
    });
  }

  function renderDeleted() {
    const list = $('deleted-list');
    if (!list) return;
    const entries = Object.entries(settings.deletedDislikeWords || {}).sort((a, b) => b[1] - a[1]);
    if ($('deleted-count')) $('deleted-count').textContent = entries.length;
    list.textContent = '';
    if (!entries.length) { list.appendChild(makeEmpty(_t('opt.msg.deletedEmpty'))); return; }
    entries.forEach(([word]) => {
      const chip = makeEl('span', 'chip deleted-word');
      chip.appendChild(makeEl('span', '', word));
      const rest = makeEl('span', 'restore', _t('common.restore'));
      rest.title = _t('common.restore');
      rest.addEventListener('click', () => {
        restoreDeletedWord(word);
        saveAndRender(_t('opt.msg.wordRestored', { word }));
      });
      chip.appendChild(rest);
      list.appendChild(chip);
    });
  }

  function renderSug() {
    const list = $('sug-list');
    if (!list) return;
    const arr = settings.suggestedKeywords || [];
    if ($('sug-count')) $('sug-count').textContent = arr.length;
    list.textContent = '';
    if (!arr.length) { list.appendChild(makeEmpty(_t('opt.msg.sugEmpty'))); return; }
    arr.forEach((word) => {
      const chip = makeEl('span', 'chip sug');
      chip.appendChild(makeEl('span', '', word));
      const ok = makeEl('span', 'ok', '✓');
      ok.title = _t('common.accept');
      ok.addEventListener('click', () => {
        settings.titleBlockKeywords = [...new Set([...(settings.titleBlockKeywords || []), word])];
        settings.suggestedKeywords = (settings.suggestedKeywords || []).filter(x => x !== word);
        saveAndRender(_t('opt.msg.sugAccepted', { word }));
      });
      const x = makeEl('span', 'x', '✕');
      x.title = _t('common.ignore');
      x.addEventListener('click', () => {
        settings.suggestedKeywords = (settings.suggestedKeywords || []).filter(x => x !== word);
        saveAndRender(_t('opt.msg.ignored'));
      });
      chip.appendChild(ok);
      chip.appendChild(x);
      list.appendChild(chip);
    });
  }

  function renderRecent() {
    const list = $('recent-list');
    if (!list) return;
    const arr = (settings.recentActions || []).slice().reverse();
    if ($('recent-count')) $('recent-count').textContent = arr.length;
    list.textContent = '';
    if (!arr.length) { list.appendChild(makeEmpty(_t('opt.msg.recordsEmpty'))); return; }
    arr.forEach((a) => {
      const row = makeEl('div', 'recent-row');
      const when = a.ts ? new Date(a.ts) : null;
      const time = when ? (when.getMonth() + 1) + '-' + when.getDate() + ' ' +
        String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') : '';
      const topics = Object.keys(a.topics || {});
      const detail = [
        topics.length ? _t('opt.msg.recentTopics', { topics: topics.slice(0, 4).join('、') }) : '',
        a.channel ? _t('opt.msg.recentChannel', { channel: a.channel }) : ''
      ].filter(Boolean).join(' · ');
      const main = makeEl('div', 'recent-main');
      const titleDiv = makeEl('div', 'recent-title', a.title || _t('common.untitled'));
      titleDiv.title = a.title || '';
      const metaDiv = makeEl('div', 'recent-meta', (time ? time + ' ' : '') + detail);
      main.appendChild(titleDiv);
      main.appendChild(metaDiv);
      const undoBtn = makeEl('button', 'btn mini', _t('common.undo'));
      undoBtn.type = 'button';
      undoBtn.addEventListener('click', () => undo(a.id));
      row.appendChild(main);
      row.appendChild(undoBtn);
      list.appendChild(row);
    });
  }

  function undo(id) {
    const list = settings.recentActions || [];
    const idx = list.findIndex(a => a && a.id === id);
    if (idx < 0) return;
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
    saveAndRender(_t('opt.msg.undone'));
  }

  function renderLearned() {
    const list = $('learned-list');
    if (!list) return;
    const entries = Object.entries(settings.learnedTags || {}).sort((a, b) => b[1] - a[1]).slice(0, 60);
    if ($('learned-count')) $('learned-count').textContent = Object.keys(settings.learnedTags || {}).length;
    list.textContent = '';
    if (!entries.length) { list.appendChild(makeEmpty(_t('opt.msg.learnedEmpty'))); return; }
    entries.forEach(([tag, cnt]) => {
      const chip = makeEl('span', 'chip');
      chip.appendChild(makeEl('span', '', tag));
      chip.appendChild(makeEl('span', 'cnt', '×' + cnt));
      const ok = makeEl('span', 'ok', '❤');
      ok.title = _t('opt.msg.addFavTitle');
      ok.addEventListener('click', () => {
        if (!settings.favTags.some(t => norm(t) === norm(tag))) settings.favTags.push(tag);
        if (!settings.favWeights[tag]) settings.favWeights[tag] = 4;
        saveAndRender(_t('opt.msg.favAdded', { tag }));
      });
      const x = makeEl('span', 'x', '✕');
      x.title = _t('opt.msg.addDisTitle');
      x.addEventListener('click', () => {
        if (!settings.disTags.some(t => norm(t) === norm(tag))) settings.disTags.push(tag);
        saveAndRender(_t('opt.msg.disAdded', { tag }));
      });
      chip.appendChild(ok);
      chip.appendChild(x);
      list.appendChild(chip);
    });
  }

  // ============ 兴趣聚类渲染 ============
  function renderInterest() {
    const log = settings.watchLog || [];
    const model = settings.interestModel;
    const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = String(v); };

    setTxt('interest-samples', log.length);
    setTxt('interest-k', model && Array.isArray(model.clusters) ? model.clusters.length : '-');
    setTxt('interest-sil', model && typeof model.silhouette === 'number' ? model.silhouette.toFixed(2) : '-');
    setTxt('interest-ranker', model && model.ranker && model.ranker.samples ? model.ranker.samples : '-');
    setTxt('interest-updated', model && model.updatedAt
      ? new Date(model.updatedAt).toTimeString().slice(0, 5) : '-');

    const clusterList = $('interest-cluster-list');
    if (clusterList) {
      clusterList.textContent = '';
      const hidden = new Set(settings.interestHidden || []);
      const all = (model && Array.isArray(model.clusters)) ? model.clusters : [];
      const visible = all.filter(c => {
        if (c && c.custom) return false;
        const sig = InterestML ? InterestML.clusterSignature(c) : String(c.id);
        return !hidden.has(sig);
      });
      setTxt('interest-cluster-count', visible.length);
      if (!visible.length) {
        clusterList.appendChild(makeEmpty(_t('opt.msg.clustersEmpty')));
      } else {
        visible.forEach(c => {
          const sig = InterestML ? InterestML.clusterSignature(c) : String(c.id);
          const terms = InterestML ? InterestML.editableTerms(c, settings.interestEdits || {}) : (c.terms || []);
          const card = makeEl('div', 'cluster-card');
          const share = model && model.corpusSize ? Math.round(((c.size || 0) / Math.max(1, model.corpusSize)) * 100) : 0;
          const head = makeEl('div', 'cluster-head');
          head.appendChild(makeEl('b', '', c.label || _t('opt.msg.clusterFallback', { id: c.id })));
          head.appendChild(makeEl('span', 'cluster-share', _t('opt.msg.clusterShare', { size: c.size || 0, share })));
          const delBtn = makeEl('button', 'btn mini', _t('opt.msg.delCluster'));
          delBtn.type = 'button';
          delBtn.setAttribute('data-act', 'del-cluster');
          delBtn.addEventListener('click', () => {
            if (!settings.interestHidden.includes(sig)) settings.interestHidden.push(sig);
            saveAndRender(_t('opt.msg.clusterHidden'));
          });
          head.appendChild(delBtn);

          const tBox = makeEl('div', 'cluster-terms');
          terms.forEach(term => {
            const name = typeof term === 'string' ? term : (term && term.term) || '';
            if (!name) return;
            const chip = makeEl('span', 'chip term-edit');
            const nm = makeEl('span', 'nm', name);
            nm.title = _t('opt.msg.termRenameTitle');
            nm.addEventListener('click', () => {
              const renamed = prompt(_t('opt.msg.termRenamePrompt'), name);
              if (!renamed || !renamed.trim()) return;
              const next = terms.map(x => {
                const s = typeof x === 'string' ? x : x.term;
                return s === name ? renamed.trim() : s;
              }).filter(Boolean);
              settings.interestEdits[sig] = { terms: next, updatedAt: Date.now() };
              saveAndRender(_t('opt.msg.termRenamed', { name: renamed.trim() }));
            });
            const x = makeEl('span', 'x', '✕');
            x.title = _t('common.delete');
            x.addEventListener('click', () => {
              const next = terms.map(x2 => typeof x2 === 'string' ? x2 : x2.term).filter(x2 => x2 && x2 !== name);
              settings.interestEdits[sig] = { terms: next, updatedAt: Date.now() };
              saveAndRender(_t('opt.msg.termRemoved', { name }));
            });
            chip.appendChild(nm);
            chip.appendChild(x);
            tBox.appendChild(chip);
          });

          card.appendChild(head);
          card.appendChild(tBox);
          if (Array.isArray(c.examples) && c.examples.length) {
            card.appendChild(makeEl('div', 'cluster-examples', c.examples.slice(0, 2).join(' · ')));
          }
          clusterList.appendChild(card);
        });
      }
    }

    // 手动兴趣簇
    const customList = $('interest-custom-list');
    if (customList) {
      const customs = settings.interestCustomClusters || [];
      setTxt('interest-custom-count', customs.length);
      customList.textContent = '';
      if (!customs.length) {
        customList.appendChild(makeEmpty(_t('opt.msg.customEmpty')));
      } else {
        customs.forEach((c, idx) => {
          const card = makeEl('div', 'cluster-card');
          const head = makeEl('div', 'cluster-head');
          head.appendChild(makeEl('b', '', c.name || _t('opt.msg.unnamed')));
          head.appendChild(makeEl('span', 'cluster-share', _t('opt.msg.customTermCount', { count: (c.terms || []).length })));
          const btn = makeEl('button', 'btn mini', _t('common.delete'));
          btn.type = 'button';
          btn.addEventListener('click', () => {
            settings.interestCustomClusters.splice(idx, 1);
            saveAndRender(_t('opt.msg.customDeleted'));
          });
          head.appendChild(btn);
          card.appendChild(head);
          card.appendChild(makeEl('div', 'cluster-examples', (c.terms || []).join('、')));
          customList.appendChild(card);
        });
      }
    }

    // 已删除簇
    const hiddenWrap = $('interest-hidden');
    const hiddenList = $('interest-hidden-list');
    if (hiddenWrap && hiddenList) {
      const hs = settings.interestHidden || [];
      hiddenWrap.style.display = hs.length ? 'block' : 'none';
      setTxt('interest-hidden-count', hs.length);
      hiddenList.textContent = '';
      hs.forEach(sig => {
        const chip = makeEl('span', 'chip deleted-word');
        chip.appendChild(makeEl('span', '', sig));
        const rest = makeEl('span', 'restore', _t('common.restore'));
        rest.addEventListener('click', () => {
          settings.interestHidden = settings.interestHidden.filter(x => x !== sig);
          saveAndRender(_t('opt.msg.clusterRestored'));
        });
        chip.appendChild(rest);
        hiddenList.appendChild(chip);
      });
    }

    // 推送词条
    const pushBox = $('interest-push-terms');
    if (pushBox) {
      const merged = InterestML ? InterestML.pushTerms(model, settings.interestEdits || {}, settings.interestExtra || []) : (settings.interestExtra || []);
      setTxt('interest-push-count', merged.length);
      pushBox.textContent = '';
      if (!merged.length) {
        pushBox.appendChild(makeEmpty(_t('opt.msg.pushEmpty')));
      } else {
        merged.slice(0, 80).forEach(item => {
          const t = typeof item === 'string' ? item : (item && item.term) || '';
          if (!t) return;
          const isExtra = (settings.interestExtra || []).some(e => norm(e) === norm(t));
          const chip = makeEl('span', 'chip' + (isExtra ? ' fav' : ''));
          chip.appendChild(makeEl('span', '', t));
          if (isExtra) {
            const x = makeEl('span', 'x', '✕');
            x.title = _t('common.delete');
            x.addEventListener('click', () => {
              settings.interestExtra = settings.interestExtra.filter(e => norm(e) !== norm(t));
              saveAndRender(_t('opt.msg.extraRemoved', { term: t }));
            });
            chip.appendChild(x);
          }
          pushBox.appendChild(chip);
        });
      }
    }
  }

  function renderInsight() {
    const list = $('insight-appeals');
    if (!list) return;
    const arr = settings.spamAppeals || [];
    if ($('appeals-count')) $('appeals-count').textContent = arr.length;
    list.textContent = '';
    if (!arr.length) { list.appendChild(makeEmpty(_t('opt.msg.appealsEmpty'))); return; }
    arr.slice().reverse().forEach((text, revIdx) => {
      const realIdx = arr.length - 1 - revIdx;
      const row = makeEl('div', 'recent-row');
      const main = makeEl('div', 'recent-main');
      main.appendChild(makeEl('div', 'recent-title', text));
      const btn = makeEl('button', 'btn mini', _t('common.remove'));
      btn.type = 'button';
      btn.addEventListener('click', () => {
        settings.spamAppeals.splice(realIdx, 1);
        saveAndRender(_t('opt.msg.appealRemoved'));
      });
      row.appendChild(main);
      row.appendChild(btn);
      list.appendChild(row);
    });
  }

  function rebuildInterest() {
    const status = $('interest-status');
    if (!InterestML) {
      if (status) status.textContent = _t('opt.msg.mlMissing');
      return;
    }
    const log = settings.watchLog || [];
    if (log.length < 6) {
      if (status) status.textContent = _t('opt.msg.needMoreSamples', { count: log.length });
      return;
    }
    try {
      const negatives = (settings.recentActions || []).map(a => ({
        title: a.title || '', tags: Object.keys(a.tags || {}), author: a.channel || ''
      }));
      const built = InterestML.buildProfile(log, { negatives });
      if (!built || !built.ok || !built.profile) {
        if (status) status.textContent = _t('opt.msg.trainFailed', { error: (built && built.error) || _t('common.unknownError') });
        return;
      }
      const profile = built.profile;
      profile.corpusSize = log.length;
      profile.updatedAt = Date.now();
      const custom = settings.interestCustomClusters || [];
      settings.interestModel = custom.length ? InterestML.mergeCustomClusters(profile, custom) : profile;
      saveAndRender(_t('opt.msg.trainedToast', { count: (settings.interestModel.clusters || []).length }));
      if (status) status.textContent = _t('opt.msg.trained');
    } catch (e) {
      if (status) status.textContent = _t('opt.msg.trainFailed', { error: e.message });
    }
  }

  function applyEnhancerPreset(presetName) {
    const key = (Enhancer && Enhancer.PRESETS && Enhancer.PRESETS[presetName]) ? presetName : 'off';
    const presetObj = (Enhancer && Enhancer.PRESETS && Enhancer.PRESETS[key]) || {};
    settings.enhancer = Object.assign({}, settings.enhancer || {}, {
      enabled: key !== 'off',
      preset: key,
      paramsVersion: 7,
      params: Object.assign({}, DEFAULT_ENH_PARAMS, presetObj)
    });
    fillEnhancerForm();
    saveAndRender(key === 'off' ? _t('opt.msg.enhOff') : _t('opt.msg.enhPresetSwitched', { preset: key }));
  }

  // ============ 事件绑定 ============
  function bindEvents() {
    on('opt-enabled', 'change', (e) => { settings.enabled = e.target.checked; saveAndRender(e.target.checked ? _t('opt.msg.filterOn') : _t('opt.msg.filterOff')); });
    on('opt-related', 'change', (e) => { settings.hideRelated = e.target.checked; saveAndRender(); });
    on('opt-mark', 'change', (e) => { settings.markFav = e.target.checked; saveAndRender(); });
    on('opt-suppress', 'change', (e) => { settings.dislikeSuppress = e.target.checked; saveAndRender(); });
    on('opt-hide-shorts', 'change', (e) => { settings.hideShorts = e.target.checked; saveAndRender(); });
    on('opt-hide-black', 'change', (e) => { settings.hideBlack = e.target.checked; saveAndRender(); });
    on('opt-hide-title', 'change', (e) => { settings.hideTitleBlock = e.target.checked; saveAndRender(); });
    on('opt-hide-politics', 'change', (e) => { settings.hidePolitics = e.target.checked; saveAndRender(e.target.checked ? _t('opt.msg.politicsOn') : _t('opt.msg.politicsOff')); });
    on('opt-hide-dis', 'change', (e) => { settings.hideDis = e.target.checked; saveAndRender(); });

    on('title-add', 'click', () => addFromInput('title-input', 'titleBlockKeywords'));
    on('title-input', 'keydown', (e) => { if (e.key === 'Enter') $('title-add').click(); });
    on('channel-add', 'click', () => addFromInput('channel-input', 'blockChannels'));
    on('channel-input', 'keydown', (e) => { if (e.key === 'Enter') $('channel-add').click(); });
    on('dis-add', 'click', () => addFromInput('dis-input', 'disTags'));
    on('dis-input', 'keydown', (e) => { if (e.key === 'Enter') $('dis-add').click(); });
    on('fav-add', 'click', () => {
      const input = $('fav-input');
      const raw = (input && input.value || '').trim();
      if (!raw) return;
      raw.split(/[,，;；\n]+/).map(s => s.trim()).filter(Boolean).forEach(w => {
        const key = Object.keys(settings.favWeights || {}).find(k => norm(k) === norm(w));
        if (!(settings.favTags || []).some(t => norm(t) === norm(w))) settings.favTags.push(w);
        if (!key) settings.favWeights[w] = 4;
      });
      input.value = '';
      saveAndRender(_t('opt.msg.favAddedToast'));
    });
    on('fav-input', 'keydown', (e) => { if (e.key === 'Enter') $('fav-add').click(); });

    on('title-clear', 'click', () => {
      if (!(settings.titleBlockKeywords || []).length || !confirm(_t('opt.msg.confirmClearKw'))) return;
      settings.titleBlockKeywords = []; settings.titleTypoIgnored = [];
      saveAndRender(_t('opt.msg.cleared'));
    });
    on('channel-clear', 'click', () => {
      if (!(settings.blockChannels || []).length || !confirm(_t('opt.msg.confirmClearCh'))) return;
      settings.blockChannels = [];
      saveAndRender(_t('opt.msg.cleared'));
    });
    on('topic-clear', 'click', () => {
      if (!Object.keys(settings.dislikeTopics || {}).length || !confirm(_t('opt.msg.confirmClearTopics'))) return;
      settings.dislikeTopics = {}; settings.dislikeChannels = {};
      settings.recentActions = []; settings.suggestedKeywords = [];
      saveAndRender(_t('opt.msg.topicsCleared'));
    });
    on('dtag-clear', 'click', () => {
      if (!Object.keys(settings.dislikeTags || {}).length || !confirm(_t('opt.msg.confirmClearDTags'))) return;
      settings.dislikeTags = {};
      saveAndRender(_t('opt.msg.dtagsCleared'));
    });
    on('sug-accept-all', 'click', () => {
      if (!(settings.suggestedKeywords || []).length) return;
      settings.titleBlockKeywords = [...new Set([...(settings.titleBlockKeywords || []), ...settings.suggestedKeywords])];
      settings.suggestedKeywords = [];
      saveAndRender(_t('opt.msg.sugAcceptedAll'));
    });
    on('sug-clear', 'click', () => { settings.suggestedKeywords = []; saveAndRender(_t('opt.msg.sugCleared')); });
    on('recent-undo-last', 'click', () => {
      const list = settings.recentActions || [];
      if (list.length) undo(list[list.length - 1].id);
    });
    on('recent-clear', 'click', () => {
      if (!(settings.recentActions || []).length || !confirm(_t('opt.msg.confirmClearRecent'))) return;
      settings.recentActions = [];
      saveAndRender(_t('opt.msg.recentCleared'));
    });

    // 兴趣聚类事件
    on('opt-mark-interest', 'change', (e) => { settings.markInterest = e.target.checked; saveAndRender(); });
    on('opt-interest-learning', 'change', (e) => { settings.interestLearning = e.target.checked; saveAndRender(); });
    on('interest-threshold', 'input', (e) => {
      const v = Number(e.target.value) || 45;
      if ($('interest-threshold-val')) $('interest-threshold-val').textContent = String(v);
      settings.interestMinScore = v / 100;
    });
    on('interest-threshold', 'change', () => saveAndRender(_t('opt.msg.thresholdUpdated')));
    on('interest-rebuild', 'click', rebuildInterest);
    on('interest-clear', 'click', () => {
      if (!confirm(_t('opt.msg.confirmClearInterest'))) return;
      settings.watchLog = []; settings.interestModel = null; settings.exploreStats = {};
      saveAndRender(_t('opt.msg.interestCleared'));
    });
    on('interest-custom-add', 'click', () => {
      const name = ($('interest-custom-name').value || '').trim();
      const rawTerms = ($('interest-custom-terms').value || '').trim();
      const terms = rawTerms.split(/[,，;；]+/).map(s => s.trim()).filter(s => s.length >= 2);
      const st = $('interest-custom-status');
      if (!name || !terms.length) {
        if (st) st.textContent = _t('opt.msg.customNeedFields');
        return;
      }
      settings.interestCustomClusters.push({ id: 'c-' + Date.now().toString(36), name, terms });
      $('interest-custom-name').value = '';
      $('interest-custom-terms').value = '';
      if (st) st.textContent = _t('opt.msg.customCreated', { name });
      saveAndRender(_t('opt.msg.customCreatedToast'));
    });
    on('interest-hidden-restore-all', 'click', () => {
      settings.interestHidden = [];
      saveAndRender(_t('opt.msg.allClustersRestored'));
    });
    on('interest-push-add-btn', 'click', () => {
      const input = $('interest-push-add');
      const v = (input && input.value || '').trim();
      if (v.length < 2) return;
      if (!settings.interestExtra.some(e => norm(e) === norm(v))) settings.interestExtra.push(v);
      input.value = '';
      saveAndRender(_t('opt.msg.pushAdded'));
    });

    // 本地洞察事件
    on('opt-comment-guard', 'change', (e) => { settings.insight.commentGuard = e.target.checked; saveAndRender(); });
    on('opt-spam-fold', 'input', (e) => {
      const v = Number(e.target.value) || 55;
      if ($('opt-spam-fold-val')) $('opt-spam-fold-val').textContent = v + '%';
      settings.insight.spamFoldAt = v / 100;
    });
    on('opt-spam-fold', 'change', () => saveAndRender(_t('opt.msg.thresholdUpdated')));
    on('opt-summary', 'change', (e) => { settings.insight.summary = e.target.checked; saveAndRender(); });
    on('opt-frame-type', 'change', (e) => { settings.insight.frameType = e.target.checked; saveAndRender(); });
    on('opt-explore', 'input', (e) => {
      const v = Number(e.target.value) || 0;
      if ($('opt-explore-val')) $('opt-explore-val').textContent = v + '%';
      settings.insight.explore = v / 100;
    });
    on('opt-explore', 'change', () => saveAndRender(_t('opt.msg.exploreUpdated')));
    on('insight-appeals-clear', 'click', () => {
      if (!(settings.spamAppeals || []).length || !confirm(_t('opt.msg.confirmClearAppeals'))) return;
      settings.spamAppeals = [];
      saveAndRender(_t('opt.msg.appealsCleared'));
    });

    // 画质增强事件
    on('enh-enabled', 'change', (e) => {
      settings.enhancer.enabled = e.target.checked;
      if (e.target.checked && settings.enhancer.preset === 'off') {
        applyEnhancerPreset('balanced');
        return;
      }
      fillEnhancerForm();
      saveAndRender(e.target.checked ? _t('opt.msg.enhOn') : _t('opt.msg.enhOff'));
    });
    on('enh-auto-brightness', 'change', (e) => { settings.enhancer.autoBrightness = e.target.checked; saveAndRender(); });
    on('enh-dither', 'change', (e) => { settings.enhancer.params.dither = e.target.checked ? 1 : 0; saveAndRender(); });
    on('enh-dynLevels', 'change', (e) => { settings.enhancer.params.dynLevels = e.target.checked ? 1 : 0; saveAndRender(); });
    on('enh-autoPerf', 'change', (e) => { settings.enhancer.params.autoPerf = e.target.checked ? 1 : 0; saveAndRender(); });
    on('enh-dvMode', 'change', (e) => { settings.enhancer.params.dvMode = Number(e.target.value) ? 1 : 0; saveAndRender(); });
    on('enh-dlMode', 'change', (e) => { settings.enhancer.params.dlMode = Number(e.target.value) || 0; saveAndRender(); });
    on('enh-renderScale', 'change', (e) => { settings.enhancer.params.renderScale = Number(e.target.value) || 1; saveAndRender(); });
    on('enh-reset', 'click', () => {
      settings.enhancer.params = Object.assign({}, DEFAULT_ENH_PARAMS);
      fillEnhancerForm();
      saveAndRender(_t('opt.msg.enhReset'));
    });

    document.querySelectorAll('#enh-preset-row .preset').forEach(btn => {
      btn.addEventListener('click', () => applyEnhancerPreset(btn.dataset.preset));
    });

    ENH_RANGE_KEYS.forEach(([k, dec]) => {
      on('enh-' + k, 'input', (e) => {
        const v = Number(e.target.value) || 0;
        settings.enhancer.params[k] = v;
        const lbl = $('val-' + k);
        if (lbl) lbl.textContent = dec > 0 ? v.toFixed(dec) : String(Math.round(v));
      });
      on('enh-' + k, 'change', () => save());
    });

    // 免 Key 谷歌自动翻译事件
    on('tr-enabled', 'change', (e) => { settings.translate.enabled = e.target.checked; saveAndRender(e.target.checked ? _t('opt.msg.trEnabled') : _t('opt.msg.trDisabled')); });
    on('tr-titles', 'change', (e) => { settings.translate.translateTitles = e.target.checked; saveAndRender(); });
    on('tr-comments', 'change', (e) => { settings.translate.translateComments = e.target.checked; saveAndRender(); });
    on('tr-desc', 'change', (e) => { settings.translate.translateDesc = e.target.checked; saveAndRender(); });
    on('tr-captions', 'change', (e) => { settings.translate.translateCaptions = e.target.checked; saveAndRender(); });
    on('tr-auto-lyrics', 'change', (e) => { settings.translate.autoLyrics = e.target.checked; saveAndRender(); });
    on('tr-bilingual', 'change', (e) => { settings.translate.bilingual = e.target.checked; saveAndRender(); });

    // 本机离线 Whisper 事件
    on('sub-engine', 'change', (e) => { settings.subtitle.engine = e.target.value; saveAndRender(_t('opt.msg.engineUpdated')); });
    on('sub-local-asr-enabled', 'change', (e) => { settings.subtitle.localAsrEnabled = e.target.checked; saveAndRender(); });
    on('sub-auto-local-asr', 'change', (e) => { settings.subtitle.autoLocalAsr = e.target.checked; saveAndRender(); });
    on('sub-local-asr-url', 'change', (e) => {
      const val = String(e.target.value || '').trim() || 'http://127.0.0.1:8091';
      settings.subtitle.localAsrUrl = val;
      saveAndRender(_t('opt.msg.asrUrlSaved'));
    });
    on('sub-test-asr', 'click', async () => {
      const st = $('sub-test-asr-status');
      const endpoint = String(($('sub-local-asr-url') && $('sub-local-asr-url').value) || 'http://127.0.0.1:8091').trim();
      if (st) { st.textContent = _t('opt.msg.testing'); st.style.color = ''; }
      const resp = await send({ type: 'testLocalAsr', endpoint });
      if (resp && resp.ok) {
        if (st) { st.textContent = _t('opt.msg.asrConnected', { status: resp.status || 200 }); st.style.color = '#4ade80'; }
      } else {
        if (st) { st.textContent = _t('opt.msg.asrFailed', { error: (resp && resp.error) || _t('opt.msg.asrStartHint') }); st.style.color = '#ff6b6b'; }
      }
    });

    // AI 烤肉字幕事件
    on('sub-api-key-toggle', 'click', () => {
      const inp = $('sub-api-key');
      if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      syncApiKeyToggleLabel();
    });
    on('sub-api-key', 'change', (e) => {
      settings.subtitle.apiKey = String(e.target.value || '').trim();
      saveAndRender(_t('opt.msg.apiKeySaved'));
    });
    on('sub-base-url', 'change', async (e) => {
      const val = String(e.target.value || '').trim() || DEFAULT_SUBTITLE.baseUrl;
      await ensureHostPermission(val);
      settings.subtitle.baseUrl = val;
      saveAndRender(_t('opt.msg.baseUrlSaved'));
    });
    on('sub-model', 'change', (e) => {
      const custom = $('sub-model-custom');
      if (e.target.value === 'custom') {
        if (custom) custom.style.display = 'inline-block';
        return;
      }
      if (custom) custom.style.display = 'none';
      settings.subtitle.model = e.target.value;
      saveAndRender(_t('opt.msg.modelSwitched'));
    });
    on('sub-model-custom', 'change', (e) => {
      const val = String(e.target.value || '').trim();
      if (!val) return;
      settings.subtitle.model = val;
      saveAndRender(_t('opt.msg.customModelSaved'));
    });
    on('sub-api-mode', 'change', (e) => { settings.subtitle.apiMode = e.target.value; saveAndRender(); });
    on('sub-enabled', 'change', (e) => { settings.subtitle.enabled = e.target.checked; saveAndRender(); });
    on('sub-display-mode', 'change', (e) => { settings.subtitle.displayMode = e.target.value; saveAndRender(); });
    on('sub-style-mode', 'change', (e) => { settings.subtitle.styleMode = e.target.value; saveAndRender(_t('opt.msg.styleUpdated')); });
    on('sub-custom-glossary', 'input', (e) => { updateCorpusStatsUI(e.target.value); });
    on('sub-custom-glossary', 'change', (e) => {
      settings.subtitle.customGlossary = String(e.target.value || '');
      updateCorpusStatsUI(settings.subtitle.customGlossary);
      saveAndRender(_t('opt.msg.glossarySaved'));
    });
    on('sub-segment-sec', 'change', (e) => {
      const v = Math.max(60, Math.min(900, Math.round(Number(e.target.value) || 300)));
      e.target.value = String(v);
      settings.subtitle.segmentSec = v;
      saveAndRender();
    });
    on('sub-live-chunk-sec', 'change', (e) => {
      const v = Math.max(4, Math.min(20, Math.round(Number(e.target.value) || 8)));
      e.target.value = String(v);
      settings.subtitle.liveChunkSec = v;
      saveAndRender();
    });
    on('sub-audio-only', 'change', (e) => { settings.subtitle.audioOnly = e.target.checked; saveAndRender(); });
    on('sub-auto-fallback', 'change', (e) => { settings.subtitle.autoFallbackLive = e.target.checked; saveAndRender(); });
    on('sub-font-size', 'input', (e) => {
      const v = Math.max(14, Math.min(36, Math.round(Number(e.target.value) || 20)));
      settings.subtitle.fontSize = v;
      if ($('val-sub-font-size')) $('val-sub-font-size').textContent = String(v);
    });
    on('sub-font-size', 'change', () => save());
    on('sub-test-api', 'click', async () => {
      const st = $('sub-test-status');
      const apiKey = String(($('sub-api-key') && $('sub-api-key').value) || '').trim();
      const baseUrl = String(($('sub-base-url') && $('sub-base-url').value) || DEFAULT_SUBTITLE.baseUrl).trim();
      const model = readSubtitleModel();
      const apiMode = ($('sub-api-mode') && $('sub-api-mode').value) || 'auto';
      if (!apiKey) {
        if (st) { st.textContent = _t('opt.msg.needApiKey'); st.style.color = '#ff6b6b'; }
        return;
      }
      await ensureHostPermission(baseUrl);
      if (st) { st.textContent = _t('opt.msg.testingApi'); st.style.color = ''; }
      const resp = await send({ type: 'testGeminiApi', apiKey, baseUrl, model, apiMode });
      if (resp && resp.ok) {
        if (st) { st.textContent = _t('opt.msg.apiConnected', { endpoint: resp.endpointUsed || apiMode }); st.style.color = '#4ade80'; }
      } else {
        if (st) { st.textContent = _t('opt.msg.apiFailed', { error: (resp && resp.error) || _t('opt.msg.noResponse') }); st.style.color = '#ff6b6b'; }
      }
    });
    on('sub-cache-clear', 'click', async () => {
      if (!confirm(_t('opt.msg.confirmClearCache'))) return;
      await send({ type: 'clearSubtitleCache' });
      renderSubtitleCache();
      showStatus(_t('opt.msg.cacheCleared'));
    });

    // 导入 / 导出
    on('export-config', 'click', () => {
      const blob = new Blob([JSON.stringify(settings, null, 2)], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'youtube-optimizer-backup-v2.5.0.json';
      a.click();
      URL.revokeObjectURL(url);
      if ($('data-status')) $('data-status').textContent = _t('opt.msg.exported');
    });
    on('import-config', 'click', () => { const fi = $('import-file-input'); if (fi) fi.click(); });
    on('import-prefs-only', 'click', () => { const fi = $('import-prefs-input'); if (fi) fi.click(); });
    on('import-prefs-input', 'change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const st = $('data-status');
      try {
        const parsed = JSON.parse(await file.text());
        const res = await send({ type: 'importPositivePreferences', data: parsed });
        if (res && res.ok && res.settings) {
          settings = ensureShape(res.settings);
          fillForm();
          renderAll();
          const c = res.counts || {};
          const msg = _t('opt.msg.prefsImported', {
            fav: c.favTags || 0,
            extra: c.interestExtra || 0,
            watch: c.watchLog || 0
          });
          showStatus(msg);
          if (st) st.textContent = msg;
        } else {
          if (st) st.textContent = _t('opt.msg.importFailed', { error: (res && res.error) || _t('opt.msg.bgNoResponse') });
        }
      } catch (err) {
        if (st) st.textContent = _t('opt.msg.importFailed', { error: err.message });
      }
      e.target.value = '';
    });
    on('import-file-input', 'change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const text = await file.text();
      const st = $('data-status');
      try {
        if (file.name.endsWith('.json') || text.trim().startsWith('{')) {
          const parsed = JSON.parse(text);
          settings = ensureShape(parsed);
          fillForm();
          await saveAndRender(_t('opt.msg.configImported'));
          if (st) st.textContent = _t('opt.msg.jsonImported');
        } else {
          const lines = text.split(/\r?\n/).map(s => s.split(',')[0].trim()).filter(Boolean);
          const seen = new Set(settings.blockChannels.map(norm));
          lines.forEach(c => { if (!seen.has(norm(c))) { settings.blockChannels.push(c); seen.add(norm(c)); } });
          await saveAndRender(_t('opt.msg.channelsImported', { count: lines.length }));
          if (st) st.textContent = _t('opt.msg.channelsImportedTxt', { count: lines.length });
        }
      } catch (err) {
        if (st) st.textContent = _t('opt.msg.importFailed', { error: err.message });
      }
      e.target.value = '';
    });

    on('save-all', 'click', async () => { await save(); showStatus(_t('opt.msg.saved')); });
  }

  function bindStorageSync() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.onChanged) return;
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings || !changes.settings.newValue) return;
      settings = ensureShape(changes.settings.newValue);
      fillForm();
      renderAll();
    });
  }

  // 测试入口
  try {
    window.__ytoptOptions = {
      getSettings: () => settings,
      setSettings: (s) => { settings = ensureShape(s); },
      removeWordEverywhere, restoreDeletedWord, markDeleted, norm,
      load
    };
  } catch (e) { /* ignore */ }

  load();
})();
