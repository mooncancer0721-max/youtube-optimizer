/**
 * YouTube 优化助手 v2.1.0 - 共享交互动效引擎（零依赖，严格遵守 MV3 CSP）
 * 集成：01 三维倾斜、04 聚光灯、05 色散折射、06 乱码解码、07 磁吸按钮、
 *       09 黏性融合导航、10 光标拖尾、12 点击涟漪，以及主题与动效偏好管理。
 */
(function (root) {
  'use strict';

  const THEME_KEY = 'ytoptTheme';
  const MOTION_KEY = 'ytoptFxMotion';
  const SCRAMBLE_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@#$%&*+<>';
  const scrambleTimers = new WeakMap();
  const cleanupFns = [];

  function safeStorageGet(key) {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (e) { return null; }
  }

  function safeStorageSet(key, val) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, val);
    } catch (e) { /* 隐私模式忽略 */ }
  }

  function prefersReducedOS() {
    try {
      return typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (e) { return false; }
  }

  function getMotionEnabled() {
    const saved = safeStorageGet(MOTION_KEY);
    if (saved === 'off') return false;
    if (saved === 'on') return true;
    return !prefersReducedOS();
  }

  function isReducedMotion() {
    return !getMotionEnabled();
  }

  function getTheme() {
    const saved = safeStorageGet(THEME_KEY);
    return saved === 'neumorph' ? 'neumorph' : 'aurora';
  }

  function setTheme(mode) {
    const next = mode === 'neumorph' ? 'neumorph' : 'aurora';
    safeStorageSet(THEME_KEY, next);
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = next;
    }
    return next;
  }

  let trailController = null;
  let refractController = null;

  function setMotionEnabled(enabled) {
    const next = !!enabled;
    safeStorageSet(MOTION_KEY, next ? 'on' : 'off');
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.fxMotion = next ? 'on' : 'off';
      if (!next) {
        document.querySelectorAll('.fx-tilted, .fx-magnetic-active').forEach(el => {
          el.style.transform = '';
          el.classList.remove('fx-tilted', 'fx-magnetic-active');
        });
      }
    }
    if (trailController) trailController.setActive(next);
    if (refractController) refractController.setActive(next);
    return next;
  }

  function applySavedPrefs() {
    const theme = getTheme();
    const motion = getMotionEnabled();
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.fxMotion = motion ? 'on' : 'off';
    }
    return { theme, motion };
  }

  // ============ 01 三维倾斜 (3D Tilt) ============
  function initTilt(selector, opts) {
    if (typeof document === 'undefined') return () => {};
    const o = opts || {};
    const maxDeg = Math.min(12, Number.isFinite(o.maxDeg) ? o.maxDeg : 10);
    const perspective = Number.isFinite(o.perspective) ? o.perspective : 800;

    const onMove = (e) => {
      if (isReducedMotion()) return;
      const el = e.target && e.target.closest ? e.target.closest(selector) : null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const px = Math.max(-0.5, Math.min(0.5, (e.clientX - r.left) / r.width - 0.5));
      const py = Math.max(-0.5, Math.min(0.5, (e.clientY - r.top) / r.height - 0.5));
      const rx = (-py * 2 * maxDeg).toFixed(2);
      const ry = (px * 2 * maxDeg).toFixed(2);
      el.style.transition = 'transform 80ms ease-out';
      el.style.transform = 'perspective(' + perspective + 'px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg)';
      el.classList.add('fx-tilted');
    };

    const onOut = (e) => {
      const el = e.target && e.target.closest ? e.target.closest(selector) : null;
      if (!el) return;
      if (e.relatedTarget && el.contains && el.contains(e.relatedTarget)) return;
      el.style.transition = 'transform 0.4s cubic-bezier(.22, 1, .36, 1)';
      el.style.transform = 'perspective(' + perspective + 'px) rotateX(0deg) rotateY(0deg)';
      el.classList.remove('fx-tilted');
    };

    document.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseout', onOut, { passive: true });
    const stop = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseout', onOut);
    };
    cleanupFns.push(stop);
    return stop;
  }

  // ============ 04 聚光灯 (Spotlight) ============
  function initSpotlight(selector) {
    if (typeof document === 'undefined') return () => {};
    let lastEl = null;

    const onMove = (e) => {
      if (isReducedMotion()) {
        if (lastEl) { lastEl.classList.remove('spot-on'); lastEl = null; }
        return;
      }
      const el = e.target && e.target.closest ? e.target.closest(selector) : null;
      if (lastEl && lastEl !== el) lastEl.classList.remove('spot-on');
      lastEl = el;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty('--mx', Math.round(e.clientX - r.left) + 'px');
      el.style.setProperty('--my', Math.round(e.clientY - r.top) + 'px');
      el.classList.add('spot-on');
    };

    const onLeave = () => {
      if (lastEl) { lastEl.classList.remove('spot-on'); lastEl = null; }
    };

    document.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave, { passive: true });
    const stop = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
    cleanupFns.push(stop);
    return stop;
  }

  // ============ 05 色散折射 (Chromatic Refraction) ============
  function initRefraction(lensEl) {
    if (typeof document === 'undefined' || !lensEl) return null;
    let active = !isReducedMotion();
    let tx = -300, ty = -300;
    let cx = -300, cy = -300;
    let rafId = 0;
    let visible = false;
    let idleTimer = null;

    const step = () => {
      cx += (tx - cx) * 0.16;
      cy += (ty - cy) * 0.16;
      lensEl.style.transform = 'translate3d(' + cx.toFixed(1) + 'px,' + cy.toFixed(1) + 'px,0) translate(-50%,-50%)';
      const dist = Math.hypot(tx - cx, ty - cy);
      if (active && (visible || dist > 0.6)) {
        rafId = requestAnimationFrame(step);
      } else {
        rafId = 0;
      }
    };

    const ensureLoop = () => {
      if (!rafId && active) rafId = requestAnimationFrame(step);
    };

    const onMove = (e) => {
      if (!active) return;
      tx = e.clientX;
      ty = e.clientY;
      if (!visible) {
        visible = true;
        lensEl.classList.add('is-on');
      }
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        visible = false;
        lensEl.classList.remove('is-on');
      }, 1400);
      ensureLoop();
    };

    const onLeave = () => {
      visible = false;
      clearTimeout(idleTimer);
      lensEl.classList.remove('is-on');
    };

    document.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave, { passive: true });

    refractController = {
      setActive(v) {
        active = !!v;
        if (!active) {
          visible = false;
          lensEl.classList.remove('is-on');
          if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        }
      },
      destroy() {
        active = false;
        clearTimeout(idleTimer);
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseleave', onLeave);
      }
    };
    cleanupFns.push(refractController.destroy);
    return refractController;
  }

  // ============ 06 乱码解码 (Text Scramble) ============
  function isCjk(ch) {
    return /[\u3400-\u9fff\uf900-\ufaff]/.test(ch);
  }

  function scrambleText(el, targetText, opts) {
    if (!el) return () => {};
    const target = String(targetText == null ? (el.textContent || '') : targetText);
    const o = opts || {};
    const stepMs = Number.isFinite(o.stepMs) ? Math.max(10, o.stepMs) : 45;
    const prev = scrambleTimers.get(el);
    if (prev) {
      clearInterval(prev);
      scrambleTimers.delete(el);
    }

    if (isReducedMotion() || !target.length || o.instant) {
      el.textContent = target;
      return () => {};
    }

    let locked = 0;
    const renderFrame = () => {
      let out = '';
      for (let i = 0; i < target.length; i++) {
        const ch = target[i];
        if (i < locked || /\s/.test(ch)) {
          out += ch;
        } else {
          const rand = SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
          out += isCjk(ch) ? rand : rand;
        }
      }
      el.textContent = out;
    };

    renderFrame();
    const timer = setInterval(() => {
      locked++;
      if (locked >= target.length) {
        clearInterval(timer);
        scrambleTimers.delete(el);
        el.textContent = target;
        if (typeof o.onDone === 'function') o.onDone();
        return;
      }
      renderFrame();
    }, stepMs);

    scrambleTimers.set(el, timer);
    return () => {
      clearInterval(timer);
      if (scrambleTimers.get(el) === timer) scrambleTimers.delete(el);
      el.textContent = target;
    };
  }

  // ============ 07 磁吸按钮 (Magnetic Button) ============
  function initMagnetic(selector, opts) {
    if (typeof document === 'undefined') return () => {};
    const o = opts || {};
    const radius = Number.isFinite(o.radius) ? o.radius : 95;
    const strength = Number.isFinite(o.strength) ? o.strength : 0.30;
    const maxShift = Number.isFinite(o.maxShift) ? o.maxShift : 14;

    const onMove = (e) => {
      if (isReducedMotion()) return;
      document.querySelectorAll(selector).forEach(btn => {
        const r = btn.getBoundingClientRect();
        if (!r.width || !r.height) return;
        const cx = r.left + r.width / 2;
        const cy = r.top + r.height / 2;
        const dx = e.clientX - cx;
        const dy = e.clientY - cy;
        const dist = Math.hypot(dx, dy);
        if (dist < radius) {
          const sx = Math.max(-maxShift, Math.min(maxShift, dx * strength));
          const sy = Math.max(-maxShift, Math.min(maxShift, dy * strength));
          btn.style.transition = 'transform 100ms ease-out';
          btn.style.transform = 'translate3d(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px,0)';
          btn.classList.add('fx-magnetic-active');
        } else if (btn.classList.contains('fx-magnetic-active')) {
          btn.style.transition = 'transform 0.52s cubic-bezier(.22, 1.4, .36, 1)';
          btn.style.transform = 'translate3d(0,0,0)';
          btn.classList.remove('fx-magnetic-active');
        }
      });
    };

    const onLeave = () => {
      document.querySelectorAll(selector).forEach(btn => {
        btn.style.transition = 'transform 0.52s cubic-bezier(.22, 1.4, .36, 1)';
        btn.style.transform = 'translate3d(0,0,0)';
        btn.classList.remove('fx-magnetic-active');
      });
    };

    document.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave, { passive: true });
    const stop = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
    cleanupFns.push(stop);
    return stop;
  }

  // ============ 09 黏性融合导航 (Gooey Nav) ============
  function initGooeyNav(navContainer, itemSelector) {
    if (!navContainer) return { moveTo() {} };
    const stage = navContainer.querySelector('.goo-stage');
    const pill = stage && stage.querySelector('.goo-pill');
    const blob = stage && stage.querySelector('.goo-blob');
    if (!stage || !pill || !blob) return { moveTo() {} };

    const moveTo = (target, animate) => {
      const el = target || navContainer.querySelector(itemSelector + '.active');
      if (!el) return;
      const top = el.offsetTop;
      const height = el.offsetHeight || 36;
      const left = el.offsetLeft;
      const width = el.offsetWidth || 180;
      const useAnim = animate !== false && !isReducedMotion();

      const applyBox = (node, dur, delay) => {
        node.style.transition = useAnim
          ? ('transform ' + dur + 's cubic-bezier(.22, 1, .36, 1) ' + delay + 's, ' +
             'height ' + dur + 's cubic-bezier(.22, 1, .36, 1) ' + delay + 's, ' +
             'width ' + dur + 's cubic-bezier(.22, 1, .36, 1) ' + delay + 's')
          : 'none';
        node.style.transform = 'translate3d(' + left + 'px,' + top + 'px,0)';
        node.style.width = width + 'px';
        node.style.height = height + 'px';
      };

      stage.classList.add('is-ready');
      applyBox(pill, 0.44, 0);
      applyBox(blob, 0.58, 0.04);
    };

    const onResize = () => moveTo(null, false);
    if (typeof window !== 'undefined') window.addEventListener('resize', onResize, { passive: true });
    // 首帧同步初始位置
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => moveTo(null, false));
    else moveTo(null, false);

    return { moveTo };
  }

  // ============ 10 光标拖尾 (Cursor Trail) ============
  function initCursorTrail() {
    if (typeof document === 'undefined' || !document.body) return null;
    if (trailController) return trailController;

    const canvas = document.createElement('canvas');
    canvas.className = 'fx-trail-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(canvas);
    const ctx = canvas.getContext && canvas.getContext('2d');
    if (!ctx) return null;

    const COUNT = 12;
    const pts = Array.from({ length: COUNT }, () => ({ x: -100, y: -100 }));
    let active = !isReducedMotion();
    let tx = -100, ty = -100;
    let opacity = 0;
    let lastMove = 0;
    let rafId = 0;

    const resize = () => {
      const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
      canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
      canvas.style.width = window.innerWidth + 'px';
      canvas.style.height = window.innerHeight + 'px';
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const draw = () => {
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      if (!active) { rafId = 0; return; }

      const idle = Date.now() - lastMove > 250;
      if (idle) opacity = Math.max(0, opacity - 0.08);
      else opacity = Math.min(1, opacity + 0.16);

      pts[0].x += (tx - pts[0].x) * 0.42;
      pts[0].y += (ty - pts[0].y) * 0.42;
      for (let i = 1; i < COUNT; i++) {
        pts[i].x += (pts[i - 1].x - pts[i].x) * 0.44;
        pts[i].y += (pts[i - 1].y - pts[i].y) * 0.44;
      }

      if (opacity > 0.01) {
        const isLight = document.documentElement.dataset.theme === 'neumorph';
        for (let i = COUNT - 1; i >= 0; i--) {
          const t = 1 - i / COUNT;
          const r = 1.6 + t * 5.2;
          const alpha = opacity * t * (isLight ? 0.34 : 0.44);
          ctx.beginPath();
          ctx.arc(pts[i].x, pts[i].y, r, 0, Math.PI * 2);
          ctx.fillStyle = i < 4
            ? 'rgba(126,150,255,' + alpha.toFixed(3) + ')'
            : (i < 8 ? 'rgba(168,85,247,' + alpha.toFixed(3) + ')' : 'rgba(56,189,248,' + alpha.toFixed(3) + ')');
          ctx.fill();
        }
      }

      if (opacity > 0.01 || !idle) {
        rafId = requestAnimationFrame(draw);
      } else {
        ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        rafId = 0;
      }
    };

    const onMove = (e) => {
      if (!active) return;
      if (tx < -50) pts.forEach(p => { p.x = e.clientX; p.y = e.clientY; });
      tx = e.clientX;
      ty = e.clientY;
      lastMove = Date.now();
      if (!rafId) rafId = requestAnimationFrame(draw);
    };

    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('mousemove', onMove, { passive: true });

    trailController = {
      setActive(v) {
        active = !!v;
        if (!active) {
          opacity = 0;
          if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
          ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
        }
      },
      destroy() {
        active = false;
        if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
        window.removeEventListener('resize', resize);
        document.removeEventListener('mousemove', onMove);
        if (canvas.parentElement) canvas.parentElement.removeChild(canvas);
        trailController = null;
      }
    };
    cleanupFns.push(trailController.destroy);
    return trailController;
  }

  // ============ 12 点击涟漪 (Ripple) ============
  function initRipple(selector) {
    if (typeof document === 'undefined') return () => {};

    const onDown = (e) => {
      if (isReducedMotion()) return;
      const host = e.target && e.target.closest ? e.target.closest(selector) : null;
      if (!host || host.disabled) return;
      const r = host.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const size = Math.max(r.width, r.height) * 0.55;
      const ripple = document.createElement('span');
      ripple.className = 'fx-ripple';
      ripple.style.width = size + 'px';
      ripple.style.height = size + 'px';
      ripple.style.left = (e.clientX - r.left - size / 2) + 'px';
      ripple.style.top = (e.clientY - r.top - size / 2) + 'px';
      host.classList.add('fx-ripple-host');
      host.appendChild(ripple);
      const remove = () => { if (ripple.parentElement) ripple.parentElement.removeChild(ripple); };
      ripple.addEventListener('animationend', remove, { once: true });
      setTimeout(remove, 650);
    };

    document.addEventListener('pointerdown', onDown, { passive: true });
    const stop = () => document.removeEventListener('pointerdown', onDown);
    cleanupFns.push(stop);
    return stop;
  }

  const api = {
    THEME_KEY,
    MOTION_KEY,
    getTheme,
    setTheme,
    getMotionEnabled,
    setMotionEnabled,
    isReducedMotion,
    applySavedPrefs,
    initTilt,
    initSpotlight,
    initRefraction,
    scrambleText,
    initMagnetic,
    initGooeyNav,
    initCursorTrail,
    initRipple
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    try {
      Object.defineProperty(root, 'YtUiFx', {
        value: api, configurable: true, writable: true, enumerable: false
      });
    } catch (_e) {
      root.YtUiFx = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
