/**
 * YouTube 优化助手 - WebGL 8K HDR + 杜比视界 PQ + 本地 DL 超分增强引擎
 * 移植自 B站8K HDR画质增强器 v2.0.1，针对 YouTube 播放器与 SPA 生命周期适配。
 * 默认关闭（enabled: false），不开启时零 GPU 占用。
 */
(function (root) {
  'use strict';

  const LOG = '[YT优化·画质]';
  const PARAMS_VERSION = 7;

  const AUTO_BRIGHTNESS_TARGET = 0.50;
  const AUTO_BRIGHTNESS_SPEED = 0.04;
  const AUTO_BRIGHTNESS_INTERVAL = 20;
  const AUTO_BRIGHTNESS_UP = 0.10;
  const AUTO_BRIGHTNESS_DOWN = -0.06;
  const AUTO_BRIGHTNESS_DEADBAND = 0.03;

  const DV_PEAK_PERCENTILE = 0.995;
  const DV_PEAK_MIN_NITS = 120;
  const DV_PEAK_MAX_NITS = 1000;
  const DV_SOURCE_HEADROOM = 4.0;
  const DV_SCENE_CUT_THRESHOLD = 0.28;
  const DV_FOLLOW_SMOOTH = 0.12;
  const DV_FOLLOW_CUT = 1.0;

  const PARAM_DEFAULTS = {
    sharpness: 0.6, contrast: 0.04, saturation: 0.05, brightness: 0.02,
    hdrStrength: 0, denoise: 0.2, repair: 0.35, detail: 0.12, dither: 1,
    deblock: 0.45, temporal: 0.22, dvMode: 0,
    renderScale: 1.0, vibrance: 0.08, toneCurve: 0.03,
    dynLevels: 1,
    autoPerf: 1,
    dvStrength: 0.85,
    dlMode: 0, dlStrength: 0.6, dlCap: 1440
  };

  const PRESETS = {
    off:      { sharpness: 0,    contrast: 0,    saturation: 0,    vibrance: 0,    brightness: 0,    hdrStrength: 0,    toneCurve: 0,    denoise: 0,    repair: 0,    detail: 0,    dither: 0, deblock: 0,    temporal: 0,    dvMode: 0, dvStrength: 0,    renderScale: 1,   dlMode: 0 },
    repair:   { sharpness: 0.30, contrast: 0,    saturation: 0,    vibrance: 0,    brightness: 0,    hdrStrength: 0,    toneCurve: 0,    denoise: 0.30, repair: 0.70, detail: 0.12, dither: 1, deblock: 0.75, temporal: 0.26, dvMode: 0, dvStrength: 0,    renderScale: 1.0, dlMode: 0 },
    balanced: { sharpness: 0.60, contrast: 0.04, saturation: 0.05, vibrance: 0.08, brightness: 0.02, hdrStrength: 0,    toneCurve: 0.03, denoise: 0.20, repair: 0.35, detail: 0.12, dither: 1, deblock: 0.45, temporal: 0.22, dvMode: 0, dvStrength: 0,    renderScale: 1.0, dlMode: 0 },
    cinema:   { sharpness: 0.40, contrast: 0.10, saturation: 0.12, vibrance: 0.18, brightness: 0.03, hdrStrength: 0.15, toneCurve: 0.06, denoise: 0.15, repair: 0.30, detail: 0.10, dither: 1, deblock: 0.35, temporal: 0.24, dvMode: 0, dvStrength: 0,    renderScale: 1.0, dlMode: 0 },
    hdr:      { sharpness: 0.55, contrast: 0.10, saturation: 0.14, vibrance: 0.20, brightness: 0.02, hdrStrength: 0.55, toneCurve: 0.06, denoise: 0.15, repair: 0.30, detail: 0.12, dither: 1, deblock: 0.40, temporal: 0.24, dvMode: 1, dvStrength: 0.75, renderScale: 1.0, dlMode: 0 },
    dolby:    { sharpness: 0.45, contrast: 0.02, saturation: 0.10, vibrance: 0.24, brightness: 0.0,  hdrStrength: 0.20, toneCurve: 0.02, denoise: 0.12, repair: 0.26, detail: 0.10, dither: 1, deblock: 0.32, temporal: 0.22, dvMode: 1, dvStrength: 1.0,  renderScale: 1.0, dlMode: 0 },
    extreme:  { sharpness: 0.70, contrast: 0.12, saturation: 0.14, vibrance: 0.20, brightness: 0.03, hdrStrength: 0.10, toneCurve: 0.08, denoise: 0.08, repair: 0.25, detail: 0.16, dither: 1, deblock: 0.30, temporal: 0.18, dvMode: 0, dvStrength: 0,    renderScale: 2.5, dlMode: 0 },
    ai:       { sharpness: 0.55, contrast: 0.06, saturation: 0.10, vibrance: 0.16, brightness: 0.02, hdrStrength: 0.15, toneCurve: 0.04, denoise: 0.12, repair: 0.25, detail: 0.18, dither: 1, deblock: 0.30, temporal: 0.12, dvMode: 0, dvStrength: 0,    renderScale: 1.0, dlMode: 2, dlStrength: 0.6, dlCap: 1440 }
  };

  const PERF_LADDER = [
    { scale: 1.00, repair: true },
    { scale: 0.85, repair: true },
    { scale: 0.75, repair: true },
    { scale: 0.75, repair: false }
  ];

  const STATE = {
    enabled: false,
    preset: 'off',
    autoBrightness: true,
    onToast: null,
    video: null,
    canvas: null,
    gl: null,
    program: null,
    programRepair: null,
    dlPass: null,
    dlModel: null,
    dlTarget: null,
    _dlTargetW: 0,
    _dlTargetH: 0,
    _dlTick: 0,
    _dlFrames: 0,
    _dlHasResidual: false,
    _dlSuspended: false,
    _dlLoadPromise: null,
    quadBuffer: null,
    targetA: null,
    targetB: null,
    lastWritten: null,
    _repairFrames: 0,
    _dvExposure: 1.0,
    _dvPeakNits: 160,
    _dvHistPrev: null,
    _dvSceneCut: false,
    _rvfcVideo: null,
    _rvfcHandle: null,
    _rvfcActive: false,
    _rvfcSeq: 0,
    _renderedSeq: -1,
    _lastVideoW: 0,
    _lastVideoH: 0,
    texture: null,
    animationId: null,
    _frameCount: 0,
    _resizeTimer: null,
    _resizeObserver: null,
    _fullscreenHandler: null,
    _seekHandler: null,
    _injectTimer: null,
    _injectRetries: 0,
    _measuredBrightness: 0.5,
    _brightnessBase: PARAM_DEFAULTS.brightness,
    _autoOffset: 0,
    _blackPoint: 0.0,
    _whitePoint: 1.0,
    _perfStep: 0,
    _perfScale: 1.0,
    _perfNoRepair: false,
    _perfLastTs: 0,
    _perfAcc: 0,
    _perfCount: 0,
    _perfBadWindows: 0,
    _perfGoodWindows: 0,
    _dirty: true,
    _lastDrawnTime: -1,
    _targetsFailed: false,
    _failedW: 0,
    _failedH: 0,
    _drmBlocked: false,
    _lastPasses: 0,
    params: Object.assign({}, PARAM_DEFAULTS)
  };

  // ============ 着色器 ============
  const VERTEX_SHADER = `
    attribute vec2 a_position;
    attribute vec2 a_texCoord;
    varying vec2 v_texCoord;
    uniform float u_videoAspect;
    uniform vec2 u_resolution;
    void main() {
      gl_Position = vec4(a_position, 0.0, 1.0);
      float canvasAspect = u_resolution.x / u_resolution.y;
      vec2 adjustedUV = a_texCoord;
      if (u_videoAspect > canvasAspect) {
        float s = canvasAspect / u_videoAspect;
        adjustedUV.y = 0.5 + (a_texCoord.y - 0.5) / s;
      } else {
        float s = u_videoAspect / canvasAspect;
        adjustedUV.x = 0.5 + (a_texCoord.x - 0.5) / s;
      }
      v_texCoord = adjustedUV;
    }
  `;

  const FRAGMENT_SHADER = `
    precision highp float;
    varying vec2 v_texCoord;
    uniform sampler2D u_texture;
    uniform vec2 u_resolution;
    uniform vec2 u_texelSize;
    uniform vec2 u_srcSize;
    uniform float u_sharpness;
    uniform float u_contrast;
    uniform float u_saturation;
    uniform float u_brightness;
    uniform float u_hdrStrength;
    uniform float u_denoise;
    uniform float u_vibrance;
    uniform float u_toneCurve;
    uniform float u_repair;
    uniform float u_detail;
    uniform float u_dither;
    uniform sampler2D u_dlTex;
    uniform float u_dlOn;
    uniform float u_dlStrength;
    uniform float u_dlFlip;
    uniform vec2 u_dlSize;
    uniform float u_dlMeanOn;
    uniform float u_dvMode;
    uniform float u_dvExposure;
    uniform float u_dvStrength;
    uniform float u_dvPeakNits;
    uniform float u_dvRolloff;
    uniform float u_dvGamut;
    uniform float u_dvContrast;
    uniform float u_blackPoint;
    uniform float u_whitePoint;
    uniform float u_levels;
    uniform float u_flipY;

    float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

    float pqEncode(float nits) {
      float y = max(nits, 0.0) / 10000.0;
      float ym = pow(y, 0.1593017578125);
      return pow((0.8359375 + 18.8515625 * ym) / (1.0 + 18.6875 * ym), 78.84375);
    }
    float pqDecode(float sig) {
      float y = pow(clamp(sig, 0.0, 1.0), 1.0 / 78.84375);
      float num = max(y - 0.8359375, 0.0);
      float den = 18.8515625 - 18.6875 * y;
      return 10000.0 * pow(num / max(den, 0.00001), 1.0 / 0.1593017578125);
    }

    float softKnee(float c, float knee) {
      if (c <= knee) return c;
      float d = c - knee;
      return knee + (1.0 - knee) * (d / (d + (1.0 - knee)));
    }

    float toneCurveY(float y, float amount) {
      float v = clamp(y, 0.0, 1.0);
      float lifted = pow(v, 0.85);
      float shoulder = 1.0 - (1.0 - v) * 0.72;
      float t = smoothstep(0.55, 0.95, v);
      return mix(v, mix(lifted, shoulder, t), clamp(amount, 0.0, 1.0));
    }

    float lanczos2(float x) {
      x = abs(x);
      if (x < 0.0001) return 1.0;
      if (x >= 2.0) return 0.0;
      float px = 3.14159265359 * x;
      return (sin(px) / px) * (sin(px * 0.5) / (px * 0.5));
    }

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 uv = v_texCoord;
      if (u_flipY > 0.5) uv.y = 1.0 - uv.y;

      if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
        gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
        return;
      }

      vec3 center = texture2D(u_texture, uv).rgb;
      float lc = luma(center);
      float edgeK = 1.5 + 9.0 * max(u_denoise, u_repair);

      vec2 srcPos = uv * u_srcSize - 0.5;
      vec2 basePos = floor(srcPos);
      vec2 f = srcPos - basePos;

      vec3 sum = vec3(0.0);
      float wsum = 0.0;
      vec3 mn = center;
      vec3 mx = center;
      vec3 crossSum = vec3(0.0);

      for (int y = -1; y <= 2; y++) {
        for (int x = -1; x <= 2; x++) {
          vec2 sampleUV = (basePos + vec2(float(x), float(y)) + 0.5) * u_texelSize;
          vec3 s = texture2D(u_texture, sampleUV).rgb;
          float w = lanczos2(f.x - float(x)) * lanczos2(f.y - float(y));
          float wb = exp(-abs(luma(s) - lc) * edgeK);
          sum += s * w * wb;
          wsum += w * wb;
          mn = min(mn, s);
          mx = max(mx, s);
          if ((x == 0 && (y == -1 || y == 1)) || (y == 0 && (x == -1 || x == 1))) {
            crossSum += s;
          }
        }
      }

      vec3 up = wsum > 0.01 ? (sum / wsum) : center;
      vec3 hp = up - crossSum * 0.25;

      float midMask = smoothstep(0.04, 0.30, lc) * (1.0 - smoothstep(0.70, 0.98, lc));
      up += clamp(hp, -0.2, 0.2) * (u_detail * 1.8) * midMask;

      float contrastRange = clamp(luma(mx) - luma(mn), 0.0, 1.0);
      float casAmount = u_sharpness * (1.0 - clamp(contrastRange * 2.5, 0.0, 0.85));
      up += clamp(hp, -0.12, 0.12) * casAmount * 2.2;

      vec3 color = clamp(up, 0.0, 1.0);

      if (u_levels > 0.001) {
        vec3 lv = clamp((color - u_blackPoint) / max(u_whitePoint - u_blackPoint, 0.05), 0.0, 1.0);
        color = mix(color, lv, u_levels);
      }

      vec3 sCurve = clamp(color, 0.0, 1.0);
      sCurve = sCurve * sCurve * (3.0 - 2.0 * sCurve);
      color = mix(clamp(color, 0.0, 1.0), sCurve, clamp(u_contrast * 1.8, 0.0, 1.0));

      float l = luma(color);
      color = mix(vec3(l), color, 1.0 + u_saturation);

      {
        float lv = luma(color);
        float mx3 = max(color.r, max(color.g, color.b));
        float mn3 = min(color.r, min(color.g, color.b));
        float sat = (mx3 - mn3) / max(mx3, 0.001);
        color = mix(vec3(lv), color, 1.0 + u_vibrance * (1.0 - sat) * 0.5);
      }

      if (u_toneCurve > 0.01) {
        float y = luma(color);
        float ny = toneCurveY(y, u_toneCurve);
        color *= ny / max(y, 0.0001);
        color = clamp(color, 0.0, 1.0);
      }

      if (u_hdrStrength > 0.01) {
        float a = 2.51;
        float b = 0.03;
        float c = 2.43;
        float d = 0.59;
        float e = 0.14;
        vec3 aces = clamp((color * (a * color + b)) / (color * (c * color + d) + e), 0.0, 1.0);
        aces = clamp(aces * 1.3, 0.0, 1.0);
        color = mix(color, aces, u_hdrStrength);
      }

      if (u_dvMode > 0.5) {
        float S = clamp(u_dvStrength, 0.0, 1.0);
        float peakN = clamp(u_dvPeakNits / 100.0, 1.2, 10.0);
        vec3 lin = pow(clamp(color, 0.0, 1.0), vec3(2.4));

        float gain = pow(peakN, 0.12 * S) * u_dvExposure;
        vec3 nits = lin * 100.0 * gain;

        float knee = 80.0 + 14.0 * clamp(u_dvRolloff, 0.0, 1.0);
        float slope = 1.0 - 0.55 * clamp((peakN - 1.2) / 8.8, 0.0, 1.0) * S;
        float cap = max(100.0 - knee, 4.0);
        vec3 over = max(nits - vec3(knee), 0.0);
        vec3 mapped = min(nits, vec3(knee)) + over * slope / (1.0 + over * slope / cap);

        float l0 = luma(mapped);
        vec3 wide = mix(vec3(l0), mapped, 1.0 + u_dvGamut * 1.4);
        float mx = max(max(wide.r, wide.g), wide.b);
        wide *= min(1.0, 100.0 / max(mx, 0.0001));

        vec3 enc = pow(clamp(wide / 100.0, 0.0, 1.0), vec3(1.0 / 2.4));

        float y0 = max(luma(enc), 0.0001);
        float pivot = pqEncode(100.0);
        float sig = pqEncode(100.0 * pow(y0, 2.4));
        sig = clamp(pivot + (sig - pivot) * (1.0 + 0.30 * clamp(u_dvContrast, 0.0, 1.0)), 0.0, 1.0);
        float y1 = pow(max(pqDecode(sig), 0.0) / 100.0, 1.0 / 2.4);
        enc *= clamp(y1 / y0, 0.65, 1.9);

        color = mix(color, clamp(enc, 0.0, 1.0), S);
      }

      color += u_brightness * 0.7;

      color = vec3(
        softKnee(color.r, 0.92),
        softKnee(color.g, 0.92),
        softKnee(color.b, 0.92)
      );

      if (u_dither > 0.5) {
        float n1 = hash12(gl_FragCoord.xy) - 0.5;
        float n2 = hash12(gl_FragCoord.xy + 17.0) - 0.5;
        color += (n1 + n2) * (1.6 / 255.0);
      }

      if (u_dlOn > 0.5) {
        vec2 dlUV = v_texCoord;
        if (u_dlFlip > 0.5) dlUV.y = 1.0 - dlUV.y;
        vec3 d = texture2D(u_dlTex, dlUV).rgb * 2.0 - 1.0;
        vec2 edgeDist = min(dlUV, 1.0 - dlUV) * u_dlSize;
        float dlFade = smoothstep(0.0, 8.0, min(edgeDist.x, edgeDist.y));
        if (u_dlMeanOn > 0.5) {
          vec3 dc = texture2D(u_dlTex, vec2(0.5), 16.0).rgb * 2.0 - 1.0;
          d -= dc;
        }
        color = clamp(color + d * u_dlStrength * 0.5 * dlFade, 0.0, 1.0);
      }

      gl_FragColor = clamp(vec4(color, 1.0), 0.0, 1.0);
    }
  `;

  const REPAIR_SHADER = `
    precision highp float;
    varying vec2 v_texCoord;
    uniform sampler2D u_texture;
    uniform sampler2D u_prev;
    uniform vec2 u_srcSize;
    uniform vec2 u_srcTexel;
    uniform float u_repair;
    uniform float u_denoise;
    uniform float u_deblock;
    uniform float u_temporal;
    uniform float u_hasPrev;

    float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

    float blockDist(float coord) {
      float m = fract(coord / 8.0 + 0.5) - 0.5;
      return abs(m) * 8.0;
    }

    vec3 blockFix(vec3 c, vec2 uv, vec2 srcPos) {
      vec3 outc = c;
      float dx = blockDist(srcPos.x);
      if (dx < 1.0) {
        vec3 l = texture2D(u_texture, uv - vec2(1.5, 0.0) * u_srcTexel).rgb;
        vec3 r = texture2D(u_texture, uv + vec2(1.5, 0.0) * u_srcTexel).rgb;
        float stepSize = abs(luma(l) - luma(r));
        float w = (1.0 - dx) * u_deblock * (1.0 - smoothstep(0.06, 0.20, stepSize));
        outc = mix(outc, (l + r) * 0.5, clamp(w, 0.0, 0.85));
      }
      float dy = blockDist(srcPos.y);
      if (dy < 1.0) {
        vec3 t = texture2D(u_texture, uv - vec2(0.0, 1.5) * u_srcTexel).rgb;
        vec3 b = texture2D(u_texture, uv + vec2(0.0, 1.5) * u_srcTexel).rgb;
        float stepSize2 = abs(luma(t) - luma(b));
        float w2 = (1.0 - dy) * u_deblock * (1.0 - smoothstep(0.06, 0.20, stepSize2));
        outc = mix(outc, (t + b) * 0.5, clamp(w2, 0.0, 0.85));
      }
      return outc;
    }

    vec3 bilateral(vec2 uv, vec3 center, float k) {
      vec3 sum = center;
      float wsum = 1.0;
      float lc = luma(center);
      for (int y = -1; y <= 1; y++) {
        for (int x = -1; x <= 1; x++) {
          if (x == 0 && y == 0) continue;
          vec3 s = texture2D(u_texture, uv + vec2(float(x), float(y)) * u_srcTexel).rgb;
          float w = exp(-abs(luma(s) - lc) * k);
          sum += s * w;
          wsum += w;
        }
      }
      return sum / wsum;
    }

    vec2 motionEstimate(vec2 uv, float curL, out float sadOut) {
      vec2 bestOff = vec2(0.0);
      float best = 1e9;
      for (int oy = -1; oy <= 1; oy++) {
        for (int ox = -1; ox <= 1; ox++) {
          vec2 off = vec2(float(ox), float(oy));
          float d = abs(curL - luma(texture2D(u_prev, uv + off * u_srcTexel).rgb));
          if (d < best) { best = d; bestOff = off; }
        }
      }
      float sadSum = abs(curL - luma(texture2D(u_prev, uv + bestOff * u_srcTexel).rgb));
      sadSum += abs(luma(texture2D(u_texture, uv + vec2(u_srcTexel.x, 0.0)).rgb)
                  - luma(texture2D(u_prev, uv + bestOff * u_srcTexel + vec2(u_srcTexel.x, 0.0)).rgb));
      sadSum += abs(luma(texture2D(u_texture, uv - vec2(u_srcTexel.x, 0.0)).rgb)
                  - luma(texture2D(u_prev, uv + bestOff * u_srcTexel - vec2(u_srcTexel.x, 0.0)).rgb));
      sadSum += abs(luma(texture2D(u_texture, uv + vec2(0.0, u_srcTexel.y)).rgb)
                  - luma(texture2D(u_prev, uv + bestOff * u_srcTexel + vec2(0.0, u_srcTexel.y)).rgb));
      sadSum += abs(luma(texture2D(u_texture, uv - vec2(0.0, u_srcTexel.y)).rgb)
                  - luma(texture2D(u_prev, uv + bestOff * u_srcTexel - vec2(0.0, u_srcTexel.y)).rgb));
      sadOut = sadSum / 5.0;
      return bestOff;
    }

    void main() {
      vec2 uv = v_texCoord;
      vec2 srcPos = uv * u_srcSize;
      vec3 c = texture2D(u_texture, uv).rgb;
      vec3 fixedC = u_deblock > 0.001 ? blockFix(c, uv, srcPos) : c;
      float k = 4.0 + 12.0 * max(u_repair, u_denoise);
      vec3 spatial = bilateral(uv, fixedC, k);
      vec3 outc = mix(fixedC, spatial, clamp(u_repair + u_denoise * 0.5, 0.0, 1.0));

      if (u_hasPrev > 0.5 && u_temporal > 0.001) {
        float sad = 0.0;
        vec2 off = motionEstimate(uv, luma(outc), sad);
        vec3 prev = texture2D(u_prev, uv + off * u_srcTexel).rgb;
        float motion = smoothstep(0.004, 0.045, sad);
        float w = u_temporal * (1.0 - motion) * 0.9;
        float lim = mix(0.040, 0.005, motion) * (0.35 + 0.65 * u_temporal);
        vec3 delta = clamp(prev - outc, vec3(-lim), vec3(lim));
        outc = clamp(outc + delta * clamp(w, 0.0, 0.85), 0.0, 1.0);
      }

      gl_FragColor = vec4(clamp(outc, 0.0, 1.0), 1.0);
    }
  `;

  // ============ 纯数学辅助函数（可供单测直接调用） ============
  function histPercentile(hist, total, q) {
    const target = total * q;
    let acc = 0;
    for (let i = 0; i < hist.length; i++) {
      acc += hist[i];
      if (acc >= target) return (i + 0.5) / hist.length;
    }
    return 1.0;
  }

  function peakNitsFromEncoded(enc, exposure) {
    const e = Math.max(0, Math.min(1, Number(enc) || 0));
    const ex = (typeof exposure === 'number' && isFinite(exposure) && exposure > 0) ? exposure : 1;
    return Math.pow(e, 2.4) * 100 * ex * DV_SOURCE_HEADROOM;
  }

  function histDistance(a, b, total) {
    if (!a || !b || a.length !== b.length || !total) return 1;
    let diff = 0;
    for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
    return Math.min(1, diff / (2 * total));
  }

  function contentSampleRect(canvasW, canvasH, videoAspect, maxSide) {
    const cw = Math.max(1, canvasW | 0);
    const ch = Math.max(1, canvasH | 0);
    const va = (videoAspect > 0 && isFinite(videoAspect)) ? videoAspect : cw / ch;
    const ca = cw / ch;
    let contentW = cw;
    let contentH = ch;
    if (va > ca) contentH = cw / va;
    else contentW = ch * va;
    const limit = Math.max(16, maxSide || 128);
    const side = Math.max(8, Math.min(limit, Math.floor(Math.min(contentW, contentH))));
    return {
      x: Math.floor((cw - side) / 2),
      y: Math.floor((ch - side) / 2),
      w: side,
      h: side
    };
  }

  function nextAutoBrightness(base, offset, avgLum) {
    const diff = AUTO_BRIGHTNESS_TARGET - avgLum;
    let next = offset;
    if (Math.abs(diff) > AUTO_BRIGHTNESS_DEADBAND) {
      next = offset + diff * AUTO_BRIGHTNESS_SPEED;
      next = Math.max(AUTO_BRIGHTNESS_DOWN, Math.min(AUTO_BRIGHTNESS_UP, next));
    }
    const brightness = Math.max(-0.3, Math.min(0.3, base + next));
    return { offset: next, brightness };
  }

  function computeCanvasSize(videoRectW, videoRectH, renderScale, perfScale, dpr) {
    const safeDpr = (typeof dpr === 'number' && isFinite(dpr) && dpr > 0)
      ? Math.min(3, Math.max(1, dpr)) : 1;
    const scale = Math.max(0.5, Number(renderScale) || 1) * (Number(perfScale) || 1);
    let targetW = Math.round(Math.max(0, Number(videoRectW) || 0) * safeDpr * scale);
    let targetH = Math.round(Math.max(0, Number(videoRectH) || 0) * safeDpr * scale);
    const MAX_W = 7680, MAX_H = 4320;
    if (targetW > MAX_W) { targetH = targetH * MAX_W / targetW; targetW = MAX_W; }
    if (targetH > MAX_H) { targetW = targetW * MAX_H / targetH; targetH = MAX_H; }
    return { width: Math.max(1, Math.round(targetW)), height: Math.max(1, Math.round(targetH)) };
  }

  function dlTargetSizeFor(srcW, srcH, canvasW, dlCap, modelScale) {
    const cap = Math.max(640, Math.min(4096, Number(dlCap) || PARAM_DEFAULTS.dlCap));
    const scale = (Number(modelScale) > 0 && isFinite(modelScale)) ? Number(modelScale) : 2;
    const displayW = Math.max(64, Math.round(Number(canvasW) || srcW));
    const srW = Math.max(64, Math.min(Math.round(srcW * scale), displayW, cap));
    const srH = Math.max(36, Math.round(srW * srcH / Math.max(1, srcW)));
    return { srW, srH };
  }

  function decideDlFrame(opts) {
    const o = opts || {};
    const mode = Math.round(Number(o.mode) || 0);
    if (!o.enabled || mode < 1) return { compute: false, useResidual: false };
    if (mode === 1 || !o.hasResidual || o.sceneCut || ((o.tick & 1) === 0)) {
      return { compute: true, useResidual: true };
    }
    return { compute: false, useResidual: true };
  }

  // ============ 工具 ============
  function isWatchPage() {
    try {
      return typeof location !== 'undefined' && /^\/watch/.test(location.pathname || '');
    } catch (e) {
      return false;
    }
  }

  function hasActiveEffect(params) {
    const p = params || STATE.params;
    return !!(
      p.sharpness > 0.001 || p.contrast > 0.001 || p.saturation > 0.001 ||
      p.vibrance > 0.001 || Math.abs(p.brightness || 0) > 0.001 ||
      p.hdrStrength > 0.001 || p.toneCurve > 0.001 || p.denoise > 0.001 ||
      p.repair > 0.001 || p.detail > 0.001 || p.deblock > 0.001 ||
      p.temporal > 0.001 || p.dvMode > 0.5 || p.dlMode > 0.5 || p.dynLevels > 0.5
    );
  }

  function shouldRun() {
    return !!(STATE.enabled && STATE.preset !== 'off' && isWatchPage() && !STATE._drmBlocked && hasActiveEffect(STATE.params));
  }

  function findVideo() {
    if (typeof document === 'undefined') return null;
    return document.querySelector('#movie_player video.html5-main-video, video.html5-main-video, #movie_player video');
  }

  function findWrap(video) {
    if (!video) return null;
    return (video.closest && video.closest('.html5-video-container')) || video.parentElement;
  }

  function _t(key, params, fallback) {
    const i18n = (typeof globalThis !== 'undefined' && globalThis.XI18N)
      ? globalThis.XI18N
      : ((typeof root !== 'undefined' && root && root.XI18N) ? root.XI18N : null);
    if (i18n && typeof i18n.t === 'function') return i18n.t(key, params);
    return fallback != null ? fallback : key;
  }

  function toast(msg) {
    if (typeof STATE.onToast === 'function') {
      try { STATE.onToast(msg); } catch (e) { /* ignore */ }
    }
  }

  // ============ WebGL 生命周期 ============
  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error(LOG, '着色器编译失败:', gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  }

  function createProgram(gl, vsSource, fsSource, label) {
    const vs = compileShader(gl, gl.VERTEX_SHADER, vsSource);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, fsSource);
    if (!vs || !fs) return null;
    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.error(LOG, label + ' 链接失败:', gl.getProgramInfoLog(program));
      return null;
    }
    return program;
  }

  function createTarget(gl, w, h, float, mip) {
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const canFloat = !!float && (gl.RGBA16F !== undefined) && (gl.HALF_FLOAT !== undefined);
    if (canFloat) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!ok) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      if (canFloat) return createTarget(gl, w, h, false, mip);
      return null;
    }
    return { tex, fbo, w, h, float: canFloat, mip: !!mip };
  }

  function destroyTarget(t) {
    if (!t || !STATE.gl) return;
    try { STATE.gl.deleteFramebuffer(t.fbo); STATE.gl.deleteTexture(t.tex); } catch (e) { /* ignore */ }
  }

  function targetSizeFor(videoW, videoH, canvasW) {
    const cap = Math.min(videoW, 4096, Math.max(320, Math.round(canvasW * 2)));
    const scale = cap / Math.max(1, videoW);
    return { tw: Math.max(1, cap), th: Math.max(1, Math.round(videoH * scale)) };
  }

  function ensureTargets(gl, videoW, videoH, canvasW) {
    const { tw, th } = targetSizeFor(videoW, videoH, canvasW);
    if (STATE.targetA && STATE.targetA.w === tw && STATE.targetA.h === th) return true;
    if (STATE._targetsFailed && STATE._failedW === tw && STATE._failedH === th) return false;
    destroyTarget(STATE.targetA);
    destroyTarget(STATE.targetB);
    STATE.targetA = createTarget(gl, tw, th, false, false);
    STATE.targetB = createTarget(gl, tw, th, false, false);
    STATE.lastWritten = null;
    STATE._repairFrames = 0;
    if (!STATE.targetA || !STATE.targetB) {
      destroyTarget(STATE.targetA);
      destroyTarget(STATE.targetB);
      STATE.targetA = null;
      STATE.targetB = null;
      STATE._targetsFailed = true;
      STATE._failedW = tw;
      STATE._failedH = th;
      return false;
    }
    STATE._targetsFailed = false;
    return true;
  }

  function initGL(canvas) {
    const ctxAttrs = {
      antialias: false,
      alpha: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true
    };
    const gl = canvas.getContext('webgl2', ctxAttrs)
      || canvas.getContext('webgl', ctxAttrs)
      || canvas.getContext('experimental-webgl', { preserveDrawingBuffer: true });
    if (!gl) {
      console.error(LOG, 'WebGL 不支持');
      return null;
    }

    const program = createProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER, '主 pass');
    if (!program) return null;
    const programRepair = createProgram(gl, VERTEX_SHADER, REPAIR_SHADER, '修复 pass');

    let dlPass = null;
    try {
      if (root && root.BiliDLPass && typeof root.BiliDLPass.createSRPass === 'function') {
        dlPass = root.BiliDLPass.createSRPass(gl);
      }
    } catch (e) {
      dlPass = null;
      console.warn(LOG, 'DL pass 初始化失败:', e && e.message);
    }

    const positions = new Float32Array([
      -1, -1,  0, 1,
       1, -1,  1, 1,
      -1,  1,  0, 0,
       1,  1,  1, 0
    ]);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.clearColor(0.0, 0.0, 0.0, 1.0);

    return { gl, program, programRepair, texture, buffer, dlPass };
  }

  function loadDLWeights() {
    if (STATE._dlLoadPromise) return STATE._dlLoadPromise;
    const net = root && root.BiliDLNet;
    const pass = STATE.dlPass;
    if (!net || !pass || !pass.available) return Promise.resolve(false);
    const fetchImpl = typeof fetch === 'function' ? fetch.bind(root) : null;
    if (!fetchImpl) return Promise.resolve(false);
    STATE._dlLoadPromise = net.loadModel(fetchImpl)
      .then((model) => {
        if (!model || !pass.uploadModel(model)) throw new Error('权重上传失败');
        STATE.dlModel = model;
        STATE._dirty = true;
        console.log(LOG, 'DL 权重就绪：' + model.channels + ' 通道 × ' + model.layers.length + ' 层');
        return true;
      })
      .catch((e) => {
        console.warn(LOG, 'DL 权重加载失败，退回解析式管线:', e && e.message);
        try { pass.available = false; } catch (_e) { /* ignore */ }
        return false;
      });
    return STATE._dlLoadPromise;
  }

  function dlWanted() {
    const pass = STATE.dlPass;
    if (!pass || !pass.available || !STATE.dlModel || STATE._dlSuspended) return false;
    const mode = Math.round(Number(STATE.params.dlMode) || 0);
    if (mode < 1) return false;
    if (mode === 2 && (STATE._dlTick & 1) === 1) return false;
    return true;
  }

  function bindQuad(gl, program) {
    gl.bindBuffer(gl.ARRAY_BUFFER, STATE.quadBuffer);
    const posLoc = gl.getAttribLocation(program, 'a_position');
    const texLoc = gl.getAttribLocation(program, 'a_texCoord');
    if (posLoc >= 0) {
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
    }
    if (texLoc >= 0) {
      gl.enableVertexAttribArray(texLoc);
      gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 16, 8);
    }
  }

  function adjustPerf(fps) {
    if (fps < 38) {
      STATE._perfGoodWindows = 0;
      STATE._perfBadWindows++;
      if (STATE._perfBadWindows >= 3 && STATE._perfStep < PERF_LADDER.length - 1) {
        STATE._perfStep++;
        STATE._perfBadWindows = 0;
        applyPerfStep();
      }
    } else if (fps > 55) {
      STATE._perfBadWindows = 0;
      STATE._perfGoodWindows++;
      if (STATE._perfGoodWindows >= 8 && STATE._perfStep > 0) {
        STATE._perfStep--;
        STATE._perfGoodWindows = 0;
        if (STATE._dlSuspended && STATE._perfStep < PERF_LADDER.length - 1) {
          STATE._dlSuspended = false;
          STATE._dirty = true;
        }
        applyPerfStep();
      }
    } else {
      STATE._perfBadWindows = 0;
      STATE._perfGoodWindows = 0;
    }
  }

  function applyPerfStep() {
    const step = PERF_LADDER[STATE._perfStep];
    STATE._perfScale = step.scale;
    STATE._perfNoRepair = !step.repair;
    STATE._dirty = true;
    if (STATE._perfStep >= PERF_LADDER.length - 1 && STATE.params.dlMode > 0 && !STATE._dlSuspended) {
      STATE._dlSuspended = true;
      STATE._dirty = true;
    }
    resizeCanvas();
  }

  function sampleFrameRate() {
    if (typeof document !== 'undefined' && document.hidden || STATE.params.autoPerf < 0.5) {
      STATE._perfLastTs = 0;
      STATE._perfAcc = 0;
      STATE._perfCount = 0;
      return;
    }
    const ts = performance.now();
    if (STATE._perfLastTs > 0) {
      const dt = ts - STATE._perfLastTs;
      if (dt > 0 && dt < 500) {
        STATE._perfAcc += dt;
        STATE._perfCount++;
      }
    }
    STATE._perfLastTs = ts;
    if (STATE._perfCount >= 60) {
      const avgFps = 1000 / (STATE._perfAcc / STATE._perfCount);
      STATE._perfAcc = 0;
      STATE._perfCount = 0;
      adjustPerf(avgFps);
    }
  }

  function detachVideoFrameTracker() {
    const v = STATE._rvfcVideo;
    const h = STATE._rvfcHandle;
    STATE._rvfcVideo = null;
    STATE._rvfcHandle = null;
    STATE._rvfcActive = false;
    STATE._rvfcSeq = 0;
    STATE._renderedSeq = -1;
    if (v && h != null && typeof v.cancelVideoFrameCallback === 'function') {
      try { v.cancelVideoFrameCallback(h); } catch (e) { /* ignore */ }
    }
  }

  function attachVideoFrameTracker(video) {
    if (!video || typeof video.requestVideoFrameCallback !== 'function') return;
    if (STATE._rvfcVideo === video && STATE._rvfcHandle != null) return;
    detachVideoFrameTracker();
    STATE._rvfcVideo = video;
    const onFrame = () => {
      if (STATE._rvfcVideo !== video) return;
      STATE._rvfcActive = true;
      STATE._rvfcSeq++;
      try { STATE._rvfcHandle = video.requestVideoFrameCallback(onFrame); }
      catch (e) { STATE._rvfcHandle = null; }
    };
    try { STATE._rvfcHandle = video.requestVideoFrameCallback(onFrame); }
    catch (e) { STATE._rvfcHandle = null; }
  }

  function releaseGL() {
    const gl = STATE.gl;
    STATE.gl = null;
    STATE.program = null;
    STATE.programRepair = null;
    STATE.texture = null;
    STATE.quadBuffer = null;
    STATE.targetA = null;
    STATE.targetB = null;
    STATE.lastWritten = null;
    STATE.dlPass = null;
    STATE.dlModel = null;
    STATE.dlTarget = null;
    STATE._dlTargetW = 0;
    STATE._dlTargetH = 0;
    STATE._dlFrames = 0;
    STATE._dlHasResidual = false;
    STATE._dlLoadPromise = null;
    STATE._targetsFailed = false;
    if (!gl) return;
    try {
      const ext = gl.getExtension('WEBGL_lose_context');
      if (ext) ext.loseContext();
    } catch (e) { /* ignore */ }
  }

  function dispose() {
    if (STATE._injectTimer) { clearTimeout(STATE._injectTimer); STATE._injectTimer = null; }
    if (STATE.animationId) { cancelAnimationFrame(STATE.animationId); STATE.animationId = null; }
    if (STATE._resizeTimer) { clearInterval(STATE._resizeTimer); STATE._resizeTimer = null; }
    if (STATE._resizeObserver) { STATE._resizeObserver.disconnect(); STATE._resizeObserver = null; }
    if (STATE._fullscreenHandler) {
      document.removeEventListener('fullscreenchange', STATE._fullscreenHandler);
      STATE._fullscreenHandler = null;
    }
    if (STATE.video && STATE._seekHandler) {
      ['seeking', 'seeked', 'ratechange', 'emptied', 'loadeddata'].forEach(ev => {
        try { STATE.video.removeEventListener(ev, STATE._seekHandler); } catch (e) { /* ignore */ }
      });
      try { STATE.video.removeEventListener('loadedmetadata', resizeCanvas); } catch (e) { /* ignore */ }
      STATE._seekHandler = null;
    }
    detachVideoFrameTracker();
    releaseGL();
    if (STATE.canvas && STATE.canvas.parentElement) {
      try { STATE.canvas.parentElement.removeChild(STATE.canvas); } catch (e) { /* ignore */ }
    }
    STATE.canvas = null;
    STATE.video = null;
    STATE._lastDrawnTime = -1;
    STATE._lastVideoW = 0;
    STATE._lastVideoH = 0;
    STATE._lastPasses = 0;
    STATE._dirty = true;
    STATE._perfBadWindows = 0;
    STATE._perfGoodWindows = 0;
    STATE._blackPoint = 0.0;
    STATE._whitePoint = 1.0;
    STATE._autoOffset = 0;
    STATE._repairFrames = 0;
    STATE._dlHasResidual = false;
    STATE._dvHistPrev = null;
  }

  function resizeCanvas() {
    if (!STATE.canvas || !STATE.video) return;
    const video = STATE.video;
    const wrap = STATE.canvas.parentElement;
    if (!wrap || video.videoWidth <= 0 || video.videoHeight <= 0) return;

    const videoRect = video.getBoundingClientRect();
    const wrapRect = wrap.getBoundingClientRect();
    if (videoRect.width <= 0 || videoRect.height <= 0) return;

    const relX = videoRect.left - wrapRect.left;
    const relY = videoRect.top - wrapRect.top;

    const dpr = (typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0)
      ? Math.min(3, Math.max(1, window.devicePixelRatio)) : 1;
    const sized = computeCanvasSize(videoRect.width, videoRect.height, STATE.params.renderScale, STATE._perfScale || 1, dpr);
    const targetW = sized.width;
    const targetH = sized.height;

    if (STATE.canvas.width !== targetW || STATE.canvas.height !== targetH) {
      STATE.canvas.width = targetW;
      STATE.canvas.height = targetH;
      if (STATE.gl) STATE.gl.viewport(0, 0, targetW, targetH);
      STATE._dirty = true;
    }

    STATE.canvas.style.setProperty('left', relX + 'px', 'important');
    STATE.canvas.style.setProperty('top', relY + 'px', 'important');
    STATE.canvas.style.setProperty('width', videoRect.width + 'px', 'important');
    STATE.canvas.style.setProperty('height', videoRect.height + 'px', 'important');
  }

  function render() {
    if (!shouldRun() || !STATE.video || !STATE.gl || !STATE.program || !STATE.canvas) {
      STATE.animationId = null;
      return;
    }
    if (typeof STATE.gl.isContextLost === 'function' && STATE.gl.isContextLost()) {
      STATE.animationId = requestAnimationFrame(render);
      return;
    }

    const v = STATE.video;
    const paused = v.paused || v.ended;
    const sameFrame = Math.abs(v.currentTime - STATE._lastDrawnTime) < 0.002;
    if (paused && sameFrame && !STATE._dirty && v.readyState >= 2) {
      STATE.animationId = requestAnimationFrame(render);
      return;
    }
    if (STATE._rvfcActive && STATE._rvfcSeq === STATE._renderedSeq && !STATE._dirty) {
      STATE.animationId = requestAnimationFrame(render);
      return;
    }

    sampleFrameRate();

    const gl = STATE.gl;
    if (v.readyState >= 2 && v.videoWidth > 0 && STATE.canvas.width > 0) {
      if (STATE._lastVideoW !== v.videoWidth || STATE._lastVideoH !== v.videoHeight) {
        STATE._lastVideoW = v.videoWidth;
        STATE._lastVideoH = v.videoHeight;
        STATE._repairFrames = 0;
        STATE._dlHasResidual = false;
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, STATE.texture);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      let texOk = true;
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, v);
      } catch (e) {
        texOk = false;
        if (e && (e.name === 'SecurityError' || /tainted|security|drm/i.test(String(e.message || '')))) {
          STATE._drmBlocked = true;
          console.warn(LOG, '当前视频受 DRM/CORS 保护，已自动停用画质增强:', e.message);
          dispose();
          toast(_t('enh.drmBlocked', null, '当前视频受 DRM 保护，画质增强已自动停用'));
          return;
        }
      }

      if (texOk) {
        const p = STATE.params;
        const videoW = v.videoWidth;
        const videoH = v.videoHeight;
        STATE._dlTick++;

        if (STATE.programRepair) ensureTargets(gl, videoW, videoH, STATE.canvas.width);
        const wantsRepair = p.repair > 0.001 || p.denoise > 0.001 ||
                            p.deblock > 0.001 || p.temporal > 0.001;
        if (!wantsRepair) STATE._repairFrames = 0;
        const twoPass = !!(STATE.programRepair && STATE.targetA && STATE.targetB &&
                           wantsRepair && !STATE._perfNoRepair);
        STATE._lastPasses = twoPass ? 2 : 1;

        let srcTex = STATE.texture;
        let srcW = videoW;
        let srcH = videoH;

        if (twoPass) {
          const havePrev = STATE._repairFrames > 0 && !!STATE.lastWritten;
          const write = STATE.lastWritten === 'A' ? STATE.targetB : STATE.targetA;
          const read = STATE.lastWritten === 'A' ? STATE.targetA : STATE.targetB;
          const rp = STATE.programRepair;

          gl.bindFramebuffer(gl.FRAMEBUFFER, write.fbo);
          gl.viewport(0, 0, write.w, write.h);
          gl.useProgram(rp);
          bindQuad(gl, rp);

          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, STATE.texture);
          gl.uniform1i(gl.getUniformLocation(rp, 'u_texture'), 0);
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, read.tex);
          gl.uniform1i(gl.getUniformLocation(rp, 'u_prev'), 1);

          gl.uniform2f(gl.getUniformLocation(rp, 'u_srcSize'), videoW, videoH);
          gl.uniform2f(gl.getUniformLocation(rp, 'u_srcTexel'), 1 / videoW, 1 / videoH);
          gl.uniform2f(gl.getUniformLocation(rp, 'u_resolution'), write.w, write.h);
          gl.uniform1f(gl.getUniformLocation(rp, 'u_videoAspect'), videoW / videoH);
          gl.uniform1f(gl.getUniformLocation(rp, 'u_repair'), p.repair);
          gl.uniform1f(gl.getUniformLocation(rp, 'u_denoise'), p.denoise);
          gl.uniform1f(gl.getUniformLocation(rp, 'u_deblock'), p.deblock);
          gl.uniform1f(gl.getUniformLocation(rp, 'u_temporal'), p.temporal);
          gl.uniform1f(gl.getUniformLocation(rp, 'u_hasPrev'), havePrev ? 1 : 0);
          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
          gl.activeTexture(gl.TEXTURE0);
          STATE.lastWritten = STATE.lastWritten === 'A' ? 'B' : 'A';
          STATE._repairFrames++;

          srcTex = write.tex;
          srcW = write.w;
          srcH = write.h;
        }

        let dlUsed = false;
        const dlReadyNow = !!(STATE.dlPass && STATE.dlPass.available && STATE.dlModel && !STATE._dlSuspended);
        const dlMode = Math.round(Number(p.dlMode) || 0);
        const dlDecision = decideDlFrame({
          enabled: dlReadyNow,
          mode: dlMode,
          tick: STATE._dlTick,
          hasResidual: !!(STATE.dlTarget && STATE._dlHasResidual),
          sceneCut: !!STATE._dvSceneCut
        });
        if (dlDecision.compute) {
          const { srW, srH } = dlTargetSizeFor(srcW, srcH, STATE.canvas.width, p.dlCap, STATE.dlModel && STATE.dlModel.scale);
          if (!STATE.dlTarget || STATE._dlTargetW !== srW || STATE._dlTargetH !== srH) {
            STATE._dlHasResidual = false;
            destroyTarget(STATE.dlTarget);
            STATE.dlTarget = createTarget(gl, srW, srH, true, true);
            STATE._dlTargetW = srW;
            STATE._dlTargetH = srH;
          }
          if (STATE.dlTarget) {
            const ok = STATE.dlPass.run(srcTex, srcW, srcH, srW, srH,
              STATE.dlTarget, Math.max(0, Math.min(1, Number(p.dlStrength))));
            if (ok) {
              gl.bindTexture(gl.TEXTURE_2D, STATE.dlTarget.tex);
              gl.generateMipmap(gl.TEXTURE_2D);
              gl.bindTexture(gl.TEXTURE_2D, null);
              STATE._dlHasResidual = true;
              dlUsed = true;
              STATE._dlFrames++;
            }
          }
        } else if (dlDecision.useResidual && STATE.dlTarget && STATE._dlHasResidual) {
          dlUsed = true;
        }

        gl.viewport(0, 0, STATE.canvas.width, STATE.canvas.height);
        gl.useProgram(STATE.program);
        bindQuad(gl, STATE.program);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.uniform1i(gl.getUniformLocation(STATE.program, 'u_texture'), 0);

        const set1 = (n, val) => gl.uniform1f(gl.getUniformLocation(STATE.program, n), val);
        const set2 = (n, a, b) => gl.uniform2f(gl.getUniformLocation(STATE.program, n), a, b);

        set1('u_sharpness', p.sharpness);
        set1('u_contrast', p.contrast);
        set1('u_saturation', p.saturation);
        set1('u_brightness', p.brightness);
        set1('u_hdrStrength', p.hdrStrength);
        set1('u_denoise', p.denoise);
        set1('u_repair', p.repair);
        set1('u_detail', p.detail);
        set1('u_dither', p.dither);
        set1('u_vibrance', p.vibrance);
        set1('u_toneCurve', p.toneCurve);
        set1('u_dvMode', p.dvMode > 0.5 ? 1 : 0);
        set1('u_dvExposure', STATE._dvExposure);
        const dvRaw = (typeof p.dvStrength === 'number' && isFinite(p.dvStrength))
          ? p.dvStrength : PARAM_DEFAULTS.dvStrength;
        const dvS = Math.max(0, Math.min(1, dvRaw));
        set1('u_dvStrength', dvS);
        set1('u_dvPeakNits', STATE._dvPeakNits);
        set1('u_dvRolloff', 0.35 + 0.45 * dvS);
        set1('u_dvGamut', 0.18 * dvS * dvS);
        set1('u_dvContrast', 0.34 * dvS);
        set2('u_texelSize', 1 / srcW, 1 / srcH);
        set2('u_srcSize', srcW, srcH);
        set2('u_resolution', STATE.canvas.width, STATE.canvas.height);
        set1('u_blackPoint', STATE._blackPoint);
        set1('u_whitePoint', STATE._whitePoint);
        set1('u_levels', p.dynLevels > 0.5 ? 0.6 : 0.0);
        set1('u_flipY', twoPass ? 1 : 0);
        set1('u_dlOn', dlUsed ? 1.0 : 0.0);
        set1('u_dlStrength', dlUsed ? Math.max(0, Math.min(1, Number(p.dlStrength))) : 0.0);
        set1('u_dlFlip', 1.0);
        set1('u_dlMeanOn', dlUsed ? 1.0 : 0.0);
        const dlSizeLoc = gl.getUniformLocation(STATE.program, 'u_dlSize');
        if (dlSizeLoc) gl.uniform2f(dlSizeLoc, dlUsed ? (STATE._dlTargetW || 1) : 1, dlUsed ? (STATE._dlTargetH || 1) : 1);
        if (dlUsed && STATE.dlTarget) {
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, STATE.dlTarget.tex);
          gl.uniform1i(gl.getUniformLocation(STATE.program, 'u_dlTex'), 1);
          gl.activeTexture(gl.TEXTURE0);
        }
        set1('u_videoAspect', videoW / videoH);

        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        STATE._lastDrawnTime = v.currentTime;
        STATE._renderedSeq = STATE._rvfcSeq;
        STATE._dirty = false;

        if (STATE.canvas.style.display === 'none') {
          STATE.canvas.style.display = 'block';
          setTimeout(resizeCanvas, 0);
        }

        STATE._frameCount++;
        const needMeasure = STATE.autoBrightness || p.dvMode > 0.5 || p.dynLevels > 0.5;
        if (needMeasure && STATE._frameCount % AUTO_BRIGHTNESS_INTERVAL === 0) {
          try {
            const rect = contentSampleRect(STATE.canvas.width, STATE.canvas.height, videoW / Math.max(1, videoH), 128);
            const buf = new Uint8Array(rect.w * rect.h * 4);
            gl.readPixels(rect.x, rect.y, rect.w, rect.h, gl.RGBA, gl.UNSIGNED_BYTE, buf);

            const BINS = 64;
            const hist = new Uint32Array(BINS);
            let lumSum = 0;
            for (let i = 0; i < buf.length; i += 4) {
              const y = 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
              lumSum += y;
              hist[Math.min(BINS - 1, (y * BINS / 255) | 0)]++;
            }
            const total = rect.w * rect.h;
            const avgLum = lumSum / (total * 255);
            STATE._measuredBrightness = avgLum;

            if (p.dynLevels > 0.5) {
              let bp = histPercentile(hist, total, 0.015);
              let wp = histPercentile(hist, total, 0.98);
              bp = Math.min(0.12, Math.max(0.0, bp));
              wp = Math.max(0.55, Math.min(1.0, wp));
              if (wp - bp < 0.28) { bp = 0.0; wp = 1.0; }
              STATE._blackPoint += (bp - STATE._blackPoint) * 0.25;
              STATE._whitePoint += (wp - STATE._whitePoint) * 0.25;
            }

            if (STATE.autoBrightness) {
              const next = nextAutoBrightness(STATE._brightnessBase, STATE._autoOffset, avgLum);
              STATE._autoOffset = next.offset;
              STATE.params.brightness = next.brightness;
            }

            if (p.dvMode > 0.5) {
              const want = 0.95 + 1.15 * Math.max(0, Math.min(1, (0.5 - avgLum) / 0.45));
              STATE._dvExposure += (want - STATE._dvExposure) * 0.06;
              STATE._dvExposure = Math.max(0.7, Math.min(2.4, STATE._dvExposure));
            }

            if (STATE._dvHistPrev) {
              const cut = histDistance(hist, STATE._dvHistPrev, total) > DV_SCENE_CUT_THRESHOLD;
              STATE._dvSceneCut = cut;
              if (cut) STATE._repairFrames = 0;
            } else {
              STATE._dvSceneCut = false;
            }
            STATE._dvHistPrev = hist;

            if (p.dvMode > 0.5) {
              const peakEnc = histPercentile(hist, total, DV_PEAK_PERCENTILE);
              let peakNits = peakNitsFromEncoded(peakEnc, STATE._dvExposure);
              peakNits = Math.max(DV_PEAK_MIN_NITS, Math.min(DV_PEAK_MAX_NITS, peakNits));
              const follow = STATE._dvSceneCut ? DV_FOLLOW_CUT : DV_FOLLOW_SMOOTH;
              STATE._dvPeakNits += (peakNits - STATE._dvPeakNits) * follow;
            }
          } catch (e) { /* readPixels 忽略 */ }
        }
      }
    }

    STATE.animationId = requestAnimationFrame(render);
  }

  function inject() {
    if (!shouldRun()) return;
    if (STATE.canvas && STATE.video && STATE.video.isConnected) {
      STATE._dirty = true;
      if (!STATE.animationId) render();
      return;
    }

    const video = findVideo();
    if (!video) {
      if (STATE._injectRetries >= 15) return;
      STATE._injectRetries++;
      clearTimeout(STATE._injectTimer);
      STATE._injectTimer = setTimeout(inject, 800);
      return;
    }
    STATE._injectRetries = 0;

    dispose();
    STATE.video = video;
    attachVideoFrameTracker(video);

    const canvas = document.createElement('canvas');
    canvas.className = 'ytopt-enhancer-canvas';
    canvas.style.cssText =
      'position:absolute !important;top:0 !important;left:0 !important;' +
      'pointer-events:none !important;z-index:1 !important;display:none;' +
      'background:transparent !important;margin:0 !important;padding:0 !important;border:none !important;';

    const wrap = findWrap(video);
    if (wrap) {
      if (getComputedStyle(wrap).position === 'static') wrap.style.position = 'relative';
      wrap.appendChild(canvas);
    }
    STATE.canvas = canvas;

    const glCtx = initGL(canvas);
    if (!glCtx) {
      dispose();
      toast(_t('enh.noWebgl', null, '当前浏览器不支持 WebGL，画质增强无法启动'));
      return;
    }
    STATE.gl = glCtx.gl;
    STATE.program = glCtx.program;
    STATE.programRepair = glCtx.programRepair;
    STATE.quadBuffer = glCtx.buffer;
    STATE.texture = glCtx.texture;
    if (glCtx.dlPass) {
      STATE.dlPass = glCtx.dlPass;
      if (STATE.params.dlMode > 0) loadDLWeights();
    }

    if (typeof ResizeObserver !== 'undefined') {
      STATE._resizeObserver = new ResizeObserver(() => resizeCanvas());
      STATE._resizeObserver.observe(video);
      if (wrap) STATE._resizeObserver.observe(wrap);
    }

    video.addEventListener('loadedmetadata', resizeCanvas);
    STATE._seekHandler = () => { STATE._repairFrames = 0; STATE._dlHasResidual = false; STATE._dirty = true; };
    ['seeking', 'seeked', 'ratechange', 'emptied', 'loadeddata'].forEach(ev => {
      video.addEventListener(ev, STATE._seekHandler);
    });

    STATE._fullscreenHandler = () => {
      setTimeout(() => {
        if (!STATE.canvas || !STATE.video) return;
        const newWrap = findWrap(STATE.video);
        if (newWrap && STATE.canvas.parentElement !== newWrap) {
          if (getComputedStyle(newWrap).position === 'static') newWrap.style.position = 'relative';
          newWrap.appendChild(STATE.canvas);
        }
        resizeCanvas();
      }, 120);
    };
    document.addEventListener('fullscreenchange', STATE._fullscreenHandler);

    STATE._resizeTimer = setInterval(() => {
      if (!shouldRun() || !STATE.canvas || !STATE.video) return;
      const curVideo = findVideo();
      if (curVideo && curVideo !== STATE.video) {
        inject();
        return;
      }
      if (STATE.gl && typeof STATE.gl.isContextLost === 'function' && STATE.gl.isContextLost()) {
        inject();
        return;
      }
      resizeCanvas();
    }, 600);

    resizeCanvas();
    render();
  }

  // ============ 对外接口 ============
  function applyConfig(cfg) {
    if (!cfg || typeof cfg !== 'object') return;
    if (typeof cfg.onToast === 'function') STATE.onToast = cfg.onToast;
    if (typeof cfg.enabled === 'boolean') STATE.enabled = cfg.enabled;
    if (typeof cfg.preset === 'string' && PRESETS[cfg.preset]) STATE.preset = cfg.preset;
    if (typeof cfg.autoBrightness === 'boolean') STATE.autoBrightness = cfg.autoBrightness;

    if (cfg.params && typeof cfg.params === 'object') {
      STATE.params = Object.assign({}, PARAM_DEFAULTS, cfg.params);
      STATE._brightnessBase = Number(STATE.params.brightness) || 0;
      STATE._autoOffset = 0;
    }

    if (!shouldRun()) {
      dispose();
      return;
    }
    if (STATE.dlPass && STATE.params.dlMode > 0 && !STATE.dlModel) loadDLWeights();
    STATE._dirty = true;
    if (STATE.canvas && STATE.video && STATE.video.isConnected) {
      resizeCanvas();
      if (!STATE.animationId) render();
    } else {
      inject();
    }
  }

  function applyPreset(presetName) {
    const key = PRESETS[presetName] ? presetName : 'off';
    const nextParams = Object.assign({}, PARAM_DEFAULTS, PRESETS[key]);
    const nextEnabled = key !== 'off';
    STATE.preset = key;
    STATE.enabled = nextEnabled;
    STATE.params = nextParams;
    STATE._brightnessBase = nextParams.brightness;
    STATE._autoOffset = 0;
    STATE._dirty = true;
    applyConfig({ enabled: nextEnabled, preset: key, params: nextParams });
    return { enabled: nextEnabled, preset: key, params: Object.assign({}, nextParams) };
  }

  function onNavigate() {
    STATE._drmBlocked = false;
    STATE._injectRetries = 0;
    if (!isWatchPage()) {
      dispose();
      return;
    }
    STATE._repairFrames = 0;
    STATE._dlHasResidual = false;
    STATE._dvHistPrev = null;
    STATE._dirty = true;
    if (shouldRun()) inject();
  }

  function getStatus() {
    const v = STATE.video;
    const c = STATE.canvas;
    return {
      active: !!(c && STATE.gl && !STATE._drmBlocked && shouldRun()),
      enabled: !!STATE.enabled,
      preset: STATE.preset,
      onWatchPage: isWatchPage(),
      videoWidth: v ? (v.videoWidth || 0) : 0,
      videoHeight: v ? (v.videoHeight || 0) : 0,
      canvasWidth: c ? (c.width || 0) : 0,
      canvasHeight: c ? (c.height || 0) : 0,
      passes: STATE._lastPasses,
      perfStep: STATE._perfStep,
      dlAvailable: !!(STATE.dlPass && STATE.dlPass.available),
      dlReady: !!STATE.dlModel,
      dlFrames: STATE._dlFrames,
      dlSuspended: !!STATE._dlSuspended,
      dvMode: STATE.params.dvMode > 0.5,
      dvPeakNits: Math.round(STATE._dvPeakNits),
      drmBlocked: !!STATE._drmBlocked
    };
  }

  const api = {
    PARAMS_VERSION,
    PARAM_DEFAULTS,
    PRESETS,
    PERF_LADDER,
    applyConfig,
    applyPreset,
    getStatus,
    onNavigate,
    dispose,
    histPercentile,
    peakNitsFromEncoded,
    histDistance,
    contentSampleRect,
    nextAutoBrightness,
    computeCanvasSize,
    dlTargetSizeFor,
    decideDlFrame
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    try {
      Object.defineProperty(root, 'YtEnhancer', {
        value: api, configurable: true, writable: true, enumerable: false
      });
    } catch (_e) {
      root.YtEnhancer = api;
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
