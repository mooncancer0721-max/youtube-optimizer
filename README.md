# YouTube 优化助手 v2.4.5

融合 **B站优化助手** 与 **B站8K HDR画质增强器** 的本地 YouTube 增强扩展：**100% 在本机运行，不调用任何 Google API，不动你的 YouTube 账号**。

## 核心功能

| 模块 | 功能说明 |
|---|---|
| 🏠 推荐流过滤 | 支持屏蔽标题关键词（全半角/空格归一 + 疑似错字提示）、屏蔽频道（频道名 / `@handle` / `UC…` ID）、不喜欢标签、可选隐藏 **Shorts**、视频页右栏过滤；兼容新版 `yt-lockup-view-model` |
| ❤ 喜欢保护与权重 | 喜欢标签权重 1–10（≥4 生效保护，≥7 盖过标题关键词），与不感兴趣词按权重严格比较大小 |
| 🙈 不感兴趣学习 | 卡片右上角「✕」及 YouTube 原生菜单（穿透 shadow DOM）均会学习，支持视频标签记录、删词墓碑、建议屏蔽词、最近 50 次按权重撤销 |
| 🎯 兴趣聚类（ML） | 本地 TF-IDF + 球面 k-means + 轮廓系数自动选 k + c-TF-IDF 簇命名 + 逻辑回归排序头；支持内联改删词条、手动新建簇、推送词条直标 |
| 🧠 本地洞察 | 中英文垃圾/诈骗/刷屏评论规则折叠（支持「不是广告」申诉）、视频页右侧本机速览卡（含相似视频/频道与画面统计特征）、UCB1 冷门兴趣探索位 |
| ✨ 8K HDR 画质增强 | 移植自 B站8K HDR画质增强器：4×4 小数相位 Lanczos、8×8 去块、运动补偿时域降噪、CAS 锐化、ACES HDR、真 ST.2084 杜比视界 PQ 管线、本地卷积残差超分降噪（默认关闭，仅 `/watch` 页运行，DRM 自动停用） |
| 🪟 悬浮小窗 | 右下角可拖动、可折叠（折叠态为单行紧凑胶囊条）：过滤开关、隐藏/词条计数、画质预设快捷条、自动谷歌翻译开关、烤肉字幕控制、`搜歌词`/`±0.5s` 时间微调、自检与记录当前视频 |
| 🌐 免 Key 谷歌翻译 & 免费歌词 | 双通道容灾（`translate.googleapis.com` + `clients5.google.com`）自动翻译外语与粤语/闽南语标题、简介、评论与自带 CC 字幕；无字幕歌曲自动查 **LRCLIB** 同步歌词并双语翻译，全程接入 `acg-corpus.js` 语料矫正 |
| 🎙 本机离线 Whisper（免 Key） | 兼容 B站优化助手 `127.0.0.1:8091` 协议与 OpenAI `/v1/audio/transcriptions` 接口，附带 `tools/local-whisper-server.py` 一键本机启动，无限额识别无字幕生肉与歌曲（支持 `is_music` 关闭激进 VAD） |
| 🔥 AI 烤肉字幕 | 可选配置 Gemini API Key，与免 Key 本机 Whisper / 免费歌词库共存，自动或手动切换，支持 `.srt` 导出 |
| 🎨 Google M3 浅色毛玻璃 UI | 360px 玻璃质感弹窗（实时状态 + 快捷开关 + 8 档画质预设网格）；240px 侧栏分组设置页（Google Material Design 3 浅色毛玻璃 + `/` 跨分组搜索 + 长说明折叠 + 导入/导出备份 + 无边框四色折纸新图标） |
| 🧱 中国大陆建政过滤 | 三层评分拦截规则（`hidePolitics`，默认开启，仅针对中国大陆建政内容），内置游戏/二次元/音乐防误伤保护与高权重喜欢标签（`≥7`）覆盖 |
| 💖 正向喜好导入 | 设置页内置「仅导入喜好偏好（忽略屏蔽/不喜欢）」按钮，可从 B站/YouTube 导出 JSON 仅迁移喜欢标签、权重与兴趣聚类，严格忽略所有负向与黑名单字段 |

## 安装

1. 打开 `chrome://extensions`，右上角打开「开发者模式」；
2. 点击「加载已解压的扩展程序」，选择插件目录（或解压 `dist/YouTube-优化助手-v2.4.5.zip`）；
3. 打开 YouTube 即可使用；画质增强默认关闭，可在弹窗、右下角小窗或设置页一键开启。

## 开发与验证

```powershell
node tests/unit-test.js                                        # 单元测试
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1  # 打包并校验 zip
```

## 目录结构

```
manifest.json          MV3 清单（v2.4.5）
page-translate.js      免 Key 谷歌自动翻译、YouTube 自带 CC 与 LRCLIB 免费同步歌词引擎
tools/local-whisper-server.py  可选本机离线 Whisper 服务（监听 127.0.0.1:8091，免 Key）
background.js          设置读写（词表整份替换语义）、观看语料与申诉记录、标签页状态转发
enhancer.js            WebGL 8K HDR + 杜比视界 PQ + DL 残差增强引擎
content.js / .css      过滤、不感兴趣学习、ML 打标与探索、评论折叠、速览卡、悬浮小窗
popup.html / .css / .js 360px 玻璃质感弹窗
options.html / .css / .js / options-ui.js 侧栏分组设置页
ml/interest-ml.js      本地兴趣聚类与相似度引擎
ml/insight.js          本地评论打分、视频速览与画面特征
dl/srnet.js, dl/dl-pass.js, dl/weights/ 本地卷积超分降噪网络与 fp16 权重
tests/unit-test.js     单元测试
build.ps1              打包与资源完整性校验脚本
```

## 隐私与限制

- 全程零联网 API 调用，所有语料、模型、权重推理与画质渲染均在本机完成。
- 受 DRM/EME 保护的视频（如部分付费影片）会自动停用 WebGL 画质增强并弹出提示。
- AI 超分降噪需设备支持 WebGL2 + 浮点渲染目标，不支持时自动退回解析式渲染。

## 许可协议

本项目采用 **MIT + No Capture License (MITNC-1.1)**（Source-Available License），详见 [LICENSE](./LICENSE)。
