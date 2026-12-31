<p align="center">
  <a href="https://www.bilibili.com/video/BV1sdSJzgEXs/"><img src="./assets/readme/mirage-signature.png" width="100%" alt="在哔哩哔哩观看 Mirage 产品演示。Mirage 镜花水月，湖面上的蓝色月牙与白莲"></a>
</p>

<p align="center"><b>Mirage 是本地优先的桌面 AI Agent。</b><br>让模型分工写代码、跑命令、验证网页。</p>

<p align="center"><b><a href="https://github.com/kyoka-shuiyue/mirage/releases/download/0.19.149-mk.149/Mirage-Setup-0.19.149-mk.149.exe">下载 Windows x64 版</a></b>  ·  <a href="https://github.com/kyoka-shuiyue/mirage/releases/download/0.19.149-mk.149/Mirage-Update-149.mp4">42 秒看更新</a>  ·  <a href="./README.en.md">English</a></p>

<p align="center">
  <img src="./assets/readme/studio-day.webp" width="100%" alt="Mirage 经典蓝壁纸实窗。输入框里正在询问日结表差额，下方并排显示 53 周用量日历和近 7 天的模型占比。">
</p>

<p align="center">经典蓝  ·  <a href="./assets/readme/studio-night.webp">深色界面</a>  ·  <a href="./assets/readme/mirage-daybreak.png">湖景壁纸</a>  ·  <a href="./assets/readme/token-overview.png">普通版日历</a>  ·  <a href="./assets/readme/token-breakdown.png">当日明细</a></p>

> 源码和 Windows x64 安装包均为 **0.19.149-mk.149**。安装包未签名，[发布页](https://github.com/kyoka-shuiyue/mirage/releases/tag/0.19.149-mk.149)提供 SHA-256。

<p align="center"><a href="#快速开始">从源码启动</a>  ·  <a href="#功能图鉴">功能图鉴</a>  ·  <a href="https://www.bilibili.com/video/BV1sdSJzgEXs/">2 分半演示</a></p>

## 第 5 行多算了 135.79 元

31 天的日结表里，有一天的净额对不上。在这次演示中，Mirage 读回了交付文件，逐行算了一遍「实收减退款」，把差额和建议写在输入框里。

<p align="center">
  <img src="./assets/readme/tab-evidence.png" width="100%" alt="Tab 建议的依据。day.csv 第 5 行，已核对 31 条，其中 1 条不符，净额多算了 135.79 元。">
</p>

把鼠标放到灰字上，或按 **F2** 看依据。按 **Tab** 填入草稿，改好再发。按 **Esc** 忽略，也可以直接输入自己的话。 [看 7 秒操作回放](./assets/readme/tab-preview.gif)

<details>
<summary><b>用这两张表自己试一次</b></summary>

[下载样表（ZIP）](https://github.com/kyoka-shuiyue/mirage/releases/download/0.19.149-mk.149/Mirage-example-day-check.zip)，解压后用 `data` 文件夹新建项目。选好 Agent 模型，发出下面这段话。

> 以 source.csv 为准，逐日核对 day.csv，检查净额等于实收减退款。金额单位是万元。保留两份原件，把修好的 31 条记录另存为 checked.csv。再打开新文件逐行复算，用元报告原表的差额和修正后的合计。

第 5 行是 04 日。当天正确净额为 **10,503,717.24 元**，全月合计 **320,607,674.14 元**。模型可能一次就算对，届时无需接续。

在「设置 → 通用设置 → Agent 续接」里，可以分别开关「Tab 建议」和「Persistent 自动接续」。复核默认在本地进行。选用主模型或单独的复核模型后，本轮任务、结果和相关摘要会发给所选模型，可能产生额外费用。允许附带成品节选或画面需另开「分享成品片段」。

</details>

## Fusion · 让两个模型分工

在 Agent 输入框里点 **执行 → Fusion**。可以让更擅长规划和审核的模型当主模型，把读文件、写代码和返工交给单价更低的子 Agent。两者可以来自不同渠道，也可以用同一个模型。

<p align="center">
  <img src="./assets/readme/fusion-moon.png" width="100%" alt="Fusion 输入示意。任务是做一个可以转动的 3D 月球，示例搭配为 GPT-6.3 Astra 和 DeepSeek。">
</p>

[从 00:59 看 Fusion 分工](https://www.bilibili.com/video/BV1sdSJzgEXs/?t=59)。在《月面志》的演示里，GPT 负责定验收条件，DeepSeek 负责写代码。第一次切到月球背面时，莫斯科海的标记偏了。主模型把问题交回去，修改后再放大，确认目标仍在画面正中。

**能不能省钱，取决于两个模型的单价、用量和返工次数。** 在「Token 用量」里填好各自的单价，就能按模型查看估算费用。

[查看实窗里的模型菜单](./assets/readme/fusion-picker.webp) · [Fusion 分工规则](./apps/electron/default-skills/fusion/SKILL.md)

## 月面志 · 转到月球背面

先看静海旁边的撞击坑。下面的动图录自《月面志》，视角固定，只有光照角度在变。

<p align="center">
  <img src="./assets/readme/luna-zh.webp" width="100%" alt="《月面志》实录。光线从静海的一侧移向另一侧，环形山的明暗随之变化。">
</p>

**[下载《月面志》（ZIP）](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Lunar-Seas.zip)** · [查看 HTML 源码](./examples/showcase/lunar-seas.html)

解压后用浏览器打开 `Lunar-Seas.html`。整页可以离线运行，无需安装 Mirage 或配置模型。

- 拖动月球转到背面，再调节下方的「光照角度」，观察山脊和坑壁的阴影。
- 点左右箭头，在静海、澄海、雨海、危海和莫斯科海之间切换。右上角可以切换中英文。
- 点「保存图片」，把当前视角和光照导出为 **3200 × 2000 像素的 PNG**。

月面贴图来自 Ernie Wright（USRA）为 NASA SVS 制作的 [CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit/)，采用 LRO/LOLA 高程数据和 LROC WAC（ASU）影像。月海名称和坐标取自 IAU / USGS 行星地名录，见[静海条目](https://planetarynames.wr.usgs.gov/Feature/3691)。为便于观察地形，页面增强了起伏和暗面亮度。光照由你控制，不代表实时月相。

## 在网页上圈出要改的地方

从左栏拖入对话，从右栏拖入网页或终端，就能分屏。把《月面志》和对话并排打开，框住月球，写下「把静海的标记改成细白圈，缩放时保持大小不变」。

<p align="center">
  <img src="./assets/readme/lunar-note.webp" width="100%" alt="开发版网页批注局部放大。光照滑杆下方是框选缩略图、修改建议和「加入草稿」按钮。">
</p>

批注旁会留下选区缩略图，点「看全图」就能找回框选的位置。截图只暂存在本机内存里。点「加入草稿」后，位置和建议会写入你选的 Agent 输入框，由你确认发送。「继续修改」只带上已添加且未完成的批注。

[看完整分屏](./assets/readme/lunar-split.webp) · [回看框选位置](./assets/readme/lunar-place.webp) · [看浅色界面](./assets/readme/lunar-cream.webp)

[从 02:09 看网页批注](https://www.bilibili.com/video/BV1sdSJzgEXs/?t=129)。框选静海，点开缩略图回看位置，再按住「原版」对照修改前后的标记。演示中的批注留在草稿里，引线画在本地副本上。

六种分屏布局都能调整比例。双击分隔线可以均分，排错了可以撤销。记住布局时只保存排法和比例，收起栏位后，里面的任务还能继续运行。

## Ultra 和 Persistent 怎么选

**[Ultra](./apps/electron/default-skills/ultra/SKILL.md) 适合把几件独立的事同时做。** 比如两个站点各自盘库存。东站先交回 41 件，点那一行就能在[右栏看明细](./assets/readme/ultra-detail.png)。西站继续盘点，等两边都完成，主 Agent 再核对总数。

<p align="center">
  <img src="./assets/readme/ultra-progress.png" width="100%" alt="Ultra 并行协作。2 个任务已返回 1 个，东站盘点已返回，西站交叉复核仍在执行。">
</p>

**[Persistent](./apps/electron/default-skills/persistent/SKILL.md) 适合把一件事跟到验收。** 还是那份日结表，打开自动接续后，Agent 先核对差额，修好再读回文件。展开「执行过程」可以看到两次接续的顺序、复算了多少条，以及为什么停下。

<p align="center">
  <img src="./assets/readme/persistent-progress.png" width="100%" alt="Persistent 自动接续 2 次。净额不符从 1 条降到 0 条，已复算 31 条，已从交付入口复核改稿。">
</p>

主模型规划时可以按任务难度选定复核上限，范围是 **5 到 20 轮**。如果主模型没有指定，复核模型可以在首次核对时选。即使上限为 20 轮，第 2 轮核对通过也可以收工。没有新进展或需要你确认时会提前停，你也可以随时暂停或停止。Ultra 和 Persistent 在思考面板里二选一，都能和 Fusion 搭配，可能增加 Token 用量。

## 八款主题与五种壁纸底色

关闭壁纸后，可以从 [八款独立主题](./assets/readme/palettes.webp) 里选。五款浅色，三款深色，明暗之间没有固定配对。比如 [云笺](./assets/readme/court.webp) 的输入框边缘泛着淡黄的光，[暖炭微光](./assets/readme/carbon.webp) 把亮点放在两侧。

开启壁纸后，只在 [五种底色](./assets/readme/bases.webp) 中选择，分别是澄海白、松枝绿、陶砂杏、经典蓝和石墨灰。透明度和模糊可以单独调。Mirage 分别记住主题和壁纸底色，切换时不用重新选。

[下载示例包（ZIP）](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip)，解压后用浏览器打开 `workspaces.html`。工作台实窗相册收录了 23 张截图，可以拖动分界线对比主题，也可以在三张壁纸上试不同底色。

<details>
<summary><b>再试八个离线示例，下载整包或单个网页</b></summary>

**[下载八个离线示例（ZIP）](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip)**，解压后双击任一 HTML。只想试一个，点下面的文件名，再点 GitHub 右上角的 **Download raw file**。无需账号或 API Key。三维场景请使用支持 WebGL 2 的浏览器。《月面志》单独下载。

| 单个文件 | 打开后试一下 |
| --- | --- |
| [机芯拆解](./examples/showcase/calibre.html) | 选白金，拖动机芯，再点「分层拆解」和「复原」，看角度和材质是否保留。 |
| [悬潮](./examples/showcase/loom.html) | 从侧廊回到全景，切换到天光，导出竖版海报。 |
| [霁峰冰川](./examples/showcase/glacier.html) | 拖动高度剖面，切换等高线，沿模拟航线飞过冰川。 |
| [栖光庭](./examples/showcase/solarium.html) | 调整时刻和格栅，看影子在庭院里移动。 |
| [50 mm 镜头](./examples/showcase/optics.html) | 把光圈调到 ƒ/4，转动镜头，拆开再合拢。 |
| [叠嶂](./examples/showcase/landscape.html) | 拖动日月，调山形和雾气，导出电脑或手机壁纸。 |
| [Mirage 源码地图](./examples/showcase/atlas.html) | 定位 Fusion，点开三个关键文件。数据取自 [12a8ecd](https://github.com/kyoka-shuiyue/mirage/commit/12a8ecd0525a7d8fbb9c6fe6ed398804c6ed59e6) 的 1,099 个 TypeScript 文件。 |
| [工作台实窗对照](./examples/showcase/workspaces.html) | 切换主题或壁纸，拖动分界线，放大看热力图和输入框。 |

</details>

## 功能图鉴

展开任一组，点段落末尾的链接查看实窗原图。

<details>
<summary><b>01　从 Chat 转到 Agent，查看执行过程</b></summary>

在 Chat 里先聊清楚方案。准备动手时，点击回复下的「切换到 Agent 模式」，把双方的消息文本带过去。附件和工具记录不会随文字迁移。快速任务沿用你设定的发送键。Agent 和没有可用模型的 Chat 先打开草稿，已选好模型的 Chat 可以直接发送到新对话。 [从 Chat 切换到 Agent](./assets/readme/chat.webp)

执行过程按时间列出公开进展、工具调用和命令结果。完成后过程折叠，回复单独保留。展开文件读取记录可以核对引用的内容，也能在侧栏查看改动、编辑文本、预览图片、PDF 和 Office 文件。 [展开执行过程](./assets/readme/process.webp)

</details>

<details>
<summary><b>02　执行、计划、目标与分支探索</b></summary>

用「执行」直接处理任务，「计划」先讨论做法，「目标」固定要完成的事，达到轮次上限时停下，「Fusion」指定分工。思考档位随模型能力变化。部分模型在滑条末端提供 Ultra 和 Persistent，其他模型可以显示独立控件。 [四种会话模式](./assets/readme/control.webp)

想试另一套方案，在回复下选择「从此处探索」。新分支保留分叉点以前的上下文，原对话留在原处。选中有用的结论，把它带回主会话草稿。 [分支与原会话](./assets/readme/branch.webp)

</details>

<details>
<summary><b>03　项目分区、记忆、Skills 和 MCP</b></summary>

按项目分开会话、工作目录和配置。在「记忆」里分开管理全局约定与项目资料。例如，把源码地图每周更新时要统计哪些文件，写进这个项目的记忆。 [项目记忆](./assets/readme/memory.webp)

为项目选择 Skills 和 MCP 服务。想查清一条自定义规则的影响，右键项目，选择「禁用全部外部配置」。它跳过外部 Skills、MCP、规则文件和记忆，保留 Mirage 内置能力。可从同一菜单恢复。 [项目配置菜单](./assets/readme/projects.webp)

</details>

<details>
<summary><b>04　模型渠道、订阅、视觉助手与生图</b></summary>

在「模型配置」接入 API、兼容接口或支持的订阅渠道，选择默认模型，也可以在会话里单独切换。对于适用的非视觉模型，可在「视觉助手」指定一个能看图的模型，按授权处理图片。 [添加模型渠道](./assets/readme/providers.webp)

在「生图模型」中单独设置渠道、模型和默认尺寸。可以按比例取最高画质，也可以指定尺寸。可以从文字开始，也可以按顺序给多张参考图做编辑。可用参数取决于接口。生成的图片保存在当前授权目录的 `outputs/images/`。 [生图模型与尺寸](./assets/readme/image.webp)

</details>

<details>
<summary><b>05　Token 用量、缓存与成本</b></summary>

普通版和壁纸版共用一张日历。宽窗显示近 **53 周**，窄窗按可用宽度显示最近几周。一格代表一天，颜色越深，用量越多。右侧默认显示近 7 天的模型占比，也可以切到 30 天。

选一天，右侧就会显示当天的总量和截至当天的七天趋势。下图选中了 12 月 25 日。

![选中 12 月 25 日，右侧显示 211.2K Token 和七天趋势，日历仍留在原位](./assets/readme/token-day.png)

再点「当日明细」，可以核对普通输入、输出、缓存读取和缓存写入的准确数量。点「完整详情」能查看当天的会话和模型排行。

![同一天的 211,236 个 Token 按四类列出，缓存读取为 130,967](./assets/readme/token-breakdown.png)

用键盘时，先聚焦日历，按方向键移动，按 `Enter` 选中。`Page Up` 和 `Page Down` 每次移动 13 周，`Esc` 回到模型占比。

在设置的 [Token 用量](./assets/readme/calendar.webp) 里，可以按今天、近 7 天、近 30 天或全部查看统计。

主会话汇总子 Agent 的用量，单独打开子会话可以看它自己的消耗。每个模型可分别设置四类单价，单位为美元 / 百万 Token。当前价格用于重算估值，缺少价格会标为未计价，实际费用以渠道账单为准。[按模型设置单价](./assets/readme/usage.webp)

</details>

<details>
<summary><b>06　定时任务、日程、笔记和远程连接</b></summary>

例如，每周一上午九点更新一次源码地图。在「定时任务」里选择时间、项目和具体任务。示例里的任务还没启用。 [定时任务草稿](./assets/readme/automation.webp)

「工具」里可以打开 Todo、日程、Obsidian 和定时任务。远程连接支持飞书、Slack、微信和钉钉。按需配置各平台权限，参考 [Slack 接入说明](./docs/slack-bridge.md)。 [工具菜单](./assets/readme/tools.webp)

</details>

## 快速开始

从源码启动 Mirage **mk.149**，需要 Git 和 [Bun](https://bun.sh/) 1.3 或更高版本。

```bash
git clone https://github.com/kyoka-shuiyue/mirage.git
cd mirage
bun install --frozen-lockfile
bun run dev
```

1. 首次启动点击「开始使用」。打开左下角「设置 → 模型配置」，添加渠道并选好模型。
2. 在 Chat 里试一句提问，或打开 Agent，选择一个允许它操作的项目。
3. 要试 Fusion，打开「执行 → Fusion」，选好主模型和子 Agent，再发出一条能验收的任务。使用指南可从「关于/更新」重新打开。

## 数据与权限

- 正式版将设置、会话和用量保存在 `~/.mirage/`，开发版使用 `~/.mirage-dev/`。项目级配置放在项目根目录的 `.proma/`。请勿提交本机配置、会话、密钥或个人壁纸。
- 使用在线模型时，请求所需的内容会发送给所选渠道。浏览器批注的原版和对照截图只在本机内存中保留，不随批注发送。
- Git 提交和拉取请求中的 Mirage 署名默认关闭。可以在「通用设置」里开启。

## 开发与构建

```bash
bun run typecheck
bun test
bun run electron:build
```

主要在 Windows 开发和验收。在仓库根目录运行 `bun run dist:win` 打包。macOS 和 Linux 也提供构建配置，分别使用 `bun run dist:mac` 和 `bun run dist:linux`。产物在 `apps/electron/out/`。参见 [Linux 说明](./docs/linux.md) 和 [打包配置](./apps/electron/electron-builder.yml)。

[主进程与本地服务](./apps/electron/src/main) · [界面](./apps/electron/src/renderer) · [内置 Skills](./apps/electron/default-skills) · [共享类型和 IPC](./packages/shared) · [模型适配](./packages/core)

为保持兼容，内部包名 `@proma/*`、项目目录 `.proma/` 和命令行工具 `proma` 沿用上游名称。Kimi Code 渠道使用其要求的 `Proma/` 标识。

## 鸣谢与许可

Mirage 从 [Proma 社区版](https://github.com/proma-ai/Proma) 衍生而来。感谢 [ErlichLiu](https://github.com/ErlichLiu) 和 Proma 社区开源了会话、项目、Skills、MCP、浏览器和终端等基础功能。Mirage 在此基础上改进了多模型协作、长程任务、分屏、浏览器验收和用量统计。上游服务与支持请访问 [Proma](https://proma.cool)。

本项目采用 [GNU AGPL-3.0](./LICENSE)。Proma 部分版权归原作者所有。Mirage 修改与新增部分版权归 [kyoka-shuiyue](https://github.com/kyoka-shuiyue) 所有。第三方组件保留各自的许可与署名。

首页和用量日历拍自 mk.149。更新短片沿用了 mk.148 的协作与复核镜头，日结和盘点示例也录自该版。演示数据为合成数据，模型回复由本机脚本模拟，剪辑时压缩了等待时间。完整演示及部分图鉴录自 mk.132–135。

更新短片配乐为 Scott Buckley 的 [Electric Dreams](https://www.scottbuckley.com.au/library/electric-dreams/)，按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 使用，已剪辑和混音。

<!-- README 1.0.9 · Mirage 0.19.149-mk.149 · UI previews mk.149, mk.148, mk.132–135 · 2026-12-31 -->
