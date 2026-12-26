<p align="center">
  <img src="./assets/readme/mirage.svg" width="100%" alt="Mirage 镜花水月 · 本地优先的桌面 AI Agent">
</p>

<p align="center"><b>简体中文</b> · <a href="./README.en.md">English</a> · <a href="#快速开始">快速开始</a> · <a href="#功能图鉴">功能图鉴</a> · <a href="#动手试试">动手试试</a> · <a href="https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip">下载示例 ZIP</a></p>

**选一个模型定方案，再选一个动手实现。** Mirage 是一款本地优先的桌面 AI Agent。对话、项目文件、终端和浏览器都在同一个窗口里。下面用一枚能拆开的 3D 机芯，看看两个模型怎么配合。

> 当前源码为 **mk.126**。界面取自 **mk.132 开发预览**，分工和会话为离线示例。[下载可操作的网页作品](#动手试试)

## Fusion · 谁来判断，谁来动手

> 做一枚能分层拆开的机芯。我选了白金，把视角转到 −41°。拆开再合上，材质和角度都得留着。

<p align="center">
  <img src="./assets/readme/fusion.gif" width="100%" alt="Fusion 协作示例。主模型定下验收条件，子 Agent 实现五层拆解，主模型合拢机芯后再核对白金和 −41°。">
</p>

在 Agent 输入栏点 **执行 → Fusion**，分别选主模型和子 Agent。主模型负责规划、判断和审核，子 Agent 负责具体实现。这次示例里，第一次合上机芯，表壳变回了玫瑰金。主模型把问题退给子 Agent，改完再检查一次。

要控制费用，可以把反复读文件、改代码的工作交给单价较低的模型，把关键判断留给更强的模型。在「Token 用量」里按模型查看消耗，填好单价就能估算费用。**比较成本时，记得把返工也算上。**

[机芯示例文件](./examples/showcase/calibre.html) · [看静态流程](./assets/readme/fusion.svg) · [查看分工规则](./apps/electron/default-skills/fusion/SKILL.md)

<details>
<summary><b>看看 Mirage 里怎么选模型、怎么退回修改</b></summary>

打开子 Agent 菜单，选「跟随主模型」，或者指定另一个已配置的模型。主模型和子 Agent 可以来自不同渠道。

<p align="center">
  <img src="./assets/readme/choose-models.webp" width="100%" alt="Fusion 子 Agent 菜单，包含跟随主模型和跨渠道的模型选项">
</p>

左边是主模型的检查记录，右边是同一个子 Agent 两次交回的结果。分工和对话为示例，机芯网页可以离线操作。

<p align="center">
  <img src="./assets/readme/fusion-review.webp" width="100%" alt="左边的主模型要求保留视角和白金材质，右边的子 Agent 修复合拢时材质被重置的问题。">
</p>

</details>

## Persistent · 一个目标，连续做完几轮检查

> 把《悬潮》展厅做成手机版。先确认能回到全景，再把灯光从暗场切到天光，导出一张竖版海报。

<p align="center">
  <img src="./assets/readme/persistent.gif" width="100%" alt="在手机宽度下操作悬潮展厅，依次恢复全景、切换布光、保存竖版 PNG 和检查尺寸。">
</p>

在思考面板打开 **Persistent**。任务还没完成，又有明确的下一步时，Agent 会接着做。目标达成、遇到阻塞或需要你授权时会停下。中途可以补充要求，也可以暂停或停止。

把窗口收窄到 390 像素，从侧廊回到全景，切换布光，再打开导出预览。最后打开下载到本机的海报，核对实际尺寸。结果是 **1440 × 2560 像素的竖版 PNG**。

[悬潮展厅文件](./examples/showcase/loom.html) · [看静态流程](./assets/readme/persistent.svg) · [查看续做规则](./apps/electron/default-skills/persistent/SKILL.md)

<details>
<summary><b>查看三个操作画面、连续执行记录和模式入口</b></summary>

同样的手机宽度，从左到右分别是展厅视角、天光布置和导出结果。下方示例会话用一次按钮遮挡问题，说明 Agent 如何修改、复测，再继续导出。

<p align="center">
  <img src="./assets/readme/narrow.webp" width="100%" alt="悬潮展厅的手机视图、布光控件，以及导出 1440 × 2560 图片后的回执">
</p>

<p align="center">
  <img src="./assets/readme/active-goal.webp" width="100%" alt="同一目标下检查全景按钮、修改后复测、切换布光和核对海报尺寸的示例会话">
</p>

<p align="center">
  <img src="./assets/readme/persistent-mode.webp" width="100%" alt="思考面板中 Persistent 的入口、持续推进说明和额外用量提示">
</p>

</details>

## Ultra · 几件独立的事，一起做

做同一枚机芯，五层零件如何分开、白金和玫瑰金如何切换、手机上能不能操作，可以交给三个子 Agent 同时处理。主会话收齐结果，再把它们放在同一页验收。

<p align="center">
  <img src="./assets/readme/parallel.webp" width="100%" alt="三个子 Agent 在分屏中分别汇报机芯分层、表壳材质和手机布局，内容为示例">
</p>

**怎么选？** Fusion 决定谁做什么。事情能拆开并行，用 Ultra。同一个目标还要反复检查，用 Persistent。后两者在思考面板中二选一，都能配合 Fusion 使用，也都可能增加 Token 用量。

## 自由分屏与浏览器验收

从左栏拖入对话，从右栏拖入网页或终端。下面这张图里，左边讨论代码、跑命令，右边打开 Mirage 自己的源码地图。点「定位 Fusion」，就能沿着文件找到实现。

<p align="center">
  <img src="./assets/readme/workspace.webp" width="100%" alt="Mirage 实窗。左上是源码地图的讨论，左下是终端，右侧是可操作的源码地图">
</p>

六种布局都能调整比例，双击分隔线均分，排错了可以撤销。「记住当前布局」只保存排法和比例。收起一个栏位，里面的任务还能继续跑。

**改主意了，也不用重新框。** 先框住「定位 Fusion」，在右边写「改成墨黑底、白字，保留图标」。想再补一句「按钮大小不变」，点左侧的「看全图」确认原位置，改好建议，再加入草稿。同一段草稿没被手动改过，就会在原处更新。

<p align="center">
  <img src="./assets/readme/compare.gif" width="100%" alt="框住定位 Fusion，打开亮框标记的原图，补充对按钮大小的要求，按住对照浅色原版和墨黑新版">
</p>

点选元素或框选区域都能留下参考图。截图只在本机内存里，文字先进入你选的 Agent 草稿，由你确认发送。「继续修改」只带上已添加、还没完成的批注。

[源码地图文件](./examples/showcase/atlas.html) · [图文批注](./assets/readme/annotate.webp) · [回看位置](./assets/readme/location.webp) · [改写草稿](./assets/readme/draft.webp) · [修改结果](./assets/readme/compare.webp)

## 工作台 · 八种主题，五种壁纸底色

**不用壁纸时，选一个完整的主题。** 云笺是米白底，输入框边缘有一圈淡黄的纸光。切到暖炭微光，亮点落在深色的输入框两侧。八个主题里五浅三深，每款都有自己的明度、配色和纹理。

<p align="center">
  <img src="./assets/readme/court.webp" width="100%" alt="云笺的米白、米黄普通界面。输入框下方是活跃日历、模型占比和四项统计。">
</p>

<p align="center">
  <img src="./assets/readme/palettes.webp" width="100%" alt="八款主题。澄海、潮汐蓝、白昼冷晶、云笺、陶砂、松间、黑曜深空、暖炭微光。">
</p>

在问候下方直接输入任务。下方的热力图按天查看用量，右侧可以切换近 7 天和 30 天的模型占比。窗口变窄，日历会缩短，常用数字仍留在首屏。

**打开壁纸后，再选一层单色底。** 澄海白、松枝绿、陶砂杏、经典蓝和石墨灰，都能用当前图片预览。透明度和模糊可以单独调。关掉壁纸会回到之前的主题，再打开，还是上次选的底色。

<p align="center">
  <img src="./assets/readme/paper-day.webp" width="100%" alt="青岚壁纸配经典蓝，日光和山脊透过输入框与侧栏">
</p>

<details>
<summary><b>用同一张图挑底色，或看看两款深色主题</b></summary>

<p align="center">
  <img src="./assets/readme/bases.webp" width="100%" alt="青岚壁纸在五种单色底下的实时小样，下方是透明度与模糊预设">
</p>

[暖炭微光](./assets/readme/carbon.webp) · [黑曜深空](./assets/readme/obsidian.webp) · [朱砂与陶砂杏](./assets/readme/paper-red.webp) · [霁夜与石墨灰](./assets/readme/paper-night.webp) · [青岚原图](./assets/readme/paper-source.webp)

</details>

[工作台对照文件](./examples/showcase/workspaces.html) 收录 23 张实窗截图。可在八款主题间拖动比较，也能给「叠嶂」制作的三张原创壁纸各试五种底色。

## 动手试试

**[下载八个离线示例（ZIP）](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip)**，解压后双击任一 HTML。只想试一个，点下面的文件名，再点 GitHub 右上角的 **Download raw file**。无需账号或 API Key。三维场景请使用支持 WebGL 2 的浏览器。

<p align="center">
  <img src="./assets/readme/glacier.webp" width="100%" alt="霁峰冰川三维航测，冰脊上叠加等高线，航点与底部剖面联动。地形和航迹为模拟数据。">
</p>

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

> **演示范围**　仓库里的应用源码为 mk.126。本文的界面实拍来自本机 mk.132 开发预览，包含新版外观与图文批注。七个网页作品可直接操作，工作台对照使用实窗截图。会话、分工、用量和费用是离线示例，未调用在线模型。浏览器操作和海报导出已在本机验证，按钮改色使用演示脚本。

## 功能图鉴

展开看操作入口和界面原图。

<details>
<summary><b>01　带着文字讨论从 Chat 转到 Agent</b></summary>

在 Chat 里先聊清楚方案。准备动手时，点击回复下的「切换到 Agent 模式」，把双方的消息文本带过去。附件和工具记录不会随文字迁移。快速任务沿用你设定的发送键。Agent 和没有可用模型的 Chat 先打开草稿，已选好模型的 Chat 可以直接发送到新对话。

<p align="center">
  <img src="./assets/readme/chat.webp" width="100%" alt="Chat 回复下方的切换到 Agent 模式按钮">
</p>

执行过程按时间列出公开进展、工具调用和命令结果。完成后过程折叠，回复单独保留。展开文件读取记录可以核对引用的内容，也能在侧栏查看改动、编辑文本、预览图片、PDF 和 Office 文件。

<p align="center">
  <img src="./assets/readme/process.webp" width="100%" alt="冰川航线示例中的工具调用、进度和最后答复">
</p>

</details>

<details>
<summary><b>02　执行、计划、目标与分支探索</b></summary>

用「执行」直接处理任务，「计划」先讨论做法，「目标」固定要完成的事，达到轮次上限时停下，「Fusion」指定分工。思考档位随模型能力变化。部分模型在滑条末端提供 Ultra 和 Persistent，其他模型可以显示独立控件。

<p align="center">
  <img src="./assets/readme/control.webp" width="100%" alt="执行、计划、目标和 Fusion 四种会话模式">
</p>

想试另一套方案，在回复下选择「从此处探索」。新分支保留分叉点以前的上下文，原对话留在原处。选中有用的结论，把它带回主会话草稿。

<p align="center">
  <img src="./assets/readme/branch.webp" width="100%" alt="左边保留悬潮移动版的验收结果，右边的分支尝试暗场布光">
</p>

</details>

<details>
<summary><b>03　项目分区、记忆、Skills 和 MCP</b></summary>

按项目分开会话、工作目录和配置。在「记忆」里分开管理全局约定与项目资料。例如，把源码地图每周更新时要统计哪些文件，写进这个项目的记忆。

<p align="center">
  <img src="./assets/readme/memory.webp" width="100%" alt="项目记忆里保存的 Mirage 源码地图更新规则">
</p>

为项目选择 Skills 和 MCP 服务。想查清一条自定义规则的影响，右键项目，选择「禁用全部外部配置」。它跳过外部 Skills、MCP、规则文件和记忆，保留 Mirage 内置能力。可从同一菜单恢复。

<p align="center">
  <img src="./assets/readme/projects.webp" width="100%" alt="项目菜单中的配置 MCP 与 Skills 和禁用全部外部配置">
</p>

</details>

<details>
<summary><b>04　模型渠道、订阅、视觉助手与生图</b></summary>

在「模型配置」接入 API、兼容接口或支持的订阅渠道，选择默认模型，也可以在会话里单独切换。对于适用的非视觉模型，可在「视觉助手」指定一个能看图的模型，按授权处理图片。

<p align="center">
  <img src="./assets/readme/providers.webp" width="100%" alt="新增模型渠道时可选的 API、兼容接口和订阅方式">
</p>

在「生图模型」中单独设置渠道、模型和默认尺寸。可以按比例取最高画质，也可以指定尺寸。可以从文字开始，也可以按顺序给多张参考图做编辑。可用参数取决于接口。生成的图片保存在当前授权目录的 `outputs/images/`。

<p align="center">
  <img src="./assets/readme/image.webp" width="100%" alt="独立生图渠道、默认模型和尺寸菜单">
</p>

</details>

<details>
<summary><b>05　Token 用量、缓存与成本</b></summary>

欢迎页有活跃日历。「Token 用量」可以在今天、近 7 天、近 30 天和全部之间切换，按天查看会话和模型排行。普通输入、输出、缓存读取和缓存写入分开统计。

<p align="center">
  <img src="./assets/readme/calendar.webp" width="100%" alt="30 天用量、缓存命中率、活跃日历和当日模型分布，数据为样例">
</p>

主会话汇总子 Agent 的用量，单独打开子会话可以看它自己的消耗。每个模型可分别设置四类单价，单位为美元 / 百万 Token。当前价格用于重算估值，缺少价格会标为未计价，实际费用以渠道账单为准。

<p align="center">
  <img src="./assets/readme/usage.webp" width="100%" alt="按模型查看示例费用并编辑四类 Token 单价">
</p>

</details>

<details>
<summary><b>06　定时任务、日程、笔记和远程连接</b></summary>

例如，每周一上午九点更新一次源码地图。在「定时任务」里选择时间、项目和具体任务。下图展示设置过程，任务还没启用。

<p align="center">
  <img src="./assets/readme/automation.webp" width="100%" alt="每周一 09:00 更新源码地图的任务草稿，开关关闭">
</p>

「工具」里可以打开 Todo、日程、Obsidian 和定时任务。远程连接支持飞书、Slack、微信和钉钉。按需配置各平台权限，参考 [Slack 接入说明](./docs/slack-bridge.md)。

<p align="center">
  <img src="./assets/readme/tools.webp" width="100%" alt="工具菜单里的 Todo、日程、Obsidian 和定时任务">
</p>

</details>

## 快速开始

仓库提供 mk.126 源码。上面的新版外观与图文批注是开发预览，尚未包含在这个版本里。准备好 Git 和 [Bun](https://bun.sh/) 1.3 或更高版本。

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

<!-- README 1.0.4 · Mirage 0.19.126-mk.126 · UI preview 0.19.132-mk.132 · 2026-12-26 -->
