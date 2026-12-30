// YouTube 优化助手 v2.1.0 - 弹窗逻辑
(async function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const Fx = window.YtUiFx || null;

  if (Fx) {
    Fx.applySavedPrefs();
    Fx.initTilt('.preset-card, .stat', { maxDeg: 9, perspective: 700 });
    Fx.initSpotlight('.live, .quick, .stat');
    Fx.initMagnetic('.fx-magnetic', { radius: 85, strength: 0.25, maxShift: 10 });
    Fx.initRipple('.preset-card, .main-btn');
    const titleEl = $('pop-title');
    if (titleEl) Fx.scrambleText(titleEl, titleEl.textContent, { stepMs: 42 });
  }

  const PRESET_INFO = {
    off:      ['关闭', '画质增强默认关闭，零 GPU 占用'],
    repair:   ['修复', '中性色彩，专治低码率去块、降噪与轻锐化'],
    ai:       ['AI 超分', '本地卷积网络残差超分降噪，默认隔帧省算力'],
    hdr:      ['HDR', 'ACES 色调映射 + PQ 动态曝光'],
    dolby:    ['杜比视界', '真 ST.2084 PQ 管线，逐场景跟峰值'],
    cinema:   ['影院', '柔和对比与电影感自然饱和度'],
    balanced: ['均衡', '画质与性能均衡，适合日常观看'],
    extreme:  ['极致', '2.5× 渲染倍率，需要高性能独显']
  };

  const man = chrome.runtime.getManifest();
  if ($('ver')) $('ver').textContent = 'v' + man.version;

  let settings = null;
  const r = await chrome.runtime.sendMessage({ type: 'getSettings' }).catch(() => null);
  settings = r && r.ok ? r.settings : null;
  if (!settings) return;

  const Enhancer = window.YtEnhancer || null;

  function renderCounts() {
    $('enabled').checked = !!settings.enabled;
    $('s-topics').textContent = Object.keys(settings.dislikeTopics || {}).length;
    const chCount = (settings.blockChannels || []).length +
      Object.values(settings.dislikeChannels || {}).filter(v => Number(v) >= 2).length;
    $('s-channels').textContent = chCount;
    $('s-tags').textContent = (settings.watchLog || []).length;

    $('q-hide-title').checked = settings.hideTitleBlock !== false;
    if ($('q-hide-politics')) $('q-hide-politics').checked = settings.hidePolitics !== false;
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
    const meta = PRESET_INFO[activePreset] || PRESET_INFO.off;
    $('hintline').innerHTML = '<b>' + meta[0] + '</b> · ' + meta[1];
    $('source-res').textContent = meta[0];

    const live = $('live');
    const liveText = $('live-text');
    if (!settings.enabled) {
      live.classList.add('off');
      liveText.textContent = '已停用';
    } else if (enh.enabled) {
      live.classList.remove('off');
      liveText.textContent = '过滤已启用 · 画质增强中';
    } else {
      live.classList.remove('off');
      liveText.textContent = '过滤已启用 · 仅过滤';
    }
  }

  async function refreshTabStatus() {
    const resEl = $('render-res');
    const st = await chrome.runtime.sendMessage({ type: 'getActiveTabStatus' }).catch(() => null);
    if (!st || !st.ok) {
      resEl.className = 'msg';
      resEl.textContent = settings.enhancer && settings.enhancer.enabled ? '打开视频页自动生效' : '等待视频页';
      return;
    }
    if (st.drmBlocked) {
      resEl.className = 'msg';
      resEl.textContent = 'DRM 保护已自动停用';
    } else if (st.active && st.canvasWidth > 0) {
      resEl.className = '';
      resEl.textContent = st.canvasWidth + '×' + st.canvasHeight;
    } else if (st.onWatchPage) {
      resEl.className = 'msg';
      resEl.textContent = settings.enhancer && settings.enhancer.enabled ? '画质待就绪' : '视频页 · 未开增强';
    } else {
      resEl.className = 'msg';
      resEl.textContent = '当前非视频页';
    }
  }

  async function save(patch) {
    Object.assign(settings, patch);
    await chrome.runtime.sendMessage({ type: 'saveSettings', settings: patch }).catch(() => null);
    renderCounts();
  }

  async function applyPreset(presetName) {
    const key = PRESET_INFO[presetName] ? presetName : 'off';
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
      if (stEl) stEl.textContent = '打开视频页可用';
      return;
    }
    if (fullBtn) {
      fullBtn.classList.toggle('active', st.mode === 'full');
      const nm = fullBtn.querySelector('.nm');
      if (nm) nm.textContent = st.mode === 'full' ? '停止整片' : '整片烤';
    }
    if (liveBtn) {
      liveBtn.classList.toggle('active', st.mode === 'live');
      const nm = liveBtn.querySelector('.nm');
      if (nm) nm.textContent = st.mode === 'live' ? '停同传' : '实时同传';
    }
    if (stEl) {
      if (st.progressText) stEl.textContent = st.progressText;
      else if (!st.onWatchPage) stEl.textContent = '非视频页';
      else if (st.cueCount > 0) {
        const srcLbl = st.source === 'lrc' ? '歌词 ' : (st.source === 'yt-cc' ? '自带字幕 ' : (st.source === 'local-asr' ? '本机识别 ' : (st.cached ? '缓存 ' : '')));
        stEl.textContent = srcLbl + st.cueCount + ' 条';
      } else if (st.engine === 'local') stEl.textContent = '免 Key · 歌词/本机就绪';
      else if (!st.hasApiKey) stEl.textContent = '可搜歌词 / 开启本机离线';
      else stEl.textContent = '待烤肉';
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

  renderCounts();
  refreshTabStatus();
  refreshSubtitleStatus();
})();
