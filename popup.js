// YouTube 优化助手 v2.5.0 - 弹窗逻辑
(async function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Fx = window.YtUiFx || null;
  const I18N = window.XI18N || globalThis.XI18N || null;

  function _t(key, params, fallback) {
    if (I18N && typeof I18N.t === 'function') return I18N.t(key, params);
    let s = fallback != null ? String(fallback) : key;
    if (params && typeof params === 'object') {
      s = s.replace(/\{(\w+)\}/g, (m, k) => (Object.prototype.hasOwnProperty.call(params, k) && params[k] != null ? String(params[k]) : m));
    }
    return s;
  }

  if (I18N && typeof I18N.init === 'function') {
    await I18N.init();
  }
  if (I18N && typeof I18N.applyDom === 'function') {
    I18N.applyDom(document);
  }
  if (I18N && typeof I18N.bindLangSelect === 'function' && $('ui-lang')) {
    I18N.bindLangSelect($('ui-lang'));
  }

  if (Fx) {
    Fx.applySavedPrefs();
    Fx.initTilt('.preset-card, .stat', { maxDeg: 9, perspective: 700 });
    Fx.initSpotlight('.live, .quick, .stat');
    Fx.initMagnetic('.fx-magnetic', { radius: 85, strength: 0.25, maxShift: 10 });
    Fx.initRipple('.preset-card, .main-btn');
    const titleEl = $('pop-title');
    if (titleEl) Fx.scrambleText(titleEl, titleEl.textContent, { stepMs: 42 });
  }

  const PRESET_KEYS = {
    off:      ['preset.off.name', 'preset.off.desc'],
    repair:   ['preset.repair.name', 'preset.repair.desc'],
    ai:       ['preset.ai.name', 'preset.ai.desc'],
    hdr:      ['preset.hdr.name', 'preset.hdr.desc'],
    dolby:    ['preset.dolby.name', 'preset.dolby.desc'],
    cinema:   ['preset.cinema.name', 'preset.cinema.desc'],
    balanced: ['preset.balanced.name', 'preset.balanced.desc'],
    extreme:  ['preset.extreme.name', 'preset.extreme.desc']
  };

  function presetMeta(key) {
    const pair = PRESET_KEYS[key] || PRESET_KEYS.off;
    return [_t(pair[0]), _t(pair[1])];
  }

  const man = chrome.runtime.getManifest();
  if ($('ver')) $('ver').textContent = 'v' + man.version;

  let settings = null;
  const r = await chrome.runtime.sendMessage({ type: 'getSettings' }).catch(() => null);
  settings = r && r.ok ? r.settings : null;
  if (!settings) return;

  const Enhancer = window.YtEnhancer || null;

  function syncPoliticsVisibility() {
    const isZh = !I18N || typeof I18N.getLang !== 'function' || I18N.getLang() === 'zh-CN';
    const row = $('row-hide-politics') || ($('q-hide-politics') && $('q-hide-politics').closest && $('q-hide-politics').closest('.q-row'));
    if (row) {
      row.hidden = !isZh;
      row.style.display = isZh ? '' : 'none';
    }
  }

  function renderCounts() {
    $('enabled').checked = !!settings.enabled;
    $('s-topics').textContent = Object.keys(settings.dislikeTopics || {}).length;
    const chCount = (settings.blockChannels || []).length +
      Object.values(settings.dislikeChannels || {}).filter(v => Number(v) >= 2).length;
    $('s-channels').textContent = chCount;
    $('s-tags').textContent = (settings.watchLog || []).length;

    $('q-hide-title').checked = settings.hideTitleBlock !== false;
    if ($('q-hide-politics')) $('q-hide-politics').checked = settings.hidePolitics !== false;
    syncPoliticsVisibility();
    $('q-hide-shorts').checked = !!settings.hideShorts;
    $('q-mark-interest').checked = settings.markInterest !== false;
    const enh = settings.enhancer || {};
    $('q-enh-enabled').checked = !!enh.enabled;
    const trCfg = settings.translate || {};
    if ($('q-tr-enabled')) $('q-tr-enabled').checked = trCfg.enabled !== false;

    const activePreset = enh.enabled ? (enh.preset || 'balanced') : 'off';
    document.querySelectorAll('.preset-card').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.preset === activePreset);
    });
    const meta = presetMeta(activePreset);
    const hintEl = $('hintline');
    if (hintEl) {
      hintEl.textContent = '';
      const bEl = document.createElement('b');
      bEl.textContent = meta[0];
      hintEl.appendChild(bEl);
      hintEl.appendChild(document.createTextNode(' · ' + meta[1]));
    }
    $('source-res').textContent = meta[0];

    const live = $('live');
    const liveText = $('live-text');
    if (!settings.enabled) {
      live.classList.add('off');
      liveText.textContent = _t('popup.live.disabled');
    } else if (enh.enabled) {
      live.classList.remove('off');
      liveText.textContent = _t('popup.live.enhancing');
    } else {
      live.classList.remove('off');
      liveText.textContent = _t('popup.live.filterOnly');
    }
  }

  async function refreshTabStatus() {
    const resEl = $('render-res');
    const st = await chrome.runtime.sendMessage({ type: 'getActiveTabStatus' }).catch(() => null);
    if (!st || !st.ok) {
      resEl.className = 'msg';
      resEl.textContent = settings.enhancer && settings.enhancer.enabled
        ? _t('popup.live.autoOnWatch')
        : _t('popup.live.waitWatch');
      return;
    }
    if (st.drmBlocked) {
      resEl.className = 'msg';
      resEl.textContent = _t('popup.live.drmBlocked');
    } else if (st.active && st.canvasWidth > 0) {
      resEl.className = '';
      resEl.textContent = st.canvasWidth + '×' + st.canvasHeight;
    } else if (st.onWatchPage) {
      resEl.className = 'msg';
      resEl.textContent = settings.enhancer && settings.enhancer.enabled
        ? _t('popup.live.pendingReady')
        : _t('popup.live.watchNoEnh');
    } else {
      resEl.className = 'msg';
      resEl.textContent = _t('popup.live.notWatch');
    }
  }

  async function save(patch) {
    Object.assign(settings, patch);
    await chrome.runtime.sendMessage({ type: 'saveSettings', settings: patch }).catch(() => null);
    renderCounts();
  }

  async function applyPreset(presetName) {
    const key = PRESET_KEYS[presetName] ? presetName : 'off';
    const enabled = key !== 'off';
    const baseParams = (Enhancer && Enhancer.PARAM_DEFAULTS) ? Enhancer.PARAM_DEFAULTS : {};
    const presetParams = (Enhancer && Enhancer.PRESETS && Enhancer.PRESETS[key]) ? Enhancer.PRESETS[key] : {};
    const nextEnh = Object.assign({}, settings.enhancer || {}, {
      enabled,
      preset: key,
      paramsVersion: 7,
      params: Object.assign({}, baseParams, presetParams)
    });
    await save({ enhancer: nextEnh });
    await chrome.runtime.sendMessage({
      type: 'applyEnhancerToTab',
      action: 'setEnhancerConfig',
      enhancer: nextEnh
    }).catch(() => null);
    refreshTabStatus();
  }

  $('enabled').addEventListener('change', (e) => save({ enabled: e.target.checked }));
  $('q-hide-title').addEventListener('change', (e) => save({ hideTitleBlock: e.target.checked }));
  if ($('q-hide-politics')) $('q-hide-politics').addEventListener('change', (e) => save({ hidePolitics: e.target.checked }));
  $('q-hide-shorts').addEventListener('change', (e) => save({ hideShorts: e.target.checked }));
  $('q-mark-interest').addEventListener('change', (e) => save({ markInterest: e.target.checked }));
  $('q-enh-enabled').addEventListener('change', (e) => {
    const cur = (settings.enhancer && settings.enhancer.preset) || 'balanced';
    applyPreset(e.target.checked ? (cur === 'off' ? 'balanced' : cur) : 'off');
  });
  if ($('q-tr-enabled')) {
    $('q-tr-enabled').addEventListener('change', (e) => {
      const nextTr = Object.assign({}, settings.translate || {}, { enabled: e.target.checked });
      save({ translate: nextTr });
    });
  }

  document.querySelectorAll('.preset-card').forEach(btn => {
    btn.addEventListener('click', () => applyPreset(btn.dataset.preset));
  });

  $('open-options').addEventListener('click', () => {
    chrome.runtime.openOptionsPage();
    window.close();
  });

  async function refreshSubtitleStatus() {
    const stEl = $('sub-status');
    const fullBtn = $('sub-full-btn');
    const liveBtn = $('sub-live-btn');
    const st = await chrome.runtime.sendMessage({ type: 'subtitleActionToTab', action: 'getSubtitleStatus' }).catch(() => null);
    if (!st || !st.ok) {
      if (stEl) stEl.textContent = _t('popup.sub.openWatch');
      return;
    }
    if (fullBtn) {
      fullBtn.classList.toggle('active', st.mode === 'full');
      const nm = fullBtn.querySelector('.nm');
      if (nm) nm.textContent = st.mode === 'full' ? _t('popup.sub.stopFull') : _t('popup.sub.full');
    }
    if (liveBtn) {
      liveBtn.classList.toggle('active', st.mode === 'live');
      const nm = liveBtn.querySelector('.nm');
      if (nm) nm.textContent = st.mode === 'live' ? _t('popup.sub.stopLive') : _t('popup.sub.live');
    }
    if (stEl) {
      if (st.progressText) stEl.textContent = st.progressText;
      else if (!st.onWatchPage) stEl.textContent = _t('popup.sub.notWatch');
      else if (st.cueCount > 0) {
        const srcLbl = st.source === 'lrc' ? _t('popup.sub.srcLrc')
          : (st.source === 'yt-cc' ? _t('popup.sub.srcCc')
            : (st.source === 'local-asr' ? _t('popup.sub.srcLocal') : (st.cached ? _t('popup.sub.srcCached') : '')));
        stEl.textContent = _t('popup.sub.cues', { src: srcLbl, count: st.cueCount });
      } else if (st.engine === 'local') stEl.textContent = _t('popup.sub.localReady');
      else if (!st.hasApiKey) stEl.textContent = _t('popup.sub.noKeyHint');
      else stEl.textContent = _t('popup.sub.idle');
    }
  }

  async function runSubAction(action) {
    await chrome.runtime.sendMessage({ type: 'subtitleActionToTab', action }).catch(() => null);
    setTimeout(refreshSubtitleStatus, 250);
  }

  if ($('sub-full-btn')) {
    $('sub-full-btn').addEventListener('click', async () => {
      const isFull = $('sub-full-btn').classList.contains('active');
      await runSubAction(isFull ? 'stopRoast' : 'startFullRoast');
    });
  }
  if ($('sub-live-btn')) {
    $('sub-live-btn').addEventListener('click', async () => {
      const isLive = $('sub-live-btn').classList.contains('active');
      await runSubAction(isLive ? 'stopRoast' : 'startLiveRoast');
    });
  }
  if ($('sub-srt-btn')) {
    $('sub-srt-btn').addEventListener('click', () => runSubAction('exportSrt'));
  }

  if (I18N && typeof I18N.onChange === 'function') {
    I18N.onChange(() => {
      I18N.applyDom(document);
      renderCounts();
      refreshTabStatus();
      refreshSubtitleStatus();
    });
  }

  renderCounts();
  refreshTabStatus();
  refreshSubtitleStatus();
})();
