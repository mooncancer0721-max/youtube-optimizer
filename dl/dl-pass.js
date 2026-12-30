/**
 * WebGL 上的逐帧超分/降噪 pass（深度学习推理）。
 *
 * 分工：这个文件只管"把网络跑在 GPU 上"——分块、半浮点纹理、权重纹理、ping-pong；
 * content.js 负责决定什么时候跑、跑多大、跑不动了怎么降级。
 *
 * 为什么按 tile 跑而不是整帧：
 *   8K 帧的中间特征图按 fp16 算，一层 16 通道就是 7680*4320*16*2 = 1GB，纹理直接爆掉；
 *   而且 WebGL 单张纹理还有实现上限（通常 16384）。所以按 512x512 分块，
 *   每块多带 8 像素 halo 让卷积的边界吃到邻居的真实像素，只把中间那块写回去。
 *
 * 为什么用 RGBA16F 打包通道：
 *   WebGL1/2 的 sampler 只能一次拿 4 个分量。8 个通道 = 2 张纹理，
 *   一次卷积要写 8 个输出通道，就用 2 次 draw（每次写 4 个），
 *   比开 MRT（WebGL2 还要 GLSL 3.00 + draw_buffers 扩展）省事得多。
 *
 * 数值链路必须和 dl/train/srnet.py 一模一样，任何一处不同都会让权重"看起来能跑但结果是糊的"：
 *   bicubic(Catmull-Rom, a=-0.75, align_corners=False) 上采样 → 3x3 conv ×4（前 3 层 ReLU）
 *   → 残差加回上采样图 → clamp(0,1)。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    const api = factory();
    try {
      Object.defineProperty(root, 'BiliDLPass', { value: api, configurable: true, writable: true, enumerable: false });
    } catch (_e) {
      root.BiliDLPass = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 每块输出的边长（像素）。分块只为限制单张特征纹理的体积，但块边界会留下
  // 极淡的竖/横接缝（强度拉满时肉眼可见），所以小画幅干脆一块画完：
  // 803×452 这类常见尺寸走单块，接缝从根上不存在。
  const TILE = 512;
  const TILE_BUDGET = 3.0e6;  // 超过这个像素数才真的分块
  const HALO = 8;        // 每边多带的像素；4 层 3x3 的感受野是 9，8 够用且留余量

  const VERT = [
    'attribute vec2 a_position;',
    'attribute vec2 a_texCoord;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = a_texCoord;',
    '  gl_Position = vec4(a_position, 0.0, 1.0);',
    '}'
  ].join('\n');

  // Catmull-Rom（PyTorch 的 bicubic，a = -0.75）。两次一维插值，16 个 tap。
  const CUBIC = [
    'float cubicW(float t) {',
    '  float a = -0.75;',
    '  float x = abs(t);',
    '  if (x <= 1.0) return ((a + 2.0) * x - (a + 3.0)) * x * x + 1.0;',
    '  if (x < 2.0) return (((x - 5.0) * x + 8.0) * x - 4.0) * a;',
    '  return 0.0;',
    '}',
    'vec4 sampleBicubic(sampler2D tex, vec2 uv, vec2 texelSize) {',
    '  vec2 pos = uv / texelSize - 0.5;',
    '  vec2 f = fract(pos);',
    '  vec2 base = floor(pos);',
    '  vec4 acc = vec4(0.0);',
    '  float wsum = 0.0;',
    '  for (int j = -1; j <= 2; j++) {',
    '    for (int i = -1; i <= 2; i++) {',
    '      float wx = cubicW(float(i) - f.x);',
    '      float wy = cubicW(float(j) - f.y);',
    '      vec2 c = clamp(base + vec2(float(i), float(j)), vec2(0.0), vec2(1.0 / texelSize - 1.0));',
    '      acc += texture2D(tex, (c + 0.5) * texelSize) * (wx * wy);',
    '      wsum += wx * wy;',
    '    }',
    '  }',
    '  return acc / max(wsum, 1e-6);',
    '}'
  ].join('\n');

  // 上采样 + 灌进特征纹理：把 src 的 bicubic 结果写进 (tile + 2*halo) 的第一张特征图
  const PREP_FRAG = [
    'precision highp float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_src;',
    'uniform vec2 u_srcTexel;',
    'uniform float u_scale;',        // sr 相对 src 的放大倍数
    'uniform vec2 u_origin;',        // 本块在 sr 空间的左上角（已减去 halo），单位像素
    'uniform vec2 u_srSize;',
    'uniform float u_featSize;',
    CUBIC,
    'void main() {',
    '  vec2 p = u_origin + v_uv * u_featSize;',       // sr 像素坐标
    '  vec2 srcPos = (p + 0.5) / u_scale - 0.5;',
    '  vec2 uv = (srcPos + 0.5) * u_srcTexel;',
    '  vec3 c = sampleBicubic(u_src, uv, u_srcTexel).rgb;',
    '  c = clamp((c - 0.5 / 255.0) / (1.0 - 1.0 / 255.0), 0.0, 1.0);',
    '  gl_FragColor = vec4(c, 1.0);',
    '}'
  ].join('\n');

  // 一层卷积：in_ch 个输入通道 × 9 taps；一次只写 4 个输出通道（u_group 选哪一组）
  function convFrag(inCh) {
    return [
      'precision highp float;',
      'varying vec2 v_uv;',
      'uniform sampler2D u_feat0;',   // 通道 0-3
      'uniform sampler2D u_feat1;',   // 通道 4-7
      'uniform sampler2D u_w;',       // 权重：宽 in_ch*9，高 ceil(out/4)，RGBA = 4 个输出通道
      'uniform vec4 u_bias;',
      'uniform float u_featSize;',
      'uniform float u_outCh;',
      'uniform float u_relu;',
      'uniform vec2 u_wSize;',
      'uniform float u_wRow;',   // 本组 4 个输出通道所在的行中心：(g+0.5)/h
      'void main() {',
      '  vec2 step = vec2(1.0 / u_featSize);',
      '  vec4 acc = u_bias;',
      '  for (int ky = 0; ky < 3; ky++) {',
      '    for (int kx = 0; kx < 3; kx++) {',
      '      vec2 uv = v_uv + vec2(float(kx - 1), float(ky - 1)) * step;',
      '      for (int i = 0; i < ' + inCh + '; i++) {',
      '        float v = (i < 4)',
      '          ? texture2D(u_feat0, uv)[i]',
      '          : texture2D(u_feat1, uv)[i - 4];',
      '        vec2 wtc = vec2((float(i) * 9.0 + float(ky) * 3.0 + float(kx) + 0.5) / u_wSize.x, u_wRow);',
      '        acc += texture2D(u_w, wtc) * v;',
      '      }',
      '    }',
      '  }',
      '  if (u_relu > 0.5) acc = max(acc, vec4(0.0));',
      '  gl_FragColor = acc;',
      '}'
    ].join('\n');
  }

  // 把残差加回上采样图，写进 sr 目标（只写中间那块，halo 只用来算卷积）
  const APPLY_FRAG = [
    'precision highp float;',
    'varying vec2 v_uv;',
    'uniform sampler2D u_delta0;',   // 最后一层输出的 3 个通道
    'uniform float u_featSize;',
    'uniform vec2 u_tileOut;',
    'uniform float u_halo;',
    'uniform float u_strength;',
    'void main() {',
    '  // 用实际块输出尺寸做 UV 缩放：末列/末行不足 tilePx 时不再拉伸错位（v1.6.7 修复）',
    '  vec2 featUV = (vec2(u_halo) + v_uv * u_tileOut) / u_featSize;',
    '  // 只输出残差，不带基线：主 pass 把它加到自己的 Lanczos+锐化结果上。',
    '  // 之前输出 base+delta 再当新源，等于在二次重采样过的图上锐化（实测掉 10% 锐度）。',
    '  vec3 delta = texture2D(u_delta0, featUV).rgb;',
    '  vec3 enc = 0.5 + 0.5 * clamp(delta * u_strength, -1.0, 1.0);',
    '  gl_FragColor = vec4(enc, 1.0);',
    '}'
  ].join('\n');

  function compile(gl, type, src, label) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('[B站8K HDR] DL ' + label + ' 编译失败:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function link(gl, fsSrc, label) {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT, label + ' vs');
    const fs = compile(gl, gl.FRAGMENT_SHADER, fsSrc, label + ' fs');
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      return null;
    }
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      console.error('[B站8K HDR] DL ' + label + ' 链接失败:', gl.getProgramInfoLog(p));
      gl.deleteProgram(p);
      return null;
    }
    return p;
  }

  function supportsFloatTargets(gl) {
    // 扩展的隔离世界里 WebGL2RenderingContext 是另一份包装类，instanceof 不一定成立，
    // 所以再用 WebGL2 独有的方法兜一次（texImage3D / createVertexArray 只在 GL2 上有）
    const isGL2 = (typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext)
      || typeof gl.texImage3D === 'function'
      || typeof gl.createVertexArray === 'function';
    if (!isGL2) return false;
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
      return false;
    }
    return true;
  }

  function makeTarget(gl, w, h) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    // 卷积取邻居必须是 NEAREST：半像素偏移下 LINEAR 会把相邻 tap 混进来，等于换了卷积核
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      return null;
    }
    return { tex, fbo, w, h };
  }

  function makeQuad(gl) {
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      -1, -1, 0, 0,
      1, -1, 1, 0,
      -1, 1, 0, 1,
      1, 1, 1, 1,
    ]), gl.STATIC_DRAW);
    return buf;
  }

  function bindQuad(gl, quad, program) {
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    const ap = gl.getAttribLocation(program, 'a_position');
    const at = gl.getAttribLocation(program, 'a_texCoord');
    if (ap >= 0) {
      gl.enableVertexAttribArray(ap);
      gl.vertexAttribPointer(ap, 2, gl.FLOAT, false, 16, 0);
    }
    if (at >= 0) {
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 16, 8);
    }
  }

  function createSRPass(gl) {
    if (!supportsFloatTargets(gl)) return null;
    const prep = link(gl, PREP_FRAG, 'prep');
    const conv3 = link(gl, convFrag(3), 'conv3');
    const conv8 = link(gl, convFrag(8), 'conv8');
    const apply = link(gl, APPLY_FRAG, 'apply');
    if (!prep || !conv8 || !apply) return null;
    const quad = makeQuad(gl);
    const featSize = TILE + HALO * 2;

    const pass = {
      gl,
      prep,
      conv3,
      conv8,
      apply,
      quad,
      featSize,
      tile: TILE,
      halo: HALO,
      // 两张 ping-pong 缓冲，各自两组通道（0-3 / 4-7）
      bufA: null,
      bufB: null,
      base: null,
      weightTex: [],
      weightDoc: null,
      available: true,

      ensureTargets() {
        if (this.bufA && this.bufA[0].w === featSize) return true;
        this.disposeTargets();
        const mk = () => {
          const a = makeTarget(gl, featSize, featSize);
          const b = makeTarget(gl, featSize, featSize);
          if (!a || !b) {
            if (a) { gl.deleteFramebuffer(a.fbo); gl.deleteTexture(a.tex); }
            if (b) { gl.deleteFramebuffer(b.fbo); gl.deleteTexture(b.tex); }
            return null;
          }
          return [a, b];
        };
        this.bufA = mk();
        this.bufB = mk();
        this.base = makeTarget(gl, featSize, featSize);
        if (!this.bufA || !this.bufB || !this.base) {
          this.disposeTargets();
          this.available = false;
          console.warn('[B站8K HDR] DL 特征纹理创建失败（显存不够？），回退解析式管线');
          return false;
        }
        return true;
      },

      disposeTargets() {
        const kill = (pair) => {
          if (!pair) return;
          pair.forEach((t) => {
            try { gl.deleteFramebuffer(t.fbo); gl.deleteTexture(t.tex); } catch (_e) { /* ignore */ }
          });
        };
        kill(this.bufA); kill(this.bufB);
        if (this.base) {
          try { gl.deleteFramebuffer(this.base.fbo); gl.deleteTexture(this.base.tex); } catch (_e) { /* ignore */ }
        }
        this.bufA = null; this.bufB = null; this.base = null;
      },

      /** 把 dl/srnet.js 解析出来的模型上传成纹理（每层一张，RGBA = 4 个输出通道） */
      uploadModel(model) {
        this.disposeWeights();
        const texs = [];
        for (const L of model.layers) {
          const tex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, tex);
          // 权重是 fp32 数组，直接用 RGBA32F 上传（RGBA32F 在 WebGL2 是纹理可采样、不可渲染，正好够用）
          const data = new Float32Array(L.weight.length);
          data.set(L.weight);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, L.w[0], L.w[1], 0, gl.RGBA, gl.FLOAT, data);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          texs.push({ tex, w: L.w[0], h: L.w[1], in: L.in, out: L.out, relu: L.relu, bias: L.bias });
        }
        this.weightTex = texs;
        this.weightDoc = model.doc;
        return true;
      },

      disposeWeights() {
        for (const w of this.weightTex) {
          try { gl.deleteTexture(w.tex); } catch (_e) { /* ignore */ }
        }
        this.weightTex = [];
      },

      /**
       * 跑一遍网络。
       * @param {WebGLTexture} srcTex 源帧（视频纹理或修复 pass 的输出）
       * @param {number} srcW @param {number} srcH 源尺寸
       * @param {number} srW @param {number} srH 输出尺寸（= canvas 尺寸，已按上限裁剪）
       * @param {{tex:WebGLTexture,fbo:WebGLFramebuffer,w:number,h:number}} outTarget 输出 FBO
       * @param {number} strength 残差强度 0..1
       */
      run(srcTex, srcW, srcH, srW, srH, outTarget, strength) {
        if (!this.available || !this.weightTex.length) return false;
        if (!this.ensureTargets()) return false;
        const layers = this.weightTex;
        const feat = this.featSize;
        const scale = srW / srcW;
        const halo = HALO;

        gl.disable(gl.BLEND);
        gl.disable(gl.DEPTH_TEST);

        // 统一按 TILE 分块：1024 会突破 featSize（TILE+HALO*2），越界 + 边缘块 UV 错位（v1.6.7 修复）
        const tilePx = TILE;
        for (let ty = 0; ty < srH; ty += tilePx) {
          for (let tx = 0; tx < srW; tx += tilePx) {
            const tw = Math.min(tilePx, srW - tx);
            const th = Math.min(tilePx, srH - ty);

            // ---- prep：bicubic 上采样进 A 组第 0 张 ----
            gl.bindFramebuffer(gl.FRAMEBUFFER, this.base.fbo);
            gl.viewport(0, 0, feat, feat);
            gl.useProgram(this.prep);
            bindQuad(gl, this.quad, this.prep);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, srcTex);
            gl.uniform1i(gl.getUniformLocation(this.prep, 'u_src'), 0);
            gl.uniform2f(gl.getUniformLocation(this.prep, 'u_srcTexel'), 1 / srcW, 1 / srcH);
            gl.uniform1f(gl.getUniformLocation(this.prep, 'u_scale'), scale);
            gl.uniform2f(gl.getUniformLocation(this.prep, 'u_origin'), tx - halo, ty - halo);
            gl.uniform2f(gl.getUniformLocation(this.prep, 'u_srSize'), srW, srH);
            gl.uniform1f(gl.getUniformLocation(this.prep, 'u_featSize'), feat);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

            // ---- 逐层卷积：读 A 写 B，再写回 A（两组通道各一次 draw）----
            // 第一层的输入是 bicubic 基线；之后在 A/B 之间来回换。
            // 注意 dst 只能在 A/B 里挑：早先让 dst 从 base 起步，第二层就把基线踩掉了
            // （apply 又拿 base 当加残差的底图，表现出来就是整屏偏色）。
            let cur = [this.base, this.base];
            const scratch = [this.bufA, this.bufB];
            let di = 0;
            let dst = scratch[di];
            for (let li = 0; li < layers.length; li++) {
              const L = layers[li];
              const prog = L.in === 3 ? this.conv3 : this.conv8;
              const groups = Math.ceil(L.out / 4);
              for (let g = 0; g < groups; g++) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, dst[g].fbo);
                gl.viewport(0, 0, feat, feat);
                gl.useProgram(prog);
                bindQuad(gl, this.quad, prog);
                gl.activeTexture(gl.TEXTURE0);
                gl.bindTexture(gl.TEXTURE_2D, cur[0].tex);
                gl.uniform1i(gl.getUniformLocation(prog, 'u_feat0'), 0);
                gl.activeTexture(gl.TEXTURE1);
                gl.bindTexture(gl.TEXTURE_2D, cur[1] ? cur[1].tex : cur[0].tex);
                gl.uniform1i(gl.getUniformLocation(prog, 'u_feat1'), 1);
                gl.activeTexture(gl.TEXTURE2);
                gl.bindTexture(gl.TEXTURE_2D, L.tex);
                gl.uniform1i(gl.getUniformLocation(prog, 'u_w'), 2);
                const b = [0, 0, 0, 0];
                for (let c = 0; c < 4; c++) b[c] = L.bias[g * 4 + c] || 0;
                gl.uniform4f(gl.getUniformLocation(prog, 'u_bias'), b[0], b[1], b[2], b[3]);
                gl.uniform1f(gl.getUniformLocation(prog, 'u_featSize'), feat);
                gl.uniform1f(gl.getUniformLocation(prog, 'u_outCh'), L.out);
                gl.uniform1f(gl.getUniformLocation(prog, 'u_relu'), L.relu ? 1 : 0);
                gl.uniform2f(gl.getUniformLocation(prog, 'u_wSize'), L.w, L.h);
                gl.uniform1f(gl.getUniformLocation(prog, 'u_wRow'), (g + 0.5) / L.h);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
              }
              // 交换：本层结果在 dst，下一层从它读；下一层写到另一组缓冲
              cur = dst;
              di ^= 1;
              dst = scratch[di];
            }

            // ---- apply：残差加回 bicubic 基线，只写中间 tw×th ----
            gl.bindFramebuffer(gl.FRAMEBUFFER, outTarget.fbo);
            gl.viewport(tx, ty, tw, th);
            gl.useProgram(this.apply);
            bindQuad(gl, this.quad, this.apply);
            gl.activeTexture(gl.TEXTURE0);
            // 基线在独立的 base 纹理里，卷积全程没碰它
            gl.bindTexture(gl.TEXTURE_2D, this.base.tex);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_2D, cur[0].tex);
            gl.uniform1i(gl.getUniformLocation(this.apply, 'u_delta0'), 1);
            gl.uniform1f(gl.getUniformLocation(this.apply, 'u_featSize'), feat);
            gl.uniform2f(gl.getUniformLocation(this.apply, 'u_tileOut'), tw, th);
            gl.uniform1f(gl.getUniformLocation(this.apply, 'u_halo'), halo);
            gl.uniform1f(gl.getUniformLocation(this.apply, 'u_strength'), strength);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          }
        }

        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, srW, srH);
        return true;
      },

      destroy() {
        this.disposeTargets();
        this.disposeWeights();
        try { gl.deleteBuffer(this.quad); } catch (_e) { /* ignore */ }
        [this.prep, this.conv3, this.conv8, this.apply].forEach((p) => {
          if (p) { try { gl.deleteProgram(p); } catch (_e) { /* ignore */ } }
        });
        this.available = false;
      },
    };

    return pass;
  }

  return {
    TILE,
    HALO,
    VERT,
    PREP_FRAG,
    APPLY_FRAG,
    convFrag,
    CUBIC,
    supportsFloatTargets,
    createSRPass,
  };
});
