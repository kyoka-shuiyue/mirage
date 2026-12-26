<p align="center">
  <img src="./assets/readme/mirage-en.svg" width="100%" alt="Mirage · A local-first desktop AI agent">
</p>

<p align="center"><a href="./README.md">简体中文</a> · <b>English</b> · <a href="#quick-start">Quick&nbsp;start</a> · <a href="#feature-guide">Features</a> · <a href="#try-the-examples">Try the examples</a></p>

**You choose which model makes decisions and which one does the work.** Mirage brings conversations, project files, a terminal and a browser into one desktop window. Pair two models to build an interactive lens, then take it apart yourself and see what happens when it goes back together.

## Fusion · Choose a lead and a worker

> Build a 50 mm lens I can take apart. I want to set the aperture to ƒ/4, rotate the lens, slide the elements apart and bring them back together. Keep both the angle and the aperture.

<p align="center">
  <img src="./assets/readme/fusion-en.gif" width="100%" alt="Fusion example. The lead defines a test, the worker implements the lens, and the lead requests a fix and checks the aperture again.">
</p>

In the Agent composer, open **执行 → Fusion**. Pick a lead model to plan, review and summarize. Pick a worker to implement the changes and handle revisions. The models can come from different providers. You can also use the same model for both roles.

For work that involves many file reads and edits, you can choose a lower-priced worker and reserve a more expensive model for key decisions. **Include revisions when you compare costs.** The Token usage view breaks down usage by model and estimates cost using the prices you enter.

[Download the lens](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/optics.html) · [Static workflow](./assets/readme/fusion-en.svg) · [Delegation rules](./apps/electron/default-skills/fusion/SKILL.md)

<details>
<summary><b>Choose a worker and inspect the review conversation</b></summary>

The worker can follow the lead model or use a different model you have configured.

<p align="center">
  <img src="./assets/readme/choose-models.webp" width="100%" alt="Fusion worker menu with an option to follow the lead or select another provider">
</p>

The lead reviews the work on the left. The same worker returns a revised version on the right. The conversation illustrates the roles. The lens itself runs offline.

<p align="center">
  <img src="./assets/readme/fusion-review.webp" width="100%" alt="The lead checks the lens angle and aperture while the worker fixes a reset on reassembly">
</p>

</details>

## Persistent · Follow one goal through to verification

> Open the wallpaper editor on a phone. I need to reset the scene, change the palette and export a portrait wallpaper.

<p align="center">
  <img src="./assets/readme/persistent-en.gif" width="100%" alt="Mobile test. Restore the missing Reset control, click it, switch to a night palette and export a portrait wallpaper.">
</p>

Turn on **Persistent** in the reasoning control. When work remains and there is a clear next step, the agent continues. It stops when it reaches the goal, hits a blocker or needs your permission. You can add instructions, pause or stop along the way.

At 390 pixels wide, the Reset control disappeared. We adjusted the toolbar, reloaded the page, clicked Reset, selected the night palette and checked the exported PNG. It measured **1440 × 2560**.

[Download the wallpaper editor](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/landscape.html) · [Static workflow](./assets/readme/persistent-en.svg) · [Continuation rules](./apps/electron/default-skills/persistent/SKILL.md)

<details>
<summary><b>Compare the toolbar, the activity log and the Persistent control</b></summary>

All three captures use the same viewport. The first reproduces the earlier layout. The second brings back Reset. The last shows a successful export.

<p align="center">
  <img src="./assets/readme/narrow.webp" width="100%" alt="Old and revised toolbars and a successful portrait PNG export at the same width">
</p>

<p align="center">
  <img src="./assets/readme/active-goal.webp" width="100%" alt="Sample progress log for one goal, from opening the page through checking the exported size">
</p>

<p align="center">
  <img src="./assets/readme/persistent-mode.webp" width="100%" alt="Persistent control with a note about continuation and extra usage">
</p>

</details>

## Ultra · Run independent tasks in parallel

One agent can work on the lens assembly, another on the aperture and a third on the mobile layout. The lead collects their results and checks the complete page. Here are the three tasks side by side.

<p align="center">
  <img src="./assets/readme/parallel.webp" width="100%" alt="Three example conversations covering lens elements, aperture controls and the mobile layout">
</p>

**Which mode fits?** Fusion assigns roles. Ultra runs independent work in parallel. Persistent carries a single goal through repeated checks. Pick either Ultra or Persistent in the reasoning control. Both can work with Fusion and both may increase token usage.

## Split views and browser review

Drag a conversation in from the left, or a web page or terminal from the right. Here the conversation and terminal sit beside a map of the Mirage source tree. Click 定位 Fusion to locate the files behind the feature.

<p align="center">
  <img src="./assets/readme/workspace.webp" width="100%" alt="Mirage with a conversation and terminal on the left and the interactive source map on the right">
</p>

Resize any of the six layouts, double-click a divider for equal panes or undo a layout change. A saved layout remembers the arrangement and proportions. Closing a pane leaves its task running.

**Point to what needs to change.** Select an element or draw a box around it. Ask for a dark background, white text and the same location icon. The note goes into the selected agent's draft for you to review and send. Continue editing includes only the annotations you added that are still open.

<p align="center">
  <img src="./assets/readme/compare-en.gif" width="100%" alt="Select the Fusion locator button, write a note, hold to see the original and release to see the dark edit">
</p>

[Download the source map](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/atlas.html) · [See the annotation editor](./assets/readme/annotate.webp) · [See the edited page](./assets/readme/compare.webp)

## Switch palettes without moving your workspace

In this preview the composer sits directly below the greeting. Usage stays underneath. An activity calendar sits beside a model breakdown for the last 7 or 30 days. In a narrow pane the calendar shortens and the key numbers stay available.

<p align="center">
  <img src="./assets/readme/court.webp" width="100%" alt="The light Vellum workspace with the activity calendar, model breakdown and four figures below the composer">
</p>

The three wallpapers below came from the landscape editor. Try **six plain palettes** and **five color choices for each of three wallpapers**. Drag the divider to compare light and dark views.

<p align="center">
  <img src="./assets/readme/paper-day.webp" width="100%" alt="Daybreak behind the blue desktop interface, with a translucent composer and sidebar">
</p>

[Download the interactive workspace preview](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/workspaces.html) · [Cinnabar](./assets/readme/paper-red.webp) · [Moonrise](./assets/readme/paper-night.webp) · [Daybreak image](./assets/readme/paper-source.webp)

## Try the examples

Download a single HTML file and open it in your browser. If GitHub shows the file page, use **Download raw file** at the top right. All five work offline without an account or API key. The two 3D examples require WebGL 2.

| Download | Try this |
| --- | --- |
| [Courtyard](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/solarium.html) | Change the time and louver opening to move the shadows. |
| [50 mm lens](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/optics.html) | Set ƒ/4, rotate the lens and slide its elements apart and back together. |
| [Landscape editor](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/landscape.html) | Move the sun or moon, adjust ridges and mist, and export a desktop or phone wallpaper. |
| [Mirage source map](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/atlas.html) | Locate Fusion and open its three landmarks. The map covers 1,099 TypeScript files from [12a8ecd](https://github.com/kyoka-shuiyue/mirage/commit/12a8ecd0525a7d8fbb9c6fe6ed398804c6ed59e6). |
| [Workspace preview](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/workspaces.html) | Change colors and wallpapers, drag the divider or fine-tune it with the arrow keys. |

> **About the demos**　The application source here is mk.126. The refreshed home screen, wallpaper views and some settings were captured in local builds mk.127 through mk.129. Four examples are working web pages. The workspace comparison uses screenshots. Conversations, delegation, usage and prices are sample data. No online model was called for these demos. The browser interactions and comparison were tested locally using a scripted color change.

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
  <img src="./assets/readme/process.webp" width="100%" alt="The courtyard example, with a log of the daylight and louver checks">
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
  <img src="./assets/readme/branch.webp" width="100%" alt="The wallpaper project on the left and an alternate night palette in the branch on the right">
</p>

</details>

<details>
<summary><b>03　Projects, memory, Skills and MCP</b></summary>

Keep conversations, working directories and configuration organized by project. Use Memory to separate global preferences from project notes, such as which files to count when updating the source atlas.

<p align="center">
  <img src="./assets/readme/memory.webp" width="100%" alt="Project notes for updating the source atlas">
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

For a weekly source atlas update, set the project, instructions and schedule in 定时任务. The example shows the editor at 9 a.m. on Mondays, with the task still disabled.

<p align="center">
  <img src="./assets/readme/automation.webp" width="100%" alt="A weekly source atlas update scheduled for Monday at 09:00, shown as a disabled draft">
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

<!-- README 1.0.2 · Mirage 0.19.126-mk.126 · UI preview 0.19.129-mk.129 · 2026-12-26 -->
