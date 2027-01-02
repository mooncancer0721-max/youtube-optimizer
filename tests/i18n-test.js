// i18n verification suite (10 checks)
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const repoDir = path.join(__dirname, '..');
let passed = 0;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    passed++;
    console.log('  ✓ ' + name);
  } catch (e) {
    failed++;
    process.exitCode = 1;
    console.error('  ✗ ' + name + ' → ' + e.message);
  }
}

function placeholdersOf(str) {
  const set = new Set();
  const re = /\{(\w+)\}/g;
  let m;
  while ((m = re.exec(String(str)))) set.add(m[1]);
  return [...set].sort();
}

function loadFreshI18n(opts) {
  opts = opts || {};
  const store = Object.assign({}, opts.storage || {});
  const changeListeners = [];
  const docEl = { lang: '' };
  const sandbox = {
    console,
    navigator: opts.navigator !== undefined ? opts.navigator : undefined,
    chrome: opts.chrome !== undefined ? opts.chrome : {
      storage: {
        local: {
          get(keys, cb) {
            const out = {};
            const arr = Array.isArray(keys) ? keys : [keys];
            arr.forEach((k) => { if (Object.prototype.hasOwnProperty.call(store, k)) out[k] = store[k]; });
            if (typeof cb === 'function') cb(out);
            return Promise.resolve(out);
          },
          set(obj) {
            const changes = {};
            Object.keys(obj || {}).forEach((k) => {
              changes[k] = { oldValue: store[k], newValue: obj[k] };
              store[k] = obj[k];
            });
            return Promise.resolve();
          }
        },
        onChanged: {
          addListener(fn) { changeListeners.push(fn); }
        }
      }
    },
    document: {
      documentElement: docEl,
      title: '',
      querySelectorAll() { return []; },
      createElement() { return {}; }
    },
    Map, Set, WeakSet, JSON, Math, Date, Number, String, Object, Array, RegExp, Promise, Error
  };
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(repoDir, 'i18n.js'), 'utf8');
  vm.runInContext(src, sandbox);
  return { api: sandbox.XI18N, store, changeListeners, docEl, sandbox };
}

(async function main() {
  console.log('YouTube Optimizer - i18n Tests');
  const I18N = require(path.join(repoDir, 'i18n.js'));

  // 1. Exports contract
  await check('1. Exports LANGS, DICTS, t, resolveLang, getLang, setLang, init, onChange, applyDom', () => {
    assert.deepStrictEqual(I18N.LANGS, ['zh-CN', 'zh-TW', 'en', 'ja']);
    assert.deepStrictEqual(I18N.SETTING_VALUES, ['auto', 'zh-CN', 'zh-TW', 'en', 'ja']);
    assert.strictEqual(I18N.STORAGE_KEY, 'uiLang');
    for (const fn of ['t', 'resolveLang', 'getLang', 'setLang', 'init', 'onChange', 'applyDom', 'detectBrowserLang', 'getSetting', 'syncLangSelect', 'bindLangSelect', 'buildLangPills']) {
      assert.strictEqual(typeof I18N[fn], 'function', 'Missing export: ' + fn);
    }
    assert.ok(I18N.DICTS && I18N.DICTS['zh-CN'] && I18N.DICTS['zh-TW'] && I18N.DICTS.en && I18N.DICTS.ja);
  });

  // 2. Exact key parity & zero empty/whitespace-only strings
  await check('2. Exact key parity across zh-CN/zh-TW/en/ja with zero empty/whitespace-only values', () => {
    const zhKeys = Object.keys(I18N.DICTS['zh-CN']).sort();
    const twKeys = Object.keys(I18N.DICTS['zh-TW']).sort();
    const enKeys = Object.keys(I18N.DICTS.en).sort();
    const jaKeys = Object.keys(I18N.DICTS.ja).sort();
    const zhSet = new Set(zhKeys);
    const twSet = new Set(twKeys);
    const enSet = new Set(enKeys);
    const jaSet = new Set(jaKeys);

    const missingInTw = zhKeys.filter(k => !twSet.has(k));
    const missingInEn = zhKeys.filter(k => !enSet.has(k));
    const missingInJa = zhKeys.filter(k => !jaSet.has(k));
    const extraInTw = twKeys.filter(k => !zhSet.has(k));
    const extraInEn = enKeys.filter(k => !zhSet.has(k));
    const extraInJa = jaKeys.filter(k => !zhSet.has(k));
    assert.deepStrictEqual({ missingInTw, missingInEn, missingInJa, extraInTw, extraInEn, extraInJa }, {
      missingInTw: [], missingInEn: [], missingInJa: [], extraInTw: [], extraInEn: [], extraInJa: []
    });

    for (const lang of I18N.LANGS) {
      for (const [k, v] of Object.entries(I18N.DICTS[lang])) {
        assert.strictEqual(typeof v, 'string', `${lang}.${k} must be string`);
        assert.ok(v.trim().length > 0, `${lang}.${k} is empty or whitespace`);
      }
    }
  });

  // 3. Identical placeholder sets across all 4 langs
  await check('3. Identical {placeholder} sets across all 4 languages', () => {
    const mismatches = [];
    for (const key of Object.keys(I18N.DICTS['zh-CN'])) {
      const pZh = placeholdersOf(I18N.DICTS['zh-CN'][key]);
      const pTw = placeholdersOf(I18N.DICTS['zh-TW'][key]);
      const pEn = placeholdersOf(I18N.DICTS.en[key]);
      const pJa = placeholdersOf(I18N.DICTS.ja[key]);
      if (JSON.stringify(pZh) !== JSON.stringify(pTw) || JSON.stringify(pZh) !== JSON.stringify(pEn) || JSON.stringify(pZh) !== JSON.stringify(pJa)) {
        mismatches.push({ key, pZh, pTw, pEn, pJa });
      }
    }
    assert.deepStrictEqual(mismatches, []);
  });

  // 4. t() interpolation & fallback
  await check('4. t() interpolation, zh-CN fallback, and missing key fallback', async () => {
    const { api, changeListeners } = loadFreshI18n({ storage: { uiLang: 'en' } });
    await api.init();
    assert.strictEqual(api.getLang(), 'en');
    assert.strictEqual(api.t('popup.sub.cues', { src: 'CC ', count: 12 }), 'CC 12 cues');
    assert.strictEqual(api.t('no.such.key.xyz'), 'no.such.key.xyz');

    // Temporarily delete a key from en dict to confirm zh-CN fallback
    const orig = api.DICTS.en['common.close'];
    delete api.DICTS.en['common.close'];
    assert.strictEqual(api.t('common.close'), api.DICTS['zh-CN']['common.close']);
    api.DICTS.en['common.close'] = orig;

    // Storage listener sync test + onChange unsubscribe
    let calls = 0;
    const unsub = api.onChange(() => { calls++; });
    assert.strictEqual(changeListeners.length, 1);
    changeListeners[0]({ uiLang: { oldValue: 'en', newValue: 'ja' } }, 'local');
    assert.strictEqual(api.getLang(), 'ja');
    assert.strictEqual(calls, 1);
    unsub();
    await api.setLang('zh-CN');
    assert.strictEqual(calls, 1);
  });

  // 5. resolveLang() mapping
  await check('5. resolveLang() maps zh-CN/zh-SG -> zh-CN, zh-TW/zh-HK/zh-Hant -> zh-TW, ja-JP, en-US, fr-FR, and empty -> zh-CN', () => {
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'zh-CN' }, chrome: null }).api.resolveLang('auto'), 'zh-CN');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'zh-SG' }, chrome: null }).api.resolveLang('auto'), 'zh-CN');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'zh-TW' }, chrome: null }).api.resolveLang('auto'), 'zh-TW');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'zh-HK' }, chrome: null }).api.resolveLang('auto'), 'zh-TW');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'zh-Hant' }, chrome: null }).api.resolveLang('auto'), 'zh-TW');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'ja-JP' }, chrome: null }).api.resolveLang('auto'), 'ja');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'en-US' }, chrome: null }).api.resolveLang('auto'), 'en');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'fr-FR' }, chrome: null }).api.resolveLang('auto'), 'en');
    assert.strictEqual(loadFreshI18n({ navigator: null, chrome: null }).api.resolveLang('auto'), 'zh-CN');
    assert.strictEqual(loadFreshI18n({ navigator: { language: 'en-US' }, chrome: null }).api.resolveLang('ja'), 'ja');
  });

  // 6. Every data-i18n* attribute in popup.html and options.html exists in DICTS['zh-CN']
  await check('6. All data-i18n* keys in popup.html and options.html exist in DICTS["zh-CN"]', () => {
    const attrRe = /data-i18n(?:-(?:title|placeholder|aria-label))?="([^"]+)"/g;
    const missing = [];
    for (const file of ['popup.html', 'options.html']) {
      const html = fs.readFileSync(path.join(repoDir, file), 'utf8');
      let m;
      while ((m = attrRe.exec(html))) {
        const key = m[1];
        if (!Object.prototype.hasOwnProperty.call(I18N.DICTS['zh-CN'], key)) {
          missing.push(`${file}: ${key}`);
        }
      }
    }
    assert.deepStrictEqual(missing, []);
  });

  // 7. Every literal t('...') / _t('...') / XI18N.t('...') / setStatusKey('...') in UI JS files exists
  await check('7. All literal t()/_t()/XI18N.t()/setStatusKey() keys in UI JS files exist in DICTS["zh-CN"]', () => {
    const jsFiles = ['popup.js', 'options.js', 'options-ui.js', 'content.js', 'enhancer.js', 'subtitle-roast.js'];
    const callRe = /\b(?:XI18N\.t|I18N\.t|i18n\.t|_t|setStatusKey)\(\s*['"]([^'"]+)['"]/g;
    const missing = [];
    for (const file of jsFiles) {
      const src = fs.readFileSync(path.join(repoDir, file), 'utf8');
      let m;
      while ((m = callRe.exec(src))) {
        const key = m[1];
        if (!Object.prototype.hasOwnProperty.call(I18N.DICTS['zh-CN'], key)) {
          missing.push(`${file}: ${key}`);
        }
      }
    }
    assert.deepStrictEqual(missing, []);
  });

  // 8. _locales/{zh_CN,zh_TW,en,ja}/messages.json exist, valid JSON, identical non-empty keys, cover __MSG_*__
  await check('8. _locales/{zh_CN,zh_TW,en,ja}/messages.json valid, parity, and cover manifest __MSG_*__', () => {
    const manifestRaw = fs.readFileSync(path.join(repoDir, 'manifest.json'), 'utf8');
    const msgRefs = new Set();
    const msgRe = /__MSG_([A-Za-z0-9_@]+)__/g;
    let m;
    while ((m = msgRe.exec(manifestRaw))) msgRefs.add(m[1]);
    assert.ok(msgRefs.size >= 3, 'Expected __MSG_*__ placeholders in manifest.json');

    const locales = ['zh_CN', 'zh_TW', 'en', 'ja'];
    const keySets = {};
    for (const loc of locales) {
      const p = path.join(repoDir, '_locales', loc, 'messages.json');
      assert.ok(fs.existsSync(p), 'Missing ' + p);
      const data = JSON.parse(fs.readFileSync(p, 'utf8'));
      const keys = Object.keys(data).sort();
      keySets[loc] = keys;
      for (const k of keys) {
        assert.ok(data[k] && typeof data[k].message === 'string' && data[k].message.trim().length > 0,
          `${loc}.${k}.message must be non-empty string`);
      }
      for (const ref of msgRefs) {
        assert.ok(Object.prototype.hasOwnProperty.call(data, ref), `${loc} missing ${ref}`);
      }
    }
    assert.deepStrictEqual(keySets.zh_CN, keySets.zh_TW);
    assert.deepStrictEqual(keySets.zh_CN, keySets.en);
    assert.deepStrictEqual(keySets.zh_CN, keySets.ja);
  });

  // 9. manifest.json no UTF-8 BOM, default_locale: "zh_CN", i18n.js first in content_scripts[0].js
  await check('9. manifest.json has no BOM, default_locale="zh_CN", and i18n.js first in content_scripts[0].js', () => {
    const buf = fs.readFileSync(path.join(repoDir, 'manifest.json'));
    assert.ok(!(buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF), 'manifest.json must not have UTF-8 BOM');
    const mf = JSON.parse(buf.toString('utf8'));
    assert.strictEqual(mf.default_locale, 'zh_CN');
    assert.strictEqual(mf.content_scripts[0].js[0], 'i18n.js');
  });

  // 10. i18n.js does not contain .innerHTML (also check popup.js & options.js)
  await check('10. i18n.js (and popup.js/options.js) do not contain .innerHTML', () => {
    for (const file of ['i18n.js', 'popup.js', 'options.js']) {
      const src = fs.readFileSync(path.join(repoDir, file), 'utf8');
      assert.ok(!/\.innerHTML\b/.test(src), file + ' must not contain .innerHTML');
    }
  });

  console.log(`\n${failed ? '❌' : '✅'} ${passed} passed, ${failed} failed`);
})();
