/**
 * 逐帧超分/降噪网络：权重装载 + CPU 参考实现。
 *
 * 这里没有任何"模型文件解析器"的花活：权重就是一个 float16 的二进制块，布局在图层的
 * JSON 里写清楚（wOffset/wBytes/bOffset/bBytes），这里只负责把 fp16 读成 fp32，
 * 再按 (in, ky, kx) x out 的排布喂给着色器或跑一遍 CPU 版本。
 *
 * 为什么还要一个 CPU 版本：GPU 上跑错了不会报错，只会悄悄糊一点、锐一点，肉眼很难
 * 判断"到底是网络在干活，还是原来的 Lanczos 在干活"。所以训练时导出 fixture.json，
 * 单元测试用这里的 forward() 复算一遍，和 PyTorch 的输出对齐到 2e-3 以内——
 * 只要对齐了，就说明卷积顺序、padding、通道打包、残差相加没有一处写错。
 *
 * 权重布局（与 dl/train/train_srnet.py 的 export_weights 严格对应）：
 *   texel(x, y).rgba = [w[4y+0, in, ky, kx], w[4y+1, in, ky, kx], ...]
 *   x = in * 9 + ky * 3 + kx,  纹理尺寸 w = in*9, h = ceil(out/4)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    const api = factory();
    try {
      Object.defineProperty(root, 'BiliDLNet', { value: api, configurable: true, writable: true, enumerable: false });
    } catch (_e) {
      root.BiliDLNet = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const MODEL_VERSION = 1;

  // ---------- float16 <-> float32 ----------
  const f32 = new Float32Array(1);
  const u32 = new Uint32Array(f32.buffer);

  function halfToFloat(h) {
    const s = (h & 0x8000) ? -1 : 1;
    const e = (h >> 10) & 0x1f;
    const m = h & 0x3ff;
    if (e === 0) return s * m * 5.960464477539063e-8; // 2^-24
    if (e === 31) return m ? NaN : s * Infinity;
    return s * (1 + m / 1024) * Math.pow(2, e - 15);
  }

  function floatToHalf(v) {
    f32[0] = v;
    const x = u32[0];
    const sign = (x >> 16) & 0x8000;
    let exp = ((x >> 23) & 0xff) - 127 + 15;
    let mant = x & 0x7fffff;
    if (exp <= 0) {
      if (exp < -10) return sign;
      mant = (mant | 0x800000) >> (1 - exp);
      return sign | (mant >> 13);
    }
    if (exp >= 31) return sign | 0x7c00;
    return sign | (exp << 10) | (mant >> 13);
  }

  function decodeHalfBuffer(buf) {
    const src = new Uint16Array(buf.buffer || buf, (buf.byteOffset || 0), (buf.byteLength || buf.length * 2) >> 1);
    const out = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) out[i] = halfToFloat(src[i]);
    return out;
  }

  // ---------- 权重 ----------
  function parseModel(json, bin) {
    if (!json || !Array.isArray(json.layers) || !json.layers.length) {
      throw new Error('模型描述无效：缺少 layers');
    }
    const bytes = new Uint8Array(bin);
    const all = decodeHalfBuffer(bytes);
    const base = (bytes.byteOffset || 0) >> 1;
    return {
      doc: json,
      version: json.version || MODEL_VERSION,
      channels: json.channels,
      scale: json.scale || 2,
      layers: json.layers.map((L) => ({
        in: L.in,
        out: L.out,
        k: L.k || 3,
        relu: !!L.relu,
        w: L.w,
        b: L.b,
        weight: all.subarray(base + (L.wOffset >> 1), base + ((L.wOffset + L.wBytes) >> 1)),
        bias: all.subarray(base + (L.bOffset >> 1), base + ((L.bOffset + L.bBytes) >> 1)),
      })),
    };
  }

  // ---------- CPU 参考实现 ----------
  function clamp01(v) {
    return v < 0 ? 0 : (v > 1 ? 1 : v);
  }

  /**
   * @param {{data:Float32Array,h:number,w:number}} img 3 通道交错（RGBRGB...），取值 0..1
   * @param {object} model parseModel 的结果
   * @param {{bias:boolean}} [opts] bias=false 只算残差，不加上输入（测试里用）
   */
  function forward(img, model, opts) {
    const H = img.h;
    const W = img.w;
    const withResidual = !(opts && opts.bias === false);
    let cur = { data: img.data, ch: 3 };
    let residual = null;

    for (let li = 0; li < model.layers.length; li++) {
      const L = model.layers[li];
      const out = new Float32Array(W * H * L.out);
      const taps = L.k * L.k;
      const texW = L.w[0];
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          for (let o = 0; o < L.out; o++) {
            const g = (o / 4) | 0;
            const c = o & 3;
            let acc = L.bias[g * 4 + c];
            for (let i = 0; i < L.in; i++) {
              for (let ky = -1; ky <= 1; ky++) {
                const sy = y + ky;
                if (sy < 0 || sy >= H) continue;
                for (let kx = -1; kx <= 1; kx++) {
                  const sx = x + kx;
                  if (sx < 0 || sx >= W) continue;
                  const wv = L.weight[((g * texW) + (i * 9 + (ky + 1) * 3 + (kx + 1))) * 4 + c];
                  acc += wv * cur.data[(sy * W + sx) * cur.ch + i];
                }
              }
            }
            if (L.relu && acc < 0) acc = 0;
            out[(y * W + x) * L.out + o] = acc;
          }
        }
      }
      cur = { data: out, ch: L.out };
      if (li === model.layers.length - 1) residual = out;
    }

    if (!withResidual) return { data: residual, h: H, w: W, ch: 3 };

    // 残差加回原始（已上采样）输入，再 clamp —— 和着色器的最后一步一致
    const src = img.data;
    const fin = new Float32Array(W * H * 3);
    for (let p = 0; p < W * H; p++) {
      for (let c = 0; c < 3; c++) {
        fin[p * 3 + c] = clamp01(src[p * 3 + c] + residual[p * 3 + c]);
      }
    }
    return { data: fin, h: H, w: W, ch: 3 };
  }

  /** 从 fixture（Python 导出的 JSON）还原输入张量 */
  function tensorFromNCHW(arr) {
    // 训练脚本 dump 出来的是 [1,C,H,W]（带 batch 维），这里统一剥掉，
    // 否则调用方传 NCHW 就会把 batch 当成通道数，静默算出 NaN。
    if (arr.length === 1 && Array.isArray(arr[0]) && Array.isArray(arr[0][0])) arr = arr[0];
    const ch = arr.length;
    const h = arr[0].length;
    const w = arr[0][0].length;
    const data = new Float32Array(w * h * ch);
    for (let c = 0; c < ch; c++) {
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) data[(y * w + x) * ch + c] = arr[c][y][x];
      }
    }
    return { data, h, w, ch };
  }

  function maxAbsDiff(a, b) {
    let m = 0;
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) {
      const d = Math.abs(a[i] - b[i]);
      if (d > m) m = d;
    }
    return m;
  }

  // ---------- 装载 ----------
  const DEFAULT_WEIGHTS = {
    bin: 'dl/weights/sr2x.bin',
    json: 'dl/weights/sr2x.json',
  };

  function resolveUrl(path) {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
        return chrome.runtime.getURL(path);
      }
    } catch (_e) { /* 非扩展环境 */ }
    return path;
  }

  async function loadModel(fetchImpl, paths) {
    const P = Object.assign({}, DEFAULT_WEIGHTS, paths || {});
    const doFetch = fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!doFetch) throw new Error('没有可用的 fetch');
    const [jr, br] = await Promise.all([doFetch(resolveUrl(P.json)), doFetch(resolveUrl(P.bin))]);
    if (!jr.ok || !br.ok) throw new Error('权重装载失败：HTTP ' + (jr.status || '?') + '/' + (br.status || '?'));
    const [json, bin] = await Promise.all([jr.json(), br.arrayBuffer()]);
    return parseModel(json, bin);
  }

  return {
    MODEL_VERSION,
    DEFAULT_WEIGHTS,
    halfToFloat,
    floatToHalf,
    decodeHalfBuffer,
    parseModel,
    forward,
    tensorFromNCHW,
    maxAbsDiff,
    loadModel,
    resolveUrl,
  };
});
