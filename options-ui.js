/* YouTube 优化助手 · 设置页交互层 v2.5.0
   整合：09 黏性融合导航、06 标题乱码解码、04 聚光灯、01 三维倾斜、
         05 色散折射、07 磁吸按钮、10 光标拖尾、12 点击涟漪与双主题/动效切换。 */
(function () {
  'use strict';

  const Fx = window.YtUiFx || null;
  const I18N = window.XI18N || globalThis.XI18N || null;

  function _t(key, params, fallback) {
    if (I18N && typeof I18N.t === 'function') return I18N.t(key, params);
    return fallback != null ? fallback : key;
  }

  const TITLE_KEYS = {
    filter:   ['opt.tab.filter.title', 'opt.tab.filter.sub'],
    tags:     ['opt.tab.tags.title', 'opt.tab.tags.sub'],
    interest: ['opt.tab.interest.title', 'opt.tab.interest.sub'],
    insight:  ['opt.tab.insight.title', 'opt.tab.insight.sub'],
    enhancer: ['opt.tab.enhancer.title', 'opt.tab.enhancer.sub'],
    subtitle: ['opt.tab.subtitle.title', 'opt.tab.subtitle.sub'],
    data:     ['opt.tab.data.title', 'opt.tab.data.sub']
  };

  let currentTab = 'filter';
  const titleEl = document.getElementById('page-title');
  const subEl = document.getElementById('page-sub');
  const searchInput = document.getElementById('search-input');
  const sideNav = document.getElementById('side-nav');
  const themeBtn = document.getElementById('fx-theme-toggle');
  const motionBtn = document.getElementById('fx-motion-toggle');
  const langSelect = document.getElementById('ui-lang');
  const descToggles = [];

  // 恢复主题与动效偏好
  function syncToolButtons() {
    if (!Fx) return;
    const isDark = Fx.getTheme() === 'neumorph';
    const motionOn = Fx.getMotionEnabled();
    if (themeBtn) themeBtn.textContent = isDark ? _t('opt.ui.themeDark', null, '深色毛玻璃') : _t('opt.ui.themeLight', null, '浅色毛玻璃');
    if (motionBtn) {
      motionBtn.textContent = motionOn ? _t('opt.ui.motionOn', null, '动效 · 全开') : _t('opt.ui.motionOff', null, '动效 · 精简');
      motionBtn.classList.toggle('is-off', !motionOn);
    }
  }

  function syncTabHeading(tabName, animate) {
    const keys = TITLE_KEYS[tabName];
    if (!keys || !titleEl || !subEl) return;
    const tText = _t(keys[0]);
    const sText = _t(keys[1]);
    if (animate && Fx) Fx.scrambleText(titleEl, tText, { stepMs: 42 });
    else titleEl.textContent = tText;
    subEl.textContent = sText;
  }

  function syncDescToggles() {
    descToggles.forEach(({ p, btn }) => {
      const clamped = p.classList.contains('clamp');
      btn.textContent = clamped ? _t('opt.ui.expandDesc', null, '展开说明') : _t('opt.ui.collapseDesc', null, '收起');
    });
  }

  if (Fx) {
    Fx.applySavedPrefs();
    syncToolButtons();
  }

  if (themeBtn && Fx) {
    themeBtn.addEventListener('click', () => {
      const next = Fx.getTheme() === 'neumorph' ? 'aurora' : 'neumorph';
      Fx.setTheme(next);
      syncToolButtons();
    });
  }

  if (motionBtn && Fx) {
    motionBtn.addEventListener('click', () => {
      const next = !Fx.getMotionEnabled();
      Fx.setMotionEnabled(next);
      syncToolButtons();
    });
  }

  // 09 黏性融合导航
  const gooey = (Fx && sideNav) ? Fx.initGooeyNav(sideNav, '.tab') : { moveTo() {} };

  function activateTab(tabName) {
    currentTab = tabName;
    let activeBtn = null;
    document.querySelectorAll('.tab').forEach(btn => {
      const isMatch = btn.dataset.tab === tabName;
      btn.classList.toggle('active', isMatch);
      if (isMatch) activeBtn = btn;
    });
    document.querySelectorAll('.tab-panel').forEach(panel => {
      panel.classList.toggle('active', panel.id === 'tab-' + tabName);
    });
    if (activeBtn) gooey.moveTo(activeBtn, true);
    syncTabHeading(tabName, true);
  }

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

  // 长说明折叠（>90 字默认收成 2 行）
  document.querySelectorAll('.panels .desc').forEach(p => {
    if ((p.textContent || '').trim().length < 90) return;
    p.classList.add('clamp');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'desc-toggle';
    btn.textContent = _t('opt.ui.expandDesc', null, '展开说明');
    btn.addEventListener('click', () => {
      const clamped = p.classList.toggle('clamp');
      btn.textContent = clamped ? _t('opt.ui.expandDesc', null, '展开说明') : _t('opt.ui.collapseDesc', null, '收起');
    });
    p.insertAdjacentElement('afterend', btn);
    descToggles.push({ p, btn });
  });

  if (I18N) {
    if (typeof I18N.bindLangSelect === 'function' && langSelect) {
      I18N.bindLangSelect(langSelect);
    }
    const applyLocaleUi = (animateHeading) => {
      if (typeof I18N.applyDom === 'function') I18N.applyDom(document);
      syncToolButtons();
      syncTabHeading(currentTab, animateHeading);
      syncDescToggles();
    };
    if (typeof I18N.onChange === 'function') {
      I18N.onChange(() => applyLocaleUi(false));
    }
    if (typeof I18N.init === 'function') {
      I18N.init().then(() => applyLocaleUi(false));
    }
  }

  // 初始化全部交互动效
  if (Fx) {
    Fx.initSpotlight('.card, .cluster-card');
    Fx.initTilt('.stat, .preset', { maxDeg: 10, perspective: 800 });
    Fx.initTilt('.cluster-card', { maxDeg: 5, perspective: 800 });
    Fx.initMagnetic('.fx-magnetic', { radius: 95, strength: 0.30, maxShift: 14 });
    Fx.initRipple('.btn, .preset, .tab, .fx-pill');
    Fx.initRefraction(document.getElementById('fx-refract-lens'));
    Fx.initCursorTrail();
    if (titleEl) Fx.scrambleText(titleEl, titleEl.textContent, { stepMs: 45 });
  }

  // 跨 Tab 搜索
  if (searchInput) {
    const allCards = Array.prototype.slice.call(document.querySelectorAll('.panels .card'));
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      if (!q) {
        allCards.forEach(c => c.classList.remove('search-hidden'));
        return;
      }
      let firstTab = null;
      document.querySelectorAll('.tab-panel').forEach(panel => {
        let hits = 0;
        panel.querySelectorAll('.card').forEach(card => {
          const ok = (card.textContent || '').toLowerCase().includes(q);
          card.classList.toggle('search-hidden', !ok);
          if (ok && card.style.display !== 'none') hits++;
        });
        if (hits && !firstTab) firstTab = panel.id.replace('tab-', '');
      });
      if (firstTab) activateTab(firstTab);
    });

    document.addEventListener('keydown', (e) => {
      const tag = document.activeElement ? document.activeElement.tagName : '';
      if (e.key === '/' && document.activeElement !== searchInput && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
        e.preventDefault();
        searchInput.focus();
        searchInput.select();
      }
      if (e.key === 'Escape' && document.activeElement === searchInput) {
        searchInput.value = '';
        searchInput.dispatchEvent(new Event('input'));
        searchInput.blur();
      }
    });
  }
})();
