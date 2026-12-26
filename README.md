<p align="center">
  <img src="./assets/readme/mirage.svg" width="100%" alt="Mirage 镜花水月 · 本地优先的桌面 AI Agent">
</p>

<p align="center"><b>简体中文</b> · <a href="./README.en.md">English</a> · <a href="#快速开始">快速开始</a> · <a href="#功能图鉴">功能图鉴</a> · <a href="#动手试试">动手试试</a></p>

**你来选，哪个模型拿主意，哪个模型动手。** Mirage 把对话、项目文件、终端和浏览器放进同一个桌面窗口。让两个模型搭档做一个能拆开的 3D 镜头，再亲手试一次，看它能不能按原样装回去。

## Fusion · 把判断和执行分给两个模型

> 做一个能拆开的 50 mm 镜头。我把光圈调到 ƒ/4，转个角度，再拆开、合上。回来时，角度和光圈都得留着。

<p align="center">
  <img src="./assets/readme/fusion.gif" width="100%" alt="Fusion 分工示例。主模型定验收条件，子 Agent 实现镜头拆解，主模型要求修正光圈重置问题，合拢后再次检查。">
</p>

在 Agent 输入栏点 **执行 → Fusion**，分别选主模型和子 Agent。主模型规划、审核和汇总。子 Agent 写代码，哪里没过就接着改。它们可以来自不同渠道，也可以用同一个模型。

如果实现要反复读文件、改代码，可以让单价较低的模型做这部分工作，把更贵的模型留给关键判断。**到底省了多少，得把返工也算上。** 打开「Token 用量」，按模型查看消耗。设置好单价后，还能看到费用估算。

[下载镜头，自己试一次](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/optics.html) · [看静态流程](./assets/readme/fusion.svg) · [查看分工规则](./apps/electron/default-skills/fusion/SKILL.md)

<details>
<summary><b>看看 Mirage 里怎么选模型、怎么退回修改</b></summary>

打开子 Agent 菜单，选「跟随主模型」，或者指定另一个已配置的模型。

<p align="center">
  <img src="./assets/readme/choose-models.webp" width="100%" alt="Fusion 子 Agent 菜单，包含跟随主模型和跨渠道的模型选项">
</p>

左边是主模型的验收记录，右边是同一个子 Agent 两次交回的结果。这里用一段示例会话说明分工。上面的网页可以离线操作。

<p align="center">
  <img src="./assets/readme/fusion-review.webp" width="100%" alt="两个并排的 Agent 会话。左边检查视角与光圈，右边修复合拢时的光圈重置。">
</p>

</details>

## Persistent · 给一次目标，接着做，直到验完

> 在手机上打开这个壁纸工具。我要能还原画面，换一套颜色，再导出竖屏壁纸。

<p align="center">
  <img src="./assets/readme/persistent.gif" width="100%" alt="叠嶂的手机端实测。还原键从隐藏到可见，点击后山形和颜色复位，再换成霁夜并导出竖图。">
</p>

在思考面板打开 **Persistent**。任务还没完成，又有明确的下一步时，Agent 会接着做。目标达成、遇到阻塞或需要你授权时会停下。中途可以补充要求，也可以暂停或停止。

这次把页面收窄到 390 像素，才发现「还原」藏起来了。修完重新打开，点还原、切到「霁夜」，最后检查导出的 PNG，尺寸是 **1440 × 2560**。

[下载叠嶂，做一张壁纸](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/landscape.html) · [看静态流程](./assets/readme/persistent.svg) · [查看续做规则](./apps/electron/default-skills/persistent/SKILL.md)

<details>
<summary><b>对照修改前后、连续执行记录和模式入口</b></summary>

三个画面都来自同样宽度的浏览器。左边复现旧样式，中间找回了顶部的还原键，右边是导出完成的回执。

<p align="center">
  <img src="./assets/readme/narrow.webp" width="100%" alt="同一手机宽度下的旧版工具栏、修复后的工具栏和竖版 PNG 导出结果">
</p>

<p align="center">
  <img src="./assets/readme/active-goal.webp" width="100%" alt="同一个目标下，依次检查页面、调整工具栏、再次点按和核对尺寸的示例记录">
</p>

<p align="center">
  <img src="./assets/readme/persistent-mode.webp" width="100%" alt="思考面板中 Persistent 的入口、持续推进说明和额外用量提示">
</p>

</details>

## Ultra · 几件独立的事，一起做

镜组结构、光圈交互、手机适配可以分别交给三个子 Agent。主会话等结果回来，再把它们放到同一页验收。下面是三路任务并排打开时的样子。

<p align="center">
  <img src="./assets/readme/parallel.webp" width="100%" alt="三栏分别显示镜组结构、光圈交互和手机适配的任务结果，内容为示例">
</p>

**怎么选？** Fusion 决定谁做什么。事情能拆开并行，用 Ultra。同一个目标还要反复检查，用 Persistent。后两者在思考面板中二选一，都能配合 Fusion 使用，也都可能增加 Token 用量。

## 自由分屏与浏览器验收

从左栏拖入对话，从右栏拖入网页或终端。下面这张图里，左边讨论代码、跑命令，右边打开 Mirage 自己的源码地图。点「定位 Fusion」，就能沿着文件找到实现。

<p align="center">
  <img src="./assets/readme/workspace.webp" width="100%" alt="Mirage 实窗。左上是源码地图的讨论，左下是终端，右侧是可操作的源码地图">
</p>

六种布局都能调整比例，双击分隔线均分，排错了可以撤销。「记住当前布局」只保存排法和比例。收起一个栏位，里面的任务还能继续跑。

**想改哪儿，直接圈出来。** 例如，把「定位 Fusion」换成墨黑底、白字，保留图标。点选元素或框选区域后，批注先进入指定 Agent 的草稿，你确认后再发送。「继续修改」只带上已添加、还没完成的批注。

<p align="center">
  <img src="./assets/readme/compare.gif" width="100%" alt="在应用里框出定位 Fusion 按钮，写批注，按住查看浅色原版，松开看到保留图标的深色新版">
</p>

[下载源码地图](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/atlas.html) · [查看批注编辑器](./assets/readme/annotate.webp) · [查看修改后的页面](./assets/readme/compare.webp)

## 工作台换个颜色，东西都在原位

新版预览里，问候下方直接输入任务。用量留在下面，左边是活跃日历，右边能切换近 7 天和 30 天的模型占比。窗口变窄时，日历缩短，常用数字仍然保留。

<p align="center">
  <img src="./assets/readme/court.webp" width="100%" alt="云笺的米白、米黄普通界面。输入框下方是活跃日历、模型占比和四项统计。">
</p>

打开壁纸，换成自己喜欢的画面。下面的青岚、朱砂和霁夜都出自「叠嶂」。这份预览收录 **6 种普通配色**，以及 **3 张原创壁纸各配 5 种颜色**，每种都能左右拖动比较明暗。

<p align="center">
  <img src="./assets/readme/paper-day.webp" width="100%" alt="青岚壁纸配经典蓝，日光和山脊透过输入框与侧栏">
</p>

[下载工作台对照，拖动看明暗](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/workspaces.html) · [朱砂](./assets/readme/paper-red.webp) · [霁夜](./assets/readme/paper-night.webp) · [青岚原图](./assets/readme/paper-source.webp)

## 动手试试

每个例子都是单独的 HTML，下载后双击就能用。GitHub 如果打开了文件页，点右上角的 **Download raw file**。不需要账号或 API Key，两个 3D 示例需要支持 WebGL 2 的浏览器。

| 下载 | 打开后试一下 |
| --- | --- |
| [栖光庭](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/solarium.html) | 调整时刻和格栅，看影子在庭院里移动。 |
| [50 mm 镜头](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/optics.html) | 把光圈调到 ƒ/4，转动镜头，拆开再合拢。 |
| [叠嶂](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/landscape.html) | 拖动日月，调山形和雾气，导出电脑或手机壁纸。 |
| [Mirage 源码地图](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/atlas.html) | 定位 Fusion，点开三个关键文件。数据取自 [12a8ecd](https://github.com/kyoka-shuiyue/mirage/commit/12a8ecd0525a7d8fbb9c6fe6ed398804c6ed59e6) 的 1,099 个 TypeScript 文件。 |
| [工作台实窗对照](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/workspaces.html) | 换颜色和壁纸，拖动分界线，用方向键微调。 |

> **演示范围**　这个仓库的应用源码是 mk.126。新版首页、壁纸和部分设置来自本机 mk.127 至 mk.129 的实窗预览。四个作品可直接操作，工作台对照使用截图。会话、协作、用量和价格为示例，未调用在线模型。网页操作和原版对照在本机实测，改色由演示脚本完成。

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
  <img src="./assets/readme/process.webp" width="100%" alt="栖光庭演示会话里的日照和格栅检查记录">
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
  <img src="./assets/readme/branch.webp" width="100%" alt="左边保留原来的壁纸方案，右边用分支试一版夜色">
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

本次发布提供源码。准备好 Git 和 [Bun](https://bun.sh/) 1.3 或更高版本。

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

<!-- README 1.0.2 · Mirage 0.19.126-mk.126 · UI preview 0.19.129-mk.129 · 2026-12-26 -->
