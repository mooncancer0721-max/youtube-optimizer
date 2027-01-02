# 更新日志

> 版本号规则：小更新末尾 +1、中更新第二位 +1、大更新首位 +1，满十进位。

## v2.5.3（小更新）

### 新功能

- **新增繁體中文（`zh-TW`）界面语言支持**（`i18n.js`、`_locales/zh_TW/messages.json`、`content.css`、`tests/i18n-test.js`）：
  - `i18n.js` 升级为四语实时切换（`zh-CN` / `zh-TW` / `en` / `ja`），内置完整 `zh-TW` 词典（OpenCC `s2twp` 转换 + 台湾常用 UI 术语润色，零 `.innerHTML`），`detectBrowserLang()` 自动将 `zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant` 识别为 `zh-TW`；
  - 新增 `_locales/zh_TW/messages.json` 并与其余语言键集合严格对齐；弹窗/设置页下拉选择器新增「繁體中文」，悬浮小窗语言胶囊升级为 `简 / 繁 / EN / 日`；
  - 区域化过滤选项保持仅在简体中文（`zh-CN`）界面下显示与启用，切换到繁體中文（`zh-TW`）同样自动隐藏开关、停用规则并恢复对应卡片（保留原设置，切回简体中文后自动生效）。

## v2.5.2（小更新）

### 修复

- **修复 YouTube 首页隐藏卡片后右下角留空、后续视频无法顶上来的排版问题**（`content.js`、`content.css`）：
  - 新增纯 CSS `display: contents` 行解包规则（`.ytopt-grid-reflow`）与无侵入 CSS `order` 补位重排（`reflowHomeGrid()`）：当存在被隐藏卡片时，自动跨越 `ytd-rich-grid-row` 行边界并从后续 `ytd-rich-section-renderer` 分隔架之后按列数前补卡片，**零 DOM 节点搬运**，避免干扰 Polymer / 无限滚动状态；
  - 完善 `processShorts()`：兼容新版 `grid-shelf-view-model` Shorts 货架，若外层 `ytd-rich-section-renderer` 已无非 Shorts 内容则一并隐藏，避免残留隐形 100% 宽度断行条；
  - 在 `processAll()`、手动「不感兴趣」点击（含右上角 `✕` 与原生菜单）以及 `unhideAll()` / 语言切换恢复隐藏卡片时自动同步重排；当隐藏后网格缩短且 `ytd-continuation-item-renderer` 接近视口时，节流触发一次 `scroll` 促使 YouTube 拉取更多视频。

## v2.5.1（小更新）

### 调整

- **区域化过滤选项按界面语言自适应显示（`zh-CN`）**（`content.js`、`popup.html`、`popup.js`、`options.html`、`options.js`）：
  - 当界面语言为简体中文（`zh-CN`）时正常显示并启用对应区域化过滤开关与规则；
  - 切换到 English 或 日本語 时自动隐藏弹窗与设置页中的该开关行、停用对应规则并恢复已隐藏卡片（不影响其他原因隐藏的卡片），同时保留原设置值，切回简体中文后自动生效；
  - 补充语言切换与开关显隐单元测试。

## v2.5.0（中更新）

### 新功能

- **三语界面实时切换（简体中文 / English / 日本語）**（`i18n.js`、`_locales/{zh_CN,en,ja}/messages.json`、`manifest.json`、`popup.*`、`options.*`、`options-ui.js`、`content.*`、`enhancer.js`、`subtitle-roast.js`）：
  - 新增纯 IIFE、零 `.innerHTML` 的共享多语言库 `i18n.js`（暴露 `globalThis.XI18N`），支持 `auto`（跟随浏览器语言）/`zh-CN`/`en`/`ja`，持久化至 `chrome.storage.local` 的 `uiLang` 键并通过 `chrome.storage.onChanged` 跨弹窗/设置页/YouTube 标签页实时同步；
  - 新增 Chrome MV3 `_locales/{zh_CN,en,ja}/messages.json`，`manifest.json` 配置 `default_locale: "zh_CN"` 与 `__MSG_extName__` / `__MSG_extDescription__` / `__MSG_actionTitle__`，并将 `i18n.js` 置于 `content_scripts[0].js` 首位；
  - 弹窗（`popup.html`）与设置页顶栏（`options.html`）新增语言下拉选择器（`#ui-lang`），YouTube 页内悬浮小窗新增 `中 / EN / 日` 分段切换按钮；
  - 同步移除 `popup.js` 与 `options.js` 中全部 `.innerHTML` 渲染，统一改用 TrustedHTML 安全的原生 DOM API；
  - 新增 `tests/i18n-test.js` 10 项国际化契约测试，覆盖键名一致性、占位符一致、回退逻辑、HTML/JS 引用校验、`_locales` 校验与零 `.innerHTML` 约束。

## v2.4.5（小更新）

### 新功能

- **仅学习 / 导入 B站优化助手的正向喜好偏好（绝对排除不感兴趣与屏蔽项）**（`background.js`、`options.html`、`options.js`）：
  - 新增纯函数 `mergePositivePreferences(cur, src)` 与一次性同步钩子 `maybeLearnBiliPositivePrefs()`（独立幂等标记 `_learnedBiliFavs20261229`）：当本地存在可选文件 `recovery/bili-prefs-seed.json` 时，自动合并喜欢标签、权重、手动兴趣簇、精选推送词条、清洗后的正向学习标签、正向观看语料（严格剔除 `kind === 'dislike'` 与 UI 噪声）以及预训练正向兴趣模型；若不存在则静默跳过。
  - **严格忽略所有负向字段**：`disTags`、`titleBlockKeywords`、`blockChannels`、`dislikeTopics`、`dislikeChannels`、`dislikeTags`、`dislikeAuthors`、`dislikedTitles`、`deletedDislikeWords`、`suggestedKeywords`、`recentActions`、`biliBlacklist`、`localBlacklist`、`spamAppeals` 一律不导入；
  - 设置页「数据与提示」新增 **「💖 仅导入喜好偏好（忽略屏蔽/不喜欢）」** 按钮，后续随时可从 B站/YouTube 导出 JSON 中复用正向喜好迁移；发布包 `build.ps1` 不含 `recovery/` 目录。

## v2.4.4（小更新）

### 调整与恢复

- **推荐流过滤精准度与防误伤优化**（`content.js`、`options.html`、`popup.html`）：细化过滤规则触发条件，强化游戏/二次元/音乐防误伤护盾与高权重喜欢标签（`≥7`）覆盖逻辑。
- **可选本地备份无损合并恢复（`background.js`）**：新增 `mergeRecoveredSettings()` 与 `maybeRecoverFromLocalBackup()`，若本地存在可选备份 `recovery/settings-recovery.json`，会在刷新/首次读取时幂等合并恢复历史喜欢标签、权重与标题屏蔽词（带 `_recoveredDefault20261229` 标记，保留现有语料与历史）；`build.ps1` 发布包不含 `recovery/` 目录。

## v2.4.3（小更新）

### 新功能

- **增强推荐流内容过滤与防误伤保护**（`content.js`、`background.js`、`options.*`、`popup.*`）：新增多层级评分过滤与游戏/二次元/音乐防误伤护盾，支持 Shorts 卡片过滤与高权重喜欢标签（`≥7`）覆盖，并保持 TrustedHTML 零 `.innerHTML` 与零只读 `.dataset` 赋值。

## v2.4.2（小更新）

### 优化与改进

- **UI 全面升级为 Google Material Design 3 + 浅色毛玻璃**（`options.css`、`popup.css`、`content.css`、`options.html`、`options-ui.js`、`popup.html`）：
  - 与 `B站优化助手 v3.9.6` 统一设计语言，对齐 Chrome 设置 / Gmail / Google Drive 官方风格：默认采用 `#F0F4F9` 冰川灰蓝画布、`#0B57D0` Google 蓝主色、`#C2E7FF` / `#D3E3FD` 天蓝容器、`#E9EEF6` 胶囊搜索栏、`#1F1F1F` / `#444746` 中性文字配合柔和冰川蓝/浅青环境光与 `backdrop-filter: blur(22px–24px) saturate(175%)` 浅色毛玻璃；顶栏切换主题同步升级为官方 Google Dark M3 毛玻璃（`#131314` / `#A8C7FA` / `#004A77`，保留原有 `aurora` / `neumorph` 键名兼容）。
  - 对齐 Google UI 控件规范：`24px` 玻璃卡片、`240px` `#C2E7FF` 选中胶囊侧栏、Google 蓝带对勾（`✓` SVG）M3 开关、Google Account 风格描边圆角输入框（聚焦 `#0B57D0` 高亮框）、Google 蓝字描边胶囊次按钮 + `16px` 圆角 Google 蓝 Extended FAB 保存/主操作按钮。
  - 修复 `#yt-gooey` SVG 滤镜透明度叠加逻辑（`.goo-pill` / `.goo-blob` 使用不透明底色，在 `.goo-stage.is-ready` 统一控制柔和透明度），避免浅色主题下胶囊指示器被 alpha 阈值吞掉。
  - 播放器字幕叠层保持深色磨砂半透胶囊确保高对比度；所有核心脚本零修改，继续保持 TrustedHTML 零 `.innerHTML` 与零只读 `.dataset` 赋值。
- **融入 Google 官方四色品牌点缀（蓝 `#4285F4` / 红 `#EA4335` / 黄 `#FBBC05` / 绿 `#34A853`）**：弹窗头部、设置页顶栏、页内悬浮面板加入 `3px` 四色条带；Logo 外圈补齐 Google One 风格四色细环；柔和环境光、`fx-beam` 晶光边缘与统计卡片（`.stats .stat`、`.stat-grid .stat`）按四色浅色容器和谐分布。
- **全新 Google Workspace 风格四色几何图标（`icons/icon_source.svg` → `icon128/48/16.png`）**：以 YouTube 圆角播放框与居中播放三角为核心，重绘为圆角白底 + 四色折叠几何丝带边框 + 蓝绿渐变 Gemini 四芒星点缀。

## v2.4.1（小更新）

### 优化与修复

- **免 Key 三级自动接力**（`page-translate.js`、`subtitle-roast.js`、`background.js`、`options.*`）：新增 `autoLocalAsr: true`（设置页 `#sub-auto-local-asr`），当视频无内置 CC 且无匹配 LRCLIB 歌词时，自动探测 `http://127.0.0.1:8091/health`；若本机 Whisper 在线，立即（或开播时）自动启动免 Key 离线同传并喂给免费谷歌翻译 + 语料矫正。
- **深度兼容本机 `D:\.dsh\bin\asr-server.py`（RTX 5070 Ti CUDA `large-v3-turbo` + `htdemucs`）**（`subtitle-roast.js`）：轮询进度新增 `downloading` / `separating` / `transcribing` 中文状态映射；当整片任务因无法直拉 YouTube 网页 URL（`download(url)` / `ffmpeg` / `Invalid data`）报错时，自动无缝切换至本机离线实时同传（`POST /v1/audio/transcriptions`）。
- **零 Flask 依赖伴随脚本**（`tools/local-whisper-server.py`）：改用 Python 标准库 `ThreadingHTTPServer`，无需额外安装 `flask`。

## v2.4.0（中更新）

### 新增

- **免费 LRC 同步歌词库（LRCLIB，免 API Key）**（`background.js`、`page-translate.js`、`content.js`）：
  - 无内置 CC 字幕的歌曲 / MV / 翻唱自动检索 `https://lrclib.net/api/search`，经标题清洗（`cleanSongTitleForLyrics`）与副标题/时长/歌手加权打分（`pickBestLrcCandidate`）精准避开同名老歌误匹配，解析 `[mm:ss.xx]` / 多时间戳 / `[offset:±ms]` 并过 `acg-corpus.js` 歌曲意译矫正后直接挂上播放器双语叠层。
  - 悬浮小条新增 `搜歌词`、`−0.5s`、`+0.5s` 工具条，方便翻唱前奏长度不同时手动对齐，`SRT` 导出同步按偏移平移。
- **本机离线 Whisper 语音识别（免 API Key）**（`background.js`、`subtitle-roast.js`、`options.*`、`tools/local-whisper-server.py`）：
  - 兼容 B站优化助手 `http://127.0.0.1:8091` 异步任务协议（`/v1/transcribe-url/start` + `/status/<id>`）及 OpenAI 标准 `/v1/audio/transcriptions` 切片协议；自动路由策略支持「有 Gemini Key 优先 Gemini，无 Key 自动切本机离线 Whisper」。
  - 严格限制仅允许 `127.0.0.1` / `localhost` 本机地址。
  - 附带可独立运行的 `tools/local-whisper-server.py`（基于 `faster-whisper`，歌曲自动传入 `is_music` 关闭激进 VAD 避免吞掉人声）。

## v2.3.0（中更新）

### 新增

- **免 API Key 谷歌自动翻译引擎**（`page-translate.js`、`background.js`、`content.js`、`content.css`、`options.*`、`popup.*`）：
  - 借鉴 `B站优化助手 v3.9.4`，接入 `translate.googleapis.com`（`gtx`）+ `clients5.google.com`（`dict-chrome-ex`）双通道容灾（429/403 自动冷却 60s 切换备通道，10s 超时、行数不匹配逐条回退防错位、LRU 缓存）。
  - 自动识别并翻译播放页主标题、首页/推荐栏/播放列表卡片标题、简介与评论区（跳过已折叠垃圾评论），覆盖日语、英文、韩语等外语以及粤语、闽南语/台语。
  - 自动提取并翻译 YouTube 自带外语 CC / 自动字幕（优先人工非中文轨道，解析 `json3` / `xml`），接入 `YtSubtitleRoast` 双语叠加层与 `.srt` 导出，不覆盖进行中或已缓存的 Gemini 烤肉。
  - 悬浮小条、弹窗与设置页均新增「自动谷歌翻译」开关（以及标题/评论/简介/自带字幕/双语分项开关）。

### 修复

- **修复 AI 烤肉跳过纯唱歌歌词的 Bug**（`acg-corpus.js`、`background.js`、`subtitle-roast.js`）：
  - `acg-corpus.js` 扩充乐队/翻唱/Topic/音乐标签识别，并支持从 YouTube URL `list=RD` / `start_radio=1` 混音电台参数识别为 `song`（仍保持粤语/闽南语优先）。
  - `background.js` `buildSubtitlePrompt()` 改为歌曲模式下明确要求逐句听译【人声演唱歌词】，严禁将人声唱歌当背景音乐跳过。

## v2.2.3（小更新）

### 修复

- 修复真实 Chrome DOM 下 `btn.dataset = ...` 只读 getter 赋值在严格模式抛 `TypeError`，导致悬浮小条（`.ytopt-panel`）无法挂载的问题（`content.js`）。
- `createPanel()` 改为先在局部变量 `root` 构建并挂载成功后再赋值给 `panel`，入口判断改为 `if (panel && panel.isConnected) return;`。
- 恢复 `localStorage.ytoptPanelPos` 时按当前视口宽高钳制坐标，避免历史位置越界隐藏。
- `updatePanel()` 画质预设按钮选择器收敛为 `.ytopt-enh-pill[data-preset]` 并改用 `getAttribute('data-preset')`。
- `scanSoon()` 改为不饥饿的 300ms 尾节流并隔离各子步骤异常；`loadSettings()` 读到设置后立即挂载悬浮条。
- 单元测试新增只读 `dataset` getter、初始未连接 `isConnected = false` 及越界位置钳制回归测试（`tests/unit-test.js`）。

## v2.2.2（小更新）

### 优化

- 扩充英文口语 / 粤语 / 闽南语（含三小、呷洨、豪洨等常用口语）语料库，强化 `en` / `yue` / `nan` 自动识别与后处理矫正（`acg-corpus.js`）。
- 借鉴 `B站优化助手 v3.9.4`：增加防吐英文拦截、未翻回显本地粤语兜底及后台 API 超时与 429/503 重试（`acg-corpus.js`、`background.js`）。

## v2.2.1（小更新）

### 新增

- 新增多领域翻译校准语料库 `acg-corpus.js`：覆盖二次元 / VTuber / 日语热歌，支持源语言锚定 `postProcessTranslation()`、假名回声守卫与上下文术语注入（借鉴 `B站优化助手 v3.9.3`）。
- `manifest.json`、`options.html` 与 `background.js` 接入风格切换与自定义词典注入。

## v2.2.0（中更新）

### 新增

- 新增 **AI 生肉烤熟肉（Gemini API 双语字幕）** 模块（`subtitle-roast.js`、`background.js`、`content.js`、`options.*`、`popup.*`）。
- 支持整片分段烤（YouTube URL 音频层）与实时同传（`captureStream()` / `MediaRecorder`），提供播放器双语叠加层、LRU 缓存与 UTF-8 BOM `.srt` 导出。

## v2.1.1（小更新）

### 修复

- 修复 6 项底层问题：移除 `content.js` 等全部 `.innerHTML`（兼容 YouTube TrustedHTML）、画质增强 `devicePixelRatio` / 2× 超分目标尺寸 / `dlMode=2` 奇数帧复用残差无频闪、`interestEdits` 保存格式对齐、嵌套 `yt-lockup-view-model` 去重与移动端卡片适配、阻止 SPA 复用过期 `meta[name="keywords"]`、支持纯标题学习与评论申诉词降权。

## v2.1.0

系统性融合 12 项现代 Web 视觉设计与交互动效（01 三维倾斜、02 毛玻璃、03 流光边框、04 聚光灯、05 色散折射、06 乱码解码、07 磁吸按钮、08 极光背景、09 黏性融合、10 光标拖尾、11 新拟态、12 点击涟漪），零外部依赖，严格遵守 MV3 CSP。

### 新增

- **共享交互动效引擎**（`ui-fx.js`）：统一封装 3D 倾斜（`rotateX/Y ≤10°`, `800px` 透视、`0.4s` 平滑回正）、鼠标聚光灯、背景棱镜色散折射透镜、Text Scramble 乱码解码、磁吸按钮（`95px` 感应、`30%` 偏移弹性回弹）、Gooey SVG 黏性融合导航、12 点蓝紫渐变光标拖尾（停止自动休眠零空转）与点击涟漪（`scale 0→4`, `0.6s ease-out`）。
- **双主题 + 动效开关**：设置页顶栏新增 `#fx-theme-toggle`（`极光暗夜` / `浅色新拟态`）与 `#fx-motion-toggle`（`动效 · 全开` / `动效 · 精简`），状态持久化至 `localStorage`，弹窗自动同步主题，并尊重系统 `prefers-reduced-motion: reduce`。

### 优化

- **设置页**（`options.html` / `options.css` / `options-ui.js`）：深蓝极光漂移背景 + 参考网格 + 背景层色散折射透镜（前景文字保持锐利）、通透毛玻璃卡片（`blur(16px)`）、首卡与激活预设 4 秒流光边框、SVG `#yt-gooey` 侧栏黏性融合胶囊导航、浅色新拟态双阴影主题。
- **弹窗**（`popup.html` / `popup.css` / `popup.js`）：360px 极光毛玻璃 + 实时状态条/激活预设流光边框 + 聚光灯 + 统计/预设 3D 倾斜 + 磁吸主按钮 + 标题解码 + 涟漪。
- **页内悬浮小窗与速览卡**（`content.css` / `content.js`）：升级通透毛玻璃、启用态流光边框、内部聚光灯、新拟态按压凹陷与按钮涟漪（不干扰视频观看与拖拽）。

## v2.0.0

融合 `bilibili-optimizer`（v3.9.2）与 `bilibili-8k-hdr-enhancer`（v2.0.1）的核心能力与界面设计，全程 100% 本地运行、不调用任何 Google API。

### 新增

- **WebGL 8K HDR 画质增强引擎**（`enhancer.js` + `dl/`）：
  - 完整移植 4×4 小数相位 Lanczos、CAS 锐化、8×8 去块、9 抽头保边双边滤波、±1px 块匹配运动补偿有界时域累积、ACES HDR、真 ST.2084 杜比视界 PQ 管线（逐场景峰值 nit 元数据）、动态色阶、有界自适应亮度与本地 4 层卷积残差超分降噪（含 `dl/weights/sr2x.bin` / `sr2x.json`）。
  - 针对 YouTube 播放器适配（`.html5-video-container` 层级不遮挡字幕/底栏），**默认关闭（零 GPU 占用）**，仅在 `/watch` 页面运行，遇 DRM/CORS `SecurityError` 自动停用并提示。
- **本地机器学习兴趣聚类**（`ml/interest-ml.js`）：
  - TF-IDF + 球面 k-means + 轮廓系数自动选 k + c-TF-IDF 簇命名 + 逻辑回归排序头；新增 YouTube UI 噪声词清洗与 11 位 `vid` 身份去重。
  - 视频页停留 ≥10 秒自动记录语料并合并 `learnedTags`，支持推送词条直标、簇词条内联编辑、手动新建簇、已删簇恢复与 UCB1 探索位（`🧭 探索`）。
- **本地洞察**（`ml/insight.js`）：
  - 扩充英文 YouTube 诈骗/引流规则与正常讨论抵消线索，在视频页自动折叠可疑评论并支持「不是广告」申诉。
  - 视频页右侧顶部新增可折叠「本机速览」卡，汇总抽取式要点、相似视频/频道与画面统计特征。
- **新版 DOM 与 Shorts 过滤**：
  - 支持新版 `yt-lockup-view-model`、`ytd-grid-video-renderer` 卡片与可选 `hideShorts` 开关。
- **界面全面重构**：
  - 弹窗升级为 360px 深色玻璃质感，新增实时状态条、4 项快捷开关与 4×2 画质快速预设网格（点击实时切换当前标签页）。
  - 设置页升级为 208px 侧栏分组导航（6 大分组）、纯 CSS 三色缓慢漂移光斑背景、`/` 跨 Tab 搜索、长说明自动折叠、错字检查与 JSON/TXT/CSV 导入导出。
  - 右下角悬浮小窗新增画质预设快捷条，折叠态升级为单行紧凑胶囊条。

### 修复与工程化

- 修正右下角小窗与弹窗的频道计数语义（使用 `blockChannels.length`）。
- 升级 `content.js` 幂等注入守卫与 `background.js` `mergeSettings` 整份替换字段（`learnedTags`、`interestEdits`、`exploreStats`）。
- 升级 `build.ps1` 自动校验 `manifest.json` 声明的所有脚本、样式与权重资源均已打入 zip。
- 单元测试从 28 项扩展至覆盖新版 DOM、Shorts、兴趣聚类、洞察、DL 权重解析、画质纯函数与后台合并语义。
- 清理下方历史日志中重复的版本标题。

## v1.3.0

### 修复

- **点了「不感兴趣」还是没记录**（用户反馈）。
  - 菜单匹配改用 `composedPath()`（能穿过 shadow DOM），菜单项选择器扩到 `[role="menuitem"]`、`yt-list-item-view-model`、`ytd-compact-link-renderer`，文案补了德语等变体。
  - 点 ⋮ 时如果没关联到卡片，会立刻写进自检，不再静默失败。
  - 菜单点了但没关联到视频时，弹提示「检测到「不感兴趣」，但没关联到视频：请改用卡片上的「✕」记录一次」。

### 新增

- **小窗标题显示版本号**（`YT 优化 v1.3.0`）：一眼确认跑的是不是刚装的那版。
- **自检里增加「上次菜单点击」**：点一次不感兴趣再看自检，能看出扩展到底匹配到了什么元素、什么文字。

## v1.2.0

### 修复

- **点 YouTube 自己的「不感兴趣」不会被记录**（用户反馈：点了没反应，插件像没生效）。
  - 现在会记住"最近点过 ⋮ 的是哪张卡片"（30 秒内有效），菜单里点「不感兴趣」就能把学习结果记到那张卡片上，并把卡片隐藏。
  - 菜单文案也补了「不要推荐 / Don't recommend」等变体。
- **点「✕」后卡片又闪回来**：写库前先记下手动隐藏的卡片，unhide 之后再压回去（暂停状态下也有效）。

### 新增

- **小窗显示「最近学习：标题（词）」**。
- **小窗新增「自检」**。
- **小窗新增「记录当前视频」**（只在视频页可用）。

### 测试

- E2E 新增 3 项：原生菜单能关联到卡片并记录、小窗显示最近学习、自检信息写入小窗。

## v1.1.0

### 新增

- **右下角小窗（悬浮面板）**：可拖动、可折叠，显示本页隐藏数量、不感兴趣词/屏蔽频道数、启用开关、「恢复本页显示」「设置」。
- 卡片上的「✕」按钮改成默认半透明可见；卡片是 static 定位时自动补 `position: relative`。
- 内容脚本只在 `www.youtube.com` / `m.youtube.com` / `youtube.com` 运行。

## v1.0.0

首个版本。YouTube 版的「优化助手」，架构和 B站 版一致，但**完全不调用 Google API**——只在浏览器里改页面。

- **首页/搜索/右栏过滤**：屏蔽标题关键词、屏蔽频道、不喜欢的标签。
- **不感兴趣学习**：卡片右上角「✕」和 YouTube 原生菜单都会识别并学习。
- **权重规则**：不感兴趣词权重严格大于喜欢标签权重才隐藏；标题关键词需喜欢权重 ≥7 才盖过。
- **删掉不再学**、**最近 50 次撤销**、**建议屏蔽词**。
- 单元测试 28 项。
