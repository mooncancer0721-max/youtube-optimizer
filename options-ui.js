/* YouTube 优化助手 · 设置页交互层 v2.1.0
   整合：09 黏性融合导航、06 标题乱码解码、04 聚光灯、01 三维倾斜、
         05 色散折射、07 磁吸按钮、10 光标拖尾、12 点击涟漪与双主题/动效切换。 */
(function () {
  'use strict';

  const Fx = window.YtUiFx || null;

  const TITLES = {
    filter:   ['过滤与屏蔽', '控制首页、搜索和右栏的过滤开关，管理标题关键词与屏蔽频道。'],
    tags:     ['标签与学习', '喜欢的标签权重、不感兴趣学习、视频标签记录、建议词与撤销历史。'],
    interest: ['兴趣聚类', '本地 TF-IDF + 球面 k-means + 逻辑回归排序头，不联网、不上传。'],
    insight:  ['本地洞察', '垃圾评论折叠、视频速览、画面特征与 UCB 探索策略。'],
    enhancer: ['8K HDR 画质增强', 'WebGL 着色器、杜比视界 PQ 管线与本地深度学习超分降噪。'],
    subtitle: ['AI 烤肉字幕', '可选 Gemini API 生肉烤熟肉：支持整片时间轴直读、实时同传、双语叠层与 SRT 导出。'],
    data:     ['数据与提示', '导入/导出配置或黑名单，了解全部本机运行机制与使用技巧。']
  };

  const titleEl = document.getElementById('page-title');
  const subEl = document.getElementById('page-sub');
  const searchInput = document.getElementById('search-input');
  const sideNav = document.getElementById('side-nav');
  const themeBtn = document.getElementById('fx-theme-toggle');
  const motionBtn = document.getElementById('fx-motion-toggle');

  // 恢复主题与动效偏好
  function syncToolButtons() {
    if (!Fx) return;
    const isDark = Fx.getTheme() === 'neumorph';
    const motionOn = Fx.getMotionEnabled();
    if (themeBtn) themeBtn.textContent = isDark ? '深色毛玻璃' : '浅色毛玻璃';
    if (motionBtn) {
      motionBtn.textContent = motionOn ? '动效 · 全开' : '动效 · 精简';
      motionBtn.classList.toggle('is-off', !motionOn);
    }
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
    const meta = TITLES[tabName];
    if (meta && titleEl && subEl) {
      if (Fx) Fx.scrambleText(titleEl, meta[0], { stepMs: 42 });
      else titleEl.textContent = meta[0];
      subEl.textContent = meta[1];
    }
  }

  document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => activateTab(btn.dataset.tab));
  });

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

  // 长说明折叠（>90 字默认收成 2 行）
  document.querySelectorAll('.panels .desc').forEach(p => {
    if ((p.textContent || '').trim().length < 90) return;
    p.classList.add('clamp');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'desc-toggle';
    btn.textContent = '展开说明';
    btn.addEventListener('click', () => {
      const clamped = p.classList.toggle('clamp');
      btn.textContent = clamped ? '展开说明' : '收起';
    });
    p.insertAdjacentElement('afterend', btn);
  });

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
