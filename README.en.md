<p align="center">
  <img src="./assets/readme/mirage-en.svg" width="100%" alt="Mirage · A local-first desktop AI agent">
</p>

<p align="center"><a href="./README.md">简体中文</a> · <b>English</b> · <a href="#quick-start">Quick&nbsp;start</a> · <a href="#feature-guide">Features</a></p>

**Choose which model makes decisions and which one does the work.** Mirage puts chats, project files, a terminal and a browser in one desktop window. Follow the work across models, open the page they built and point to what needs changing.

## Fusion · Pair two models

Imagine adding a track switcher to an audio preview. **Switching tracks should keep the playhead in place.** The first version starts over. The lead sends it back, the worker fixes it and the lead switches tracks again to check that playback continues.

<p align="center">
  <img src="./assets/readme/fusion-en.gif" width="100%" alt="Example workflow. The lead sets the playback requirement and catches a reset. The worker fixes it and the lead checks again.">
</p>

In the Agent composer, select **执行 → Fusion**. Choose a lead (主模型) to plan, make decisions and review the result. Choose a worker (子 Agent) to implement changes and handle revisions. They can use different providers or share a model.

A lower-priced worker can reduce the cost of implementation. Coordination and revisions also use tokens. Open Token usage (Token 用量) to see the estimated cost by model.

[Static workflow](./assets/readme/fusion-en.svg) · [Delegation rules](./apps/electron/default-skills/fusion/SKILL.md)

<details>
<summary><b>See model selection and a review in Mirage</b></summary>

Set the worker to follow the lead, or pick a different model from the providers you have configured.

<p align="center">
  <img src="./assets/readme/choose-models.webp" width="100%" alt="Worker selector with follow-lead, OpenAI and DeepSeek options">
</p>

In this web design example, the lead reviews the work on the left. The worker hands back both revisions on the right.

<p align="center">
  <img src="./assets/readme/fusion-review.webp" width="100%" alt="Side-by-side review and revision history for a mobile calendar">
</p>

</details>

## Persistent · Follow a goal through to verification

> Open the Echo music calendar. Make the schedule reachable without scrolling at 360 × 570. Open it and check all four shows.

The record pushes the button below the fold. The agent resizes the record and reopens the page at the same size. Once the button is visible, the agent **opens the schedule and checks every show**. Each step follows from that first request.

<p align="center">
  <img src="./assets/readme/persistent-en.gif" width="100%" alt="Example workflow from reproducing a narrow-screen problem to fixing it, reopening the page and checking four shows.">
</p>

Select **Persistent (持久模式)** in the main conversation’s reasoning controls. It uses Ultra’s delegation strategy and continues while it can make progress. It stops at completion, when blocked or when it needs your permission. You can add instructions, pause or stop along the way.

[Static workflow](./assets/readme/persistent-en.svg) · [Continuation rules](./apps/electron/default-skills/persistent/SKILL.md)

<details>
<summary><b>Inspect the mobile result, activity log and Persistent control</b></summary>

The same local page at three points. The button is below the fold, then visible, then the schedule opens with four shows.

<p align="center">
  <img src="./assets/readme/narrow.webp" width="100%" alt="Three browser captures at the same size, before the fix, after the fix and after opening the schedule">
</p>

<p align="center">
  <img src="./assets/readme/active-goal.webp" width="100%" alt="Activity log and verification under a single request">
</p>

<p align="center">
  <img src="./assets/readme/persistent-mode.webp" width="100%" alt="Persistent mode and its token usage warning above the Fusion composer">
</p>

</details>

## Ultra · Run independent tasks in parallel

Designing the homepage, organizing show dates and checking a trailer can happen in parallel. Ultra lets the lead delegate independent tasks to multiple agents, then cross-check their results. Workers cannot delegate another level down.

<p align="center">
  <img src="./assets/readme/parallel.webp" width="100%" alt="Three worker views for the homepage, concert dates and trailer check">
</p>

**Which should I use?** Fusion controls who does the work. Ultra splits independent tasks. Persistent keeps working toward one goal. Choose either Ultra or Persistent in the reasoning controls. Both work with Fusion and may increase token usage.

## Split views and browser review

Drag conversations in from the left, or pages and terminals from the right. Resize panes in six layouts, double-click a divider to equalize them, or undo a change. Saved layouts keep the arrangement and proportions only. Hiding a pane leaves its task running.

<p align="center">
  <img src="./assets/readme/workspace.webp" width="100%" alt="Mirage with the Fusion composer above a terminal and a live calendar preview on the right">
</p>

**Point to the change on the page.** Pick an element or draw a box and ask to turn the schedule button black while keeping the label. Feedback goes into the chosen agent’s draft for you to send. Hold to see the original and release to see the revision. Continue editing picks up only the comments you added that remain unresolved.

<p align="center">
  <img src="./assets/readme/compare.gif" width="100%" alt="In-app comparison. Feedback enters the draft, then the review switches between the original red button and the revised black one.">
</p>

[Annotation editor](./assets/readme/annotate.webp) · [Revised page](./assets/readme/compare.webp)

> **About the demos**　The Fusion and Persistent animations illustrate workflows. The Chinese UI captures come from an isolated Mirage 0.19.126-mk.126 demo. Browser clicks and comparisons were performed locally. A demo script changed the button color. Conversations, usage and prices are examples. No online model was called.

## Feature guide

Expand a section for controls and screenshots. The application UI shown here is in Chinese.

<details>
<summary><b>01　Move from Chat to Agent and inspect the work</b></summary>

Discuss the approach in Chat, then use the control under a response to carry the text of the conversation into Agent. Attachments and tool activity stay in Chat. Quick tasks respect your send shortcut. Agent and Chat without a usable model open a draft. Chat with a model selected can send to a new conversation directly.

<p align="center">
  <img src="./assets/readme/chat.webp" width="100%" alt="Switch to Agent control under a Chat response">
</p>

The activity log lists progress updates, tool calls and command results in order. It collapses on completion, leaving the answer visible. Expand a file read to check the source, review changes, edit text or preview images, PDFs and Office documents in the side panel.

<p align="center">
  <img src="./assets/readme/process.webp" width="100%" alt="Expanded file read with the events CSV and the resulting weekly update">
</p>

</details>

<details>
<summary><b>02　Execution, plans, goals and conversation branches</b></summary>

Use 执行 to act, 计划 to plan, 目标 to pin an outcome with a round limit, or Fusion to assign roles. Reasoning levels depend on the model. Ultra and Persistent appear at the end of the slider on some models and as separate controls on others.

<p align="center">
  <img src="./assets/readme/control.webp" width="100%" alt="Conversation menu with execution, planning, goal and Fusion modes">
</p>

Use 从此处探索 under a reply to try another approach with the history up to that point. The original stays in place. Bring a useful finding back to the main conversation as a draft.

<p align="center">
  <img src="./assets/readme/branch.webp" width="100%" alt="Original plan on the left and a branch exploring how to highlight the next show on the right">
</p>

</details>

<details>
<summary><b>03　Projects, memory, Skills and MCP</b></summary>

Keep conversations, working directories and configuration organized by project. Use Memory to separate global preferences from project notes, such as the weekly schedule update for the calendar.

<p align="center">
  <img src="./assets/readme/memory.webp" width="100%" alt="Global and project memory alongside the calendar update rules">
</p>

Choose Skills and MCP servers per project. To isolate the effect of a custom rule, right-click a project and disable all external configuration (禁用全部外部配置). This skips external Skills, MCP, instructions and memory while keeping built-in tools. Restore them from the same menu.

<p align="center">
  <img src="./assets/readme/projects.webp" width="100%" alt="Project menu with MCP and Skills configuration and the external configuration switch">
</p>

</details>

<details>
<summary><b>04　Providers, subscriptions, vision and image generation</b></summary>

Connect an API, a compatible endpoint or a supported subscription in 模型配置. Choose a default model or switch per conversation. For supported text-only agents, select a separate model in 视觉助手 to inspect authorized images.

<p align="center">
  <img src="./assets/readme/providers.webp" width="100%" alt="API, compatible endpoint and subscription options in the provider menu">
</p>

Choose a provider, model and default size in 生图模型. Use the highest supported quality for an aspect ratio or choose fixed dimensions. Start from text or edit with ordered reference images. Available controls depend on the provider. Results go to `outputs/images/` in the authorized working directory.

<p align="center">
  <img src="./assets/readme/image.webp" width="100%" alt="Dedicated image provider, default model and output dimensions">
</p>

</details>

<details>
<summary><b>05　Tokens, cache usage and cost</b></summary>

The welcome page includes an activity calendar. Token usage offers today, 7-day, 30-day and all-time views, with daily breakdowns by model and session. Input, output, cache reads and cache writes are shown separately.

<p align="center">
  <img src="./assets/readme/calendar.webp" width="100%" alt="Sample 30-day usage, cache hit rate, calendar and daily model totals">
</p>

The parent total includes its workers. Open a worker to see its own usage. Set four rates per model in USD per million tokens. Estimates use current rates. Unpriced usage is marked and excluded from cost totals. Check your provider’s bill for actual charges.

<p align="center">
  <img src="./assets/readme/usage.webp" width="100%" alt="Example cost breakdown and four editable rates for each model">
</p>

</details>

<details>
<summary><b>06　Schedules, notes and messaging integrations</b></summary>

For a weekly calendar update, set the project, instructions and schedule in 定时任务. The example shows the editor at 9 a.m. on Mondays, with the task still disabled.

<p align="center">
  <img src="./assets/readme/automation.webp" width="100%" alt="Draft weekly calendar update for Mondays at 09:00, still disabled">
</p>

Open Todo, Calendar, Obsidian and scheduled tasks from 工具. Remote connections include Feishu, Slack, WeChat and DingTalk. Configure permissions for each platform you use. See the [Slack setup guide in Chinese](./docs/slack-bridge.md).

<p align="center">
  <img src="./assets/readme/tools.webp" width="100%" alt="Tools menu with Todo, Calendar, Obsidian and scheduled tasks">
</p>

</details>

## Quick start

This release provides source code. Install Git and [Bun](https://bun.sh/) 1.3 or later.

```bash
git clone https://github.com/kyoka-shuiyue/mirage.git
cd mirage
bun install --frozen-lockfile
bun run dev
```

1. Select 开始使用 (Get started), then open 设置 → 模型配置 in the lower left. Add a provider and choose a model.
2. Ask a question in Chat, or open Agent and select a project it may work in.
3. To try Fusion, choose 执行 → Fusion, pick a lead and a worker and give them a task with a clear finish line. Reopen the guide from 关于/更新 (About and updates).

## Data and permissions

- Settings, conversations and usage live in `~/.mirage/` for installed builds and `~/.mirage-dev/` for development. Project configuration lives in `.proma/` at the project root. Keep local settings, conversations, credentials and personal wallpapers out of source control.
- Online models receive the content needed for requests through the selected provider. Original and comparison captures for browser annotations stay in local memory and are omitted from feedback.
- Mirage attribution in Git commits and pull requests is off by default. You can enable it in General Settings.

## Development and builds

```bash
bun run typecheck
bun test
bun run electron:build
```

Development and testing focus on Windows. Run `bun run dist:win` from the repository root to package the app. Build configurations are also included for macOS (`bun run dist:mac`) and Linux (`bun run dist:linux`). Outputs go to `apps/electron/out/`. See [Linux notes in Chinese](./docs/linux.md) and the [packaging configuration](./apps/electron/electron-builder.yml).

[Main process and local services](./apps/electron/src/main) · [UI](./apps/electron/src/renderer) · [Built-in Skills](./apps/electron/default-skills) · [Shared types and IPC](./packages/shared) · [Provider adapters](./packages/core)

For compatibility, the internal `@proma/*` packages, `.proma/` project directory and `proma` CLI retain their upstream names. The Kimi Code provider uses the required `Proma/` identifier.

## Credits and license

Mirage is derived from the [Proma community edition](https://github.com/proma-ai/Proma). Thanks to [ErlichLiu](https://github.com/ErlichLiu) and the Proma community for the foundations, including conversations, projects, Skills, MCP, the browser and the terminal. Mirage extends model coordination, long-running tasks, split views, browser review and usage reporting. Visit [Proma](https://proma.cool) for upstream services and support.

Released under the [GNU AGPL-3.0](./LICENSE). The original authors retain the copyright to Proma. Mirage modifications and additions are copyright [kyoka-shuiyue](https://github.com/kyoka-shuiyue). Third-party components retain their respective licenses and notices.

<!-- README 1.0.1 · Mirage 0.19.126-mk.126 · 2026-12-23 -->
