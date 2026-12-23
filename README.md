<p align="center">
  <img src="./assets/readme/mirage.svg" width="100%" alt="Mirage 镜花水月 · 本地优先的桌面 AI Agent">
</p>

<p align="center"><b>简体中文</b> · <a href="./README.en.md">English</a> · <a href="#快速开始">快速开始</a> · <a href="#功能图鉴">功能图鉴</a></p>

**你来选，哪个模型拿主意，哪个模型动手。** Mirage 把对话、项目文件、终端和浏览器放进同一个窗口。打开模型做好的页面，框出有问题的地方，修改意见就能带回对话。

## Fusion · 让两个模型搭档

给试听页加个切歌按钮，要求**切换时保留播放进度**。第一版能切歌，却从头播放。主模型按约定退回，执行模型修好后，主模型再切一次，确认进度还在往前走。

<p align="center">
  <img src="./assets/readme/fusion.gif" width="100%" alt="Fusion 分工示意。主模型制定标准，执行模型实现，主模型发现切歌归零，退回修改后复验通过。">
</p>

在 Agent 输入栏打开 **执行 → Fusion**，分别选择「主模型」和「子 Agent」。主模型负责规划、取舍和验收，子 Agent 负责实现与返工。两者可以跨供应商，也可以使用同一个模型。

想控制费用，可以让单价更低的模型承担大量实现工作，再由更擅长判断的模型把关。「Token 用量」按模型列出用量和估算费用，协作和返工也算在内。

[查看静态流程图](./assets/readme/fusion.svg) · [查看分工规则](./apps/electron/default-skills/fusion/SKILL.md)

<details>
<summary><b>在 Mirage 里选模型、看返工记录</b></summary>

打开子 Agent 列表，可以跟随主模型，也可以换成另一个已配置的模型。

<p align="center">
  <img src="./assets/readme/choose-models.webp" width="100%" alt="子 Agent 模型菜单中的跟随主模型、OpenAI 和 DeepSeek 选项">
</p>

再看一个网页例子。左边是主模型的验收记录，右边是同一位执行者两次交回的结果。

<p align="center">
  <img src="./assets/readme/fusion-review.webp" width="100%" alt="窄屏日历的主会话验收与子会话返工记录并排展示">
</p>

</details>

## Persistent · 一个目标，连续做下去

> 打开「回响音乐日历」，让我在 360 × 570 的手机首屏就能点进日程。点进去以后，核对四场演出。

检查时发现，唱片把按钮挤出了首屏。Agent 调整唱片尺寸，再用同样的窗口打开页面。按钮出现了，它接着**点进日程，逐场核对**。一个请求就能串起这几轮操作，不用每做完一步都说「继续」。

<p align="center">
  <img src="./assets/readme/persistent.gif" width="100%" alt="Persistent 连续推进示意。从复现窄屏问题、修改、复查，到点击日程并核对四场演出。">
</p>

在主会话的思考面板选择 **Persistent · 持久模式**。它沿用 Ultra 的协作方式，有进展就接着做。目标完成、无法继续推进或需要你授权时会停下。你也可以中途补充要求、暂停或停止。

[查看静态流程图](./assets/readme/persistent.svg) · [查看续做规则](./apps/electron/default-skills/persistent/SKILL.md)

<details>
<summary><b>查看按钮位置、执行过程和持久模式入口</b></summary>

把同一个样例放回浏览器，左图的按钮在屏幕外，中图可以直接点，右图是点击后打开的四场演出。

<p align="center">
  <img src="./assets/readme/narrow.webp" width="100%" alt="同一尺寸下的修改前、修改后、点击日程后三个实测网页画面">
</p>

<p align="center">
  <img src="./assets/readme/active-goal.webp" width="100%" alt="同一条用户请求下展开的操作记录与检查结果">
</p>

<p align="center">
  <img src="./assets/readme/persistent-mode.webp" width="100%" alt="Fusion 输入框上方的 Persistent 持久模式入口和额外用量提示">
</p>

</details>

## Ultra · 让几件事同时开工

做一份音乐日历，首页设计、演出排期和预告片核对可以同时进行。Ultra 让主 Agent 按需派出多个子 Agent，收回结果后交叉核对。子 Agent 只执行自己这一层任务。

<p align="center">
  <img src="./assets/readme/parallel.webp" width="100%" alt="三栏并排显示首页制作、演出排期、预告片核对三个子任务的结果">
</p>

**怎么选？** Fusion 决定谁来做。Ultra 适合把独立任务分开做，Persistent 适合围绕同一目标持续推进。后两者在思考面板中二选一，都能配合 Fusion 使用，也都可能增加 Token 用量。

## 自由分屏与浏览器验收

从左栏拖入会话，从右栏拖入网页或终端。六种布局都能调整比例，双击分隔线均分，排错了可以撤销。「记住当前布局」只保存排法和比例。收起一个栏位，里面的任务还能继续跑。

<p align="center">
  <img src="./assets/readme/workspace.webp" width="100%" alt="Mirage 真实界面，左上是 Fusion 输入框，左下是终端，右侧为回响音乐日历预览">
</p>

**直接在网页上说要改哪里。** 点选元素或框选区域，写下「把日程按钮换成黑色，文字保持不变」。批注先进入指定 Agent 的草稿，由你确认发送。对照时按住看原版，松开看新版。「继续修改」只带上已添加、还没完成的批注。

<p align="center">
  <img src="./assets/readme/compare.gif" width="100%" alt="应用内对照演示。批注进入草稿，在原版红色按钮和当前黑色按钮之间切换。">
</p>

[查看批注编辑器](./assets/readme/annotate.webp) · [查看修改后的页面](./assets/readme/compare.webp)

> **关于演示**　Fusion 与 Persistent 动图是流程示意。界面截自 Mirage 0.19.126-mk.126 的独立演示环境。网页点击和原版对照在本机操作，按钮颜色由演示脚本修改。对话、用量和价格均为样例，未调用在线模型。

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
  <img src="./assets/readme/process.webp" width="100%" alt="展开周报的执行过程，核对读入的演出排期 CSV 和周报正文">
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
  <img src="./assets/readme/branch.webp" width="100%" alt="左侧保留原方案，右侧单独探索如何突出下一场演出">
</p>

</details>

<details>
<summary><b>03　项目分区、记忆、Skills 和 MCP</b></summary>

按项目分开会话、工作目录和配置。在「记忆」里分开管理全局约定与项目资料。比如，只在音乐日历项目里写下每周更新排期的规则。

<p align="center">
  <img src="./assets/readme/memory.webp" width="100%" alt="全局和项目记忆列表及本项目的更新规则">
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

例如，每周一上午九点整理演出日历。在「定时任务」里选择时间、项目和具体任务。下图展示设置过程，任务还没启用。

<p align="center">
  <img src="./assets/readme/automation.webp" width="100%" alt="每周一 09:00 的演出日历任务草稿，开关关闭">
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

<!-- README 1.0.1 · Mirage 0.19.126-mk.126 · 2026-12-23 -->
