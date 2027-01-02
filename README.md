<div align="center">

<img src="icons/icon128.png" alt="YouTube 优化助手" width="112" height="112" />

# YouTube 优化助手（YouTube Optimizer）

**本地优先 · 零账号侵入 · 推荐流净化 · WebGL 8K HDR · 免 Key 谷歌翻译与同步歌词 · 本机 Whisper / Gemini 烤肉**

[![Release v2.5.3](https://img.shields.io/badge/Release-v2.5.3-1A73E8.svg?logo=github)](https://github.com/mooncancer0721-max/youtube-optimizer/releases/tag/v2.5.3)
[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-EA4335.svg)](LICENSE)
![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg?logo=googlechrome&logoColor=white)
![Tech: WebGL2 + Whisper](https://img.shields.io/badge/Stack-WebGL2%20%7C%20M3%20UI-FBBC05.svg)
![Tests: 112 + 10 i18n Passed](https://img.shields.io/badge/Tests-122%20Passed-34A853.svg)

[快速安装](#安装方法) · [语言切换](#language--语言--言語) · [架构流程](#架构与工作流程) · [图标与界面](#google-material-design-3-界面与图标) · [核心功能](#核心功能详解) · [仓库结构](#仓库结构) · [开发与测试](#运行测试与本地打包) · [常见问题](#常见问题faq) · [许可协议](#许可协议mitnc-11)

</div>

---

## 简介

**YouTube 优化助手** 融合了 **B站优化助手** 与 **B站8K HDR画质增强器** 的核心能力，是一款基于 **Chrome Manifest V3** 的本地增强扩展（作者：**斧乃木余接**）。它**不调用任何 Google 账号 API，不修改你的 YouTube 账号状态**，在同一套 **Google Material Design 3 浅色毛玻璃**界面下提供推荐流过滤、正向喜好偏好迁移、本地兴趣聚类与洞察、WebGL 8K HDR / 杜比视界 PQ 画质增强，以及免 Key 谷歌翻译 + LRCLIB 同步歌词 + 本机 Whisper / 可选 Gemini AI 烤肉字幕。

### 为什么选择它？

| 对比维度 | 原生 YouTube / 拼凑多款扩展 | 本插件（YouTube Optimizer） |
| --- | --- | --- |
| **账号侵入与隐私** | 依赖登录态同步或第三方云端账号 | **不碰 YouTube 账号**，语料/模型/画质推理均在本机运行 |
| **推荐流净化精度** | 原生「不感兴趣」不可撤销、易误伤 | 穿透 Shadow DOM 学习 + **最近 50 次按权重撤销** + **删词墓碑** |
| **外语与歌词字幕** | 无字幕生肉只能干看或付费调 API | **CC 字幕 → LRCLIB 同步歌词 → 本机 8091 Whisper** 三级免 Key 自动接力 |
| **画质增强** | 原生低码率 1080p 易糊、有块效应 | 内置 **WebGL2 两遍管线 + ST.2084 PQ + 本地卷积残差超分**（DRM 自动停用） |
| **跨域喜好迁移** | 换平台需从零重新培养偏好 | 一键 **「仅导入喜好偏好（忽略屏蔽/不喜欢）」**，绝对隔离负向数据 |
| **开源与透明度** | 闭源黑盒或无 TrustedHTML 兼容测试 | 源码公开，采用 [`MITNC-1.1`](LICENSE) 协议，核心脚本 **零 `.innerHTML`**，附 **112 项测试** |

---

## 架构与工作流程

```mermaid
flowchart LR
    A["YouTube 首页 / 推荐流 / Shorts / 视频页"] --> B["推荐流过滤引擎 (content.js)<br/>(关键词 / 频道 / 不感兴趣)"]
    B --> C["喜欢权重保护<br/>(≥4 保护 / ≥7 覆盖关键词屏蔽)"]
    A --> D["本地 ML 与洞察 (ml/)<br/>(TF-IDF 聚类 / 垃圾评论折叠 / 速览 / UCB)"]
    A --> E["WebGL 画质引擎 (enhancer.js / dl/)<br/>(Lanczos / 去块 / ST.2084 PQ / 卷积超分)"]
    A --> F["三级免 Key 字幕接力<br/>(page-translate.js / subtitle-roast.js)"]
    F --> F1["自带 CC / 自动字幕"]
    F --> F2["LRCLIB 免费同步歌词"]
    F --> F3["本机 Whisper (127.0.0.1:8091)<br/>或可选 Gemini API 烤肉"]
    F1 --> G["Google 双通道翻译 + acg-corpus.js 矫正"]
    F2 --> G
    F3 --> G
    C --> H["卡片标记/隐藏 · 悬浮小窗 · 双语字幕"]
    D --> H
    E --> H
    G --> H
```

---

## Google Material Design 3 界面与图标

UI 采用与 **B站优化助手**、**B站8K HDR画质增强器** 统一的 **Google Material Design 3 浅色毛玻璃**规范（支持切换官方 Google Dark M3 深色模式），配合 `192 × 192 dp` Keyline 网格、双底色 Alpha 抠图导出的纯透明无边框图标：

| 图标预览 | 设计语言与尺寸 |
| :---: | --- |
| <img src="icons/icon128.png" alt="YouTube 优化助手图标" width="72" /> | **Google Workspace 风格无边框四色折纸边框 + 谷歌蓝 `#1A73E8` 播放三角**：外框由 `#4285F4` / `#EA4335` / `#FBBC05` / `#34A853` 平直折纸条与压角折痕构成，纯白高对比内屏配合居中谷歌蓝播放三角，兼顾深浅色 Chrome 工具栏，导出 `16 / 48 / 128 px` 纯透明 RGBA |

---

## 安装方法

### 方式一：下载开箱即用版本（推荐）

1. 前往 **[GitHub Releases（v2.5.3）](https://github.com/mooncancer0721-max/youtube-optimizer/releases/tag/v2.5.3)** 下载压缩包（`YouTube-.-v2.5.3.zip`）。
2. 解压至任意固定文件夹（确保根目录直接包含 `manifest.json`）。
3. 打开 Chrome 访问 `chrome://extensions/`，开启右上角 **「开发者模式」**。
4. 点击 **「加载已解压的扩展程序」**，选择解压后的文件夹。
5. 打开 YouTube 即可使用；**画质增强默认关闭**，可在弹窗、右下角悬浮小窗或设置页一键开启。

> **提示**：GitHub Release 附件名会自动过滤中文字符显示为 `YouTube-.-v2.5.3.zip`，包内文件完整无损。

### 方式二：从源码克隆与本地打包

```powershell
# 1. 克隆仓库
git clone https://github.com/mooncancer0721-max/youtube-optimizer.git
cd youtube-optimizer

# 2. 打包生成 dist/YouTube-优化助手-v2.5.3.zip
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
```

---

## Language / 语言 / 言語

支持 **简体中文（`zh-CN`）**、**繁體中文（`zh-TW`）**、**English（`en`）** 与 **日本語（`ja`）** 实时界面切换（默认 `auto` 跟随浏览器语言，设置保存在 `chrome.storage.local` 的 `uiLang` 键并通过 `chrome.storage.onChanged` 跨弹窗、设置页与 YouTube 页内悬浮小窗实时同步）：

- **扩展弹窗**：在快捷开关底部下拉框 `#ui-lang` 选择 `跟随浏览器 / 简体中文 / 繁體中文 / English / 日本語`。
- **完整设置页**：在顶栏右侧 `#ui-lang` 下拉框切换。
- **YouTube 页内悬浮小窗**：点击 `简 / 繁 / EN / 日` 分段按钮即时切换。
- **浏览器扩展商店/管理页名称与描述**：通过 `_locales/{zh_CN,zh_TW,en,ja}/messages.json`（`default_locale: "zh_CN"`）自动适配。

---

## 核心功能详解

### 1. 推荐流过滤与喜欢权重保护
- 支持屏蔽 **标题关键词**（全半角/空格/大小写归一 + 疑似错字提示）、屏蔽 **频道**（频道名 / `@handle` / `UC…` ID）、不喜欢标签、可选隐藏 **Shorts** 以及视频页右栏相关推荐过滤；完整兼容新版 `yt-lockup-view-model` 嵌套去重。
- **喜欢权重（1–10）**：`≥4` 启动保护，`≥7` 可覆盖标题关键词屏蔽；与不感兴趣词按权重**严格比较大小**决胜。

### 2. 不感兴趣学习与正向喜好导入
- **不感兴趣学习**：卡片右上角「✕」及 YouTube 原生菜单（穿透 Shadow DOM）均可触发，记录视频自带标签、支持删词墓碑、建议屏蔽词与 **最近 50 次按权重撤销**。
- **正向喜好导入（`💖 仅导入喜好偏好（忽略屏蔽/不喜欢）`）**：设置页「数据与提示」内置通用导入按钮，调用纯函数 `mergePositivePreferences()` 从 B站/YouTube 导出 JSON 中**仅迁移喜欢标签、权重、兴趣簇、正向学习标签、正向观看语料与预训练模型**，严格忽略全部负向字段（`disTags`、`titleBlockKeywords`、`blockChannels`、`dislikeTopics`、`biliBlacklist` 等）。

### 3. 本地兴趣聚类（ML）与本地洞察
- **兴趣聚类**：TF-IDF + 球面 k-means + 轮廓系数自动选 k + c-TF-IDF 簇命名 + 逻辑回归排序头；支持内联改删词条、手动新建簇、推送词条直标。
- **本地洞察**：中英文垃圾/诈骗/刷屏评论规则折叠（支持「不是广告」申诉并持续学习）、视频页右侧本机速览卡（含相似视频/频道与画面统计特征）、UCB1 冷门兴趣探索位。

### 4. WebGL 8K HDR / 杜比视界 PQ 与本地卷积超分
- 移植自 **B站8K HDR画质增强器**：4×4 小数相位 Lanczos 放大、8×8 去块、运动补偿时域降噪、CAS 锐化、ACES HDR 色调映射、真 **SMPTE ST.2084 杜比视界 PQ** 管线与本地卷积残差超分降噪（`dl/srnet.js` + `dl/dl-pass.js` + `dl/weights/sr2x.bin`）。
- 默认关闭，仅在 `/watch` 视频页按需激活；遇 **DRM/EME 受保护影片** 自动停用 WebGL 并提示；不支持 WebGL2 浮点渲染目标时自动退回解析式渲染。

### 5. 免 Key 谷歌翻译、免费歌词与三级字幕接力
- **双通道谷歌翻译**：`translate.googleapis.com` + `clients5.google.com` 自动容灾，翻译外语与粤语/闽南语标题、简介、评论与自带 CC 字幕，全程接入 **`acg-corpus.js`**（二次元 / 日语热歌 / 英文俚语 / 粤语 / 闽南语）语料矫正。
- **三级免 Key 自动接力**（`autoLocalAsr: true`）：
  1. **有自带 CC / 自动字幕**：直接抓取 → 免 Key 谷歌翻译 + 语料矫正 → 播放器双语浮层。
  2. **无 CC 但是歌曲 / MV**：自动检索 **LRCLIB** 免费同步歌词并智能匹配副标题版本 → 双语歌词字幕。
  3. **无 CC 也无歌词**：自动探测本机 **`http://127.0.0.1:8091/health`**，在线时自动接入离线 Whisper 同传（附带零 Flask 依赖的 [`tools/local-whisper-server.py`](tools/local-whisper-server.py)，兼容 OpenAI `/v1/audio/transcriptions` 与 `is_music` 参数）。
- **可选 Gemini AI 烤肉**：支持自行填入 Gemini API Key，与免 Key 本机 Whisper / 免费歌词共存切换，支持导出 `.srt` 双语/中文/原文字幕。

### 6. 右下角悬浮小窗
支持拖拽与折叠（折叠为单行紧凑胶囊条），集成语言切换、过滤开关、隐藏/词条计数、8 档画质预设快捷条、自动谷歌翻译开关、烤肉字幕控制、`搜歌词` / `±0.5s` 时间轴微调、自检与记录当前视频。

---

## 仓库结构

```text
.
├── manifest.json                  # MV3 清单（v2.5.3）
├── _locales/{zh_CN,en,ja}/        # Chrome 扩展名称/描述多语言包
├── i18n.js                        # 共享三语运行库（XI18N，零 innerHTML）
├── background.js                  # 设置读写、正向喜好合并、翻译/Gemini 路由
├── content.js / content.css       # 过滤、不感兴趣学习、ML/洞察、悬浮小窗
├── page-translate.js              # 免 Key 谷歌翻译、自带 CC 与 LRCLIB 同步歌词引擎
├── subtitle-roast.js              # 烤肉字幕、本机 Whisper 对接与 SRT 导出
├── acg-corpus.js                  # 二次元 / 热歌 / 英文俚语 / 粤语 / 闽南语矫正语料库
├── enhancer.js                    # WebGL 8K HDR + 杜比视界 PQ + DL 残差增强引擎
├── popup.html / .css / .js        # 360px Google M3 玻璃质感弹窗
├── options.html / .css / .js      # 侧栏分组设置页
├── options-ui.js / ui-fx.js       # 侧栏导航、搜索与主题动效
├── ml/
│   ├── interest-ml.js             # 本地兴趣聚类与相似度引擎
│   └── insight.js                 # 本地评论折叠、视频速览与画面特征
├── dl/
│   ├── srnet.js / dl-pass.js      # 本地卷积超分降噪网络与 WebGL2 推理管线
│   └── weights/                   # sr2x.bin / sr2x.json（fp16 权重）
├── tools/
│   └── local-whisper-server.py    # 可选零依赖本机离线 Whisper 服务（127.0.0.1:8091）
├── tests/
│   ├── unit-test.js               # 113 项自动化单元测试
│   └── i18n-test.js               # 10 项国际化契约测试
├── icons/                         # 无边框四色折纸 + 谷歌蓝三角图标（SVG + 16/48/128 PNG）
├── build.ps1                      # 打包与资源完整性校验脚本
├── CHANGELOG.md                   # 完整版本更新日志
├── LICENSE                        # MITNC-1.1 完整协议文本
└── README.md                      # 本自述文件
```

---

## 运行测试与本地打包

```powershell
# 运行全部 113 项单元测试 + 10 项 i18n 测试
node tests/unit-test.js
node tests/i18n-test.js

# 启动可选的本机离线 Whisper 服务（监听 127.0.0.1:8091，免 Key）
python tools/local-whisper-server.py

# 打包发布 ZIP（输出 dist/YouTube-优化助手-v2.5.3.zip）
powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1
```

---

## 常见问题（FAQ）

<details>
<summary><b>1. 不填任何 API Key 能显示双语字幕吗？</b></summary>

可以。有自带 CC 字幕或匹配到 LRCLIB 歌词时全程免 Key 直接显示双语字幕；无字幕生肉只要启动本机 `127.0.0.1:8091` Whisper 服务同样全程免 Key 识别并翻译。只有三者都不可用且未填 Gemini Key 时，才仅翻译标题、简介和评论。
</details>

<details>
<summary><b>2. 为什么部分付费影片无法开启 8K HDR 画质增强？</b></summary>

受 DRM / EME 保护的视频不允许 WebGL 读取帧像素，插件会自动停用画质增强并弹出提示，以免黑屏或闪烁。
</details>

<details>
<summary><b>3. 为什么 GitHub 右侧栏把许可协议显示为 Other？</b></summary>

本仓库采用的 `MITNC-1.1` 属于 **Source-Available（源码可用）** 自定义许可协议，并非 OSI 认证的官方开源协议，因此 GitHub 统一显示为 `Other`。但对普通个人与正常商业企业，它的使用与商用权限与标准 MIT 基本一致。
</details>

---

## 近期更新日志（Changelog）

- **`v2.5.3`**：新增繁體中文（`zh-TW`）界面语言支持与 `_locales/zh_TW/messages.json`（自动识别 `zh-TW`/`zh-HK`/`zh-MO`/`zh-Hant`），悬浮胶囊升级为 `简 / 繁 / EN / 日`；区域化过滤选项保持仅在简体中文（`zh-CN`）界面启用。
- **`v2.5.2`**：修复 YouTube 首页隐藏视频卡片后右下角留空、后续视频无法顶上来的排版问题（纯 CSS `display: contents` + `order` 无侵入自动补位，同时完善新版 Shorts 架容器清理与续页加载触发）。
- **`v2.5.1`**：部分区域化过滤选项及其开关改为随界面语言自动显示/切换（保留原设置，切回简体中文后自动恢复）。
- **`v2.5.0`**：新增简体中文 / English / 日本語三语 UI 实时切换（`i18n.js`、`_locales/{zh_CN,en,ja}/messages.json`、弹窗/设置页下拉选择器与悬浮小窗 `中 / EN / 日` 分段按钮），移除 `popup.js` / `options.js` 全部 `.innerHTML` 并新增 10 项 i18n 契约测试。
- **`v2.4.5`**：新增 `mergePositivePreferences()` 与设置页「仅导入喜好偏好（忽略屏蔽/不喜欢）」按钮；定稿无边框四色折纸 + 谷歌蓝 `#1A73E8` 播放三角新图标。
- **`v2.4.4`**：推荐流过滤精准度与防误伤调优；新增可选本地备份幂等无损合并恢复钩子。
- **`v2.4.2`**：UI 全面升级为 Google Material Design 3 浅色毛玻璃（同步支持 Google Dark M3）。
- **`v2.4.1`**：打通 CC → LRCLIB → 本机 8091 Whisper 免 Key 三级自动接力。

完整记录见 [CHANGELOG.md](CHANGELOG.md)。

---

## 许可协议（`MITNC-1.1`）

本仓库采用 **[MIT + No Capture License (`MITNC-1.1`)](LICENSE)**（SPDX 标识：`LicenseRef-MITNC-1.1`）。

> **重要说明：`NC` 代表的是 `No Capture`（反圈占），而不是知识共享协议里的 `NonCommercial`（非商用）。**

- **对于普通个人、开发者、科研人员、中小团队及正常商业公司**：你可以免费使用、复制、修改、合并、发布、分发、再许可并**用于商业用途**（含闭源商用与转售），只需保留版权声明、SPDX 标识与完整 `LICENSE` 文本即可。
- **排除对象（Excluded Parties）**：仅排除符合协议第 2(a) 条定义的“Controlled Group”——即利用公开第三方作品训练通用 AI 模型，同时对其模型实施**不对称研究限制**或**不对称 VIP 封闭门控**的 AI 实验室及其受控关联方（以及相关抓取、训练与托管链路）。
- **关于用户自用 AI 工具**：非排除用户仍可出于自身目的将本仓库代码粘贴至任何 AI 服务中辅助阅读或开发，但该服务仅获准进行临时会话推理，不享有保留、训练、评估、基准测试或蒸馏的权利。
- **开源属性声明**：`MITNC-1.1` 为 **Source-Available（源码可用）** 协议，非 OSI 认证的官方开源协议；完整条款以根目录 [LICENSE](LICENSE) 为准，本说明不构成法律意见。
