<p align="center">
  <img src="./assets/readme/mirage-en.svg" width="100%" alt="Mirage · A local-first desktop AI agent">
</p>

<p align="center"><a href="./README.md">简体中文</a> · <b>English</b> · <a href="#quick-start">Quick&nbsp;start</a> · <a href="#feature-guide">Features</a> · <a href="#try-the-examples">Try the examples</a> · <a href="https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip">Download examples (ZIP)</a></p>

**Choose one model to plan and review, and another to build.** Mirage is a local-first desktop AI agent. Conversations, project files, a terminal and a browser share one window. Try the 3D watch movement below to see how two models can work together.

> The source here is **mk.126**. The screenshots show the **mk.132 development preview** with example conversations and assignments. [Try the interactive examples](#try-the-examples)

## Fusion · Choose a lead and a worker

> Make a watch movement I can take apart layer by layer. I chose white gold and rotated it to −41°. Keep both settings when I put it back together.

<p align="center">
  <img src="./assets/readme/fusion-en.gif" width="100%" alt="The lead sets the acceptance criteria. The worker builds a five-layer exploded view. After reassembly the lead checks the white gold finish and the −41° angle.">
</p>

Open **执行 → Fusion** in the Agent composer. Choose a lead model to plan and review the work, and a worker to implement it. In this example, reassembling the watch brings back the rose gold finish. The lead flags the mismatch, the worker fixes it and the lead checks again.

For repeated file reads and edits, you can use a lower-priced worker and reserve a stronger model for key decisions. In Token usage, enter your prices to estimate costs by model. **Include revisions when comparing costs.**

[Watch movement file](./examples/showcase/calibre.html) · [Static workflow](./assets/readme/fusion-en.svg) · [Delegation rules](./apps/electron/default-skills/fusion/SKILL.md)

<details>
<summary><b>Choose a worker and inspect the review conversation</b></summary>

The worker can follow the lead model or use a different model you have configured, including one from another provider.

<p align="center">
  <img src="./assets/readme/choose-models.webp" width="100%" alt="Fusion worker menu with an option to follow the lead or select another provider">
</p>

On the left, the lead checks the result. On the right, the same worker returns two revisions. The conversation illustrates the roles. You can try the watch yourself offline.

<p align="center">
  <img src="./assets/readme/fusion-review.webp" width="100%" alt="The lead asks to keep the angle and finish, and the worker fixes a finish reset during reassembly.">
</p>

</details>

## Persistent · Follow one goal through several checks

> Get the Suspended Tide installation ready for mobile. Check the full view, change the lighting from dark to daylight, then export a portrait poster.

<p align="center">
  <img src="./assets/readme/persistent-en.gif" width="100%" alt="In a phone-sized browser, return to the full view, select daylight, save a portrait PNG and verify its dimensions.">
</p>

Turn on **Persistent** in the reasoning control. When work remains and there is a clear next step, the agent continues. It stops when it reaches the goal, hits a blocker or needs your permission. You can add instructions, pause or stop along the way.

At a width of 390 pixels, we moved from the side gallery to the full view, changed the lighting and opened the export preview. We then checked the downloaded file. It was a **1440 × 2560 portrait PNG**.

[Suspended Tide file](./examples/showcase/loom.html) · [Static workflow](./assets/readme/persistent-en.svg) · [Continuation rules](./apps/electron/default-skills/persistent/SKILL.md)

<details>
<summary><b>See the mobile controls, the activity log and the Persistent setting</b></summary>

From left to right, the installation, the daylight controls and the saved poster at the same phone width. The sample conversation illustrates how the agent could fix an obscured control, retest it and continue with the export.

<p align="center">
  <img src="./assets/readme/narrow.webp" width="100%" alt="Suspended Tide in a phone viewport, its lighting controls and a successful 1440 × 2560 export">
</p>

<p align="center">
  <img src="./assets/readme/active-goal.webp" width="100%" alt="An example log follows one goal through checking a control, revisiting the page, changing the lighting and verifying poster dimensions.">
</p>

<p align="center">
  <img src="./assets/readme/persistent-mode.webp" width="100%" alt="Persistent control with a note about continuation and extra usage">
</p>

</details>

## Ultra · Run independent tasks in parallel

One agent handles the five layers of the movement, another switches the case between rose and white gold, and a third checks the phone layout. The lead brings their work together and tests the complete page.

<p align="center">
  <img src="./assets/readme/parallel.webp" width="100%" alt="Three example conversations show work on the exploded view, case materials and phone layout.">
</p>

**Which mode fits?** Fusion assigns roles. Ultra runs independent work in parallel. Persistent carries a single goal through repeated checks. Pick either Ultra or Persistent in the reasoning control. Both can work with Fusion and both may increase token usage.

## Split views and browser review

Drag a conversation in from the left, or a web page or terminal from the right. Here the conversation and terminal sit beside a map of the Mirage source tree. Click 定位 Fusion to locate the files behind the feature.

<p align="center">
  <img src="./assets/readme/workspace.webp" width="100%" alt="Mirage with a conversation and terminal on the left and the interactive source map on the right">
</p>

Resize any of the six layouts, double-click a divider for equal panes or undo a layout change. A saved layout remembers the arrangement and proportions. Closing a pane leaves its task running.

**Change your mind without selecting the area again.** Draw a box around 定位 Fusion and ask for a dark background, white type and the original icon. To add “Keep the button size,” use 看全图 to check the original location, edit the note and add it to the draft again. If you haven’t manually changed that passage, Mirage updates it in place.

<p align="center">
  <img src="./assets/readme/compare-en.gif" width="100%" alt="Select the Fusion button, see it outlined in the original page, revise its note, then hold to compare the old and new styles.">
</p>

Select an element or draw a region to capture a reference. The screenshots stay in local memory. The text goes to the chosen agent’s draft for you to review and send. 继续修改 includes only notes you have already added and haven’t marked as done.

[Source map file](./examples/showcase/atlas.html) · [Note editor](./assets/readme/annotate.webp) · [Original location](./assets/readme/location.webp) · [Updated draft](./assets/readme/draft.webp) · [Result](./assets/readme/compare.webp)

## Workspace · Eight themes and five wallpaper tints

**With wallpaper off, pick a complete theme.** Vellum puts a soft yellow glow around the composer on an ivory surface. Carbon places small points of light on either side of a dark composer. Each of the five light and three dark themes has its own colors and texture.

<p align="center">
  <img src="./assets/readme/court.webp" width="100%" alt="The light Vellum workspace with the activity calendar, model breakdown and four figures below the composer">
</p>

<p align="center">
  <img src="./assets/readme/palettes.webp" width="100%" alt="Eight themes. Tide, Tidal Blue, Crystal, Vellum, Clay, Pine, Obsidian and Carbon.">
</p>

Start a task under the greeting. Select a day on the heatmap or switch the model breakdown between 7 and 30 days. In narrow windows, the calendar shortens to keep the key numbers visible.

**With wallpaper on, choose a tint.** Preview Sea White, Pine Green, Apricot, Classic Blue and Graphite on your own image. Adjust opacity and blur separately. Switch off the wallpaper to return to your theme. Turn it on again to restore your last tint.

<p align="center">
  <img src="./assets/readme/paper-day.webp" width="100%" alt="Daybreak behind the blue desktop interface, with a translucent composer and sidebar">
</p>

<details>
<summary><b>Compare tints on one wallpaper or see two dark themes</b></summary>

<p align="center">
  <img src="./assets/readme/bases.webp" width="100%" alt="Five tint previews on the Daybreak image with opacity and blur presets below">
</p>

[Carbon](./assets/readme/carbon.webp) · [Obsidian](./assets/readme/obsidian.webp) · [Cinnabar with Apricot](./assets/readme/paper-red.webp) · [Moonrise with Graphite](./assets/readme/paper-night.webp) · [Original Daybreak art](./assets/readme/paper-source.webp)

</details>

The [workspace viewer](./examples/showcase/workspaces.html) contains 23 screenshots. Drag the divider to compare eight themes, or try five tints on each of three original wallpapers made with the landscape editor. Choose English in the viewer to switch its controls.

## Try the examples

**[Download eight offline examples (ZIP)](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip)**, unzip the archive and open any HTML file. To get just one, follow its link below and click **Download raw file** in GitHub. You don’t need an account or an API key. Use a browser with WebGL 2 for the 3D scenes.

<p align="center">
  <img src="./assets/readme/glacier.webp" width="100%" alt="A flight over a simulated glacier with contour lines, route markers and an elevation profile">
</p>

| Individual file | Try this |
| --- | --- |
| [Watch movement](./examples/showcase/calibre.html) | Select white gold, rotate the watch, then choose 分层拆解 and 复原. Check the angle and finish. |
| [Suspended Tide](./examples/showcase/loom.html) | Return to the full view, choose daylight and export a portrait poster. |
| [Glacier survey](./examples/showcase/glacier.html) | Scrub the elevation profile, toggle contours and follow the simulated flight path. |
| [Courtyard](./examples/showcase/solarium.html) | Change the time and louver opening to move the shadows. |
| [50 mm lens](./examples/showcase/optics.html) | Set ƒ/4, rotate the lens and slide its elements apart and back together. |
| [Landscape editor](./examples/showcase/landscape.html) | Move the sun or moon, adjust ridges and mist, and export a desktop or phone wallpaper. |
| [Mirage source map](./examples/showcase/atlas.html) | Locate Fusion and open its three landmarks. The map covers 1,099 TypeScript files from [12a8ecd](https://github.com/kyoka-shuiyue/mirage/commit/12a8ecd0525a7d8fbb9c6fe6ed398804c6ed59e6). |
| [Workspace viewer](./examples/showcase/workspaces.html) | Switch themes or wallpapers, drag the divider and zoom in on the heatmap and composer. |

> **About the demos**　The application source is mk.126. The app screenshots show the local mk.132 development preview, including the new appearance settings and visual notes. Seven web projects are interactive. The workspace viewer compares screenshots. Conversations, assignments, usage and costs are offline examples. No online model was called. We tested the browser actions and poster export locally and used a script to change the button color.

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
  <img src="./assets/readme/process.webp" width="100%" alt="Tool calls, progress and the final answer in the glacier flight example">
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
  <img src="./assets/readme/branch.webp" width="100%" alt="The original Suspended Tide mobile check on the left and a branch exploring darker lighting on the right">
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

This repository contains mk.126 source code. The new themes and visual annotations are still in development. Install Git and [Bun](https://bun.sh/) 1.3 or later.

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

<!-- README 1.0.4 · Mirage 0.19.126-mk.126 · UI preview 0.19.132-mk.132 · 2026-12-26 -->
