<p align="center">
  <a href="https://www.bilibili.com/video/BV1sdSJzgEXs/"><img src="./assets/readme/mirage-signature.png" width="100%" alt="Watch the Mirage demo on Bilibili. Mirage 镜花水月, a blue crescent and a white lotus reflected in a lake"></a>
</p>

<p align="center"><b>Mirage is a local-first desktop AI agent.</b><br>Split work across models in one window.</p>

<p align="center"><b><a href="https://github.com/kyoka-shuiyue/mirage/releases/download/0.19.149-mk.149/Mirage-Setup-0.19.149-mk.149.exe">Download for Windows x64</a></b>  ·  <a href="https://github.com/kyoka-shuiyue/mirage/releases/download/0.19.149-mk.149/Mirage-Update-149.mp4">42s update</a>  ·  <a href="./README.md">简体中文</a></p>

<p align="center">
  <img src="./assets/readme/studio-day.webp" width="100%" alt="Mirage in Classic Blue with a lake wallpaper. Below the draft, a 53-week calendar sits beside the model shares for the last seven days.">
</p>

<p align="center">Classic Blue  ·  <a href="./assets/readme/studio-night.webp">Dark</a>  ·  <a href="./assets/readme/mirage-daybreak.png">Wallpaper</a>  ·  <a href="./assets/readme/token-overview.png">Calendar without wallpaper</a>  ·  <a href="./assets/readme/token-breakdown.png">Daily breakdown</a></p>

> The source and the Windows x64 installer are both **0.19.149-mk.149**. The installer is unsigned. See the [release page](https://github.com/kyoka-shuiyue/mirage/releases/tag/0.19.149-mk.149) for its SHA-256.

<p align="center"><a href="#quick-start">Run from source</a>  ·  <a href="#feature-guide">Features</a>  ·  <a href="https://www.bilibili.com/video/BV1sdSJzgEXs/">Full demo</a></p>

## Row 5 was off by ¥135.79

One day in a 31-day ledger had the wrong net amount. In this example, Mirage reopened the exported file, subtracted refunds from receipts for each day and showed the discrepancy in the composer.

<p align="center">
  <img src="./assets/readme/tab-evidence.png" width="100%" alt="Mirage checked 31 rows in day.csv. Row 5 was the only mismatch. The net was ¥135.79 too high.">
</p>

Hover over the gray suggestion or press **F2** to see the evidence. **Tab** fills an editable draft. You decide when to send it. Press **Esc** to dismiss it or just start typing. [Watch the 7-second replay](./assets/readme/tab-preview.gif).

<details>
<summary><b>Try it with the two sample files</b></summary>

[Download the ZIP](https://github.com/kyoka-shuiyue/mirage/releases/download/0.19.149-mk.149/Mirage-example-day-check.zip) and open the extracted `data` folder as a new project. Choose an Agent model and send the prompt below. Keep the Chinese sentence on its own line. It tells the local checker to verify that net equals receipts minus refunds.

> Use source.csv as the reference for day.csv. Check the following rule on every row.
>
> 检查净额等于实收减退款。
>
> Amounts are in units of 10,000 yuan. Leave both files intact. Save all 31 corrected records as checked.csv, reopen that file and verify each row. Report the original discrepancy and the corrected total in yuan.

Row 5 is day 04. The correct net is **¥10,503,717.24**, and the monthly total is **¥320,607,674.14**. Your model may get it right on the first pass and need no follow-up.

In 设置 → 通用设置 → Agent 续接, control Tab suggestions and automatic follow-ups separately. Local review is the default. If you use the lead model or select a separate reviewer, it receives the task, outcome and relevant summaries. This may cost extra. To include excerpts or images, enable 分享成品片段 separately.

</details>

## Fusion · Choose a model for each role

In the Agent composer, select **执行 → Fusion**. Pick a strong lead model to plan and review the work. You can assign a lower-priced model to read files, write code and make revisions. The two agents can use different providers or share the same model.

<p align="center">
  <img src="./assets/readme/fusion-moon-en.png" width="100%" alt="Illustration of the Fusion composer with GPT-6.3 Astra and DeepSeek selected for a request to build a rotating 3D Moon.">
</p>

[Watch Fusion at 00:59](https://www.bilibili.com/video/BV1sdSJzgEXs/?t=59). In the *Lunar Seas* demo, GPT defines what to check and DeepSeek writes the code. On the first attempt, the marker for the Sea of Moscow drifts off center when the Moon turns. GPT sends the issue back to DeepSeek, then checks that the marker stays centered when the view zooms in.

**Whether this saves money depends on both models’ rates, token usage and the number of revisions.** Enter your rates in Token usage to compare estimates by model.

[See the model picker](./assets/readme/fusion-picker.webp) · [Fusion delegation rules](./apps/electron/default-skills/fusion/SKILL.md)

## Lunar Seas · Explore the far side

Watch the craters near the Sea of Tranquility. In this recording of *Lunar Seas*, the camera stays still as the light moves across the surface.

<p align="center">
  <img src="./assets/readme/luna-en.webp" width="100%" alt="Lunar Seas in motion. As the light moves across the Sea of Tranquility, shadows shift along the crater rims.">
</p>

**[Download Lunar Seas (ZIP)](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Lunar-Seas.zip)** · [View the HTML source](./examples/showcase/lunar-seas.html)

Unzip the archive and open `Lunar-Seas.html` in your browser. It runs offline without Mirage or a model account.

- Drag the Moon to see the far side. Move the **Light angle** slider to see shadows change along ridges and crater walls.
- Use the arrows to visit five lunar seas, from the Sea of Tranquility to the Sea of Moscow. Switch between English and Chinese at the top right.
- Choose **Save image** to export the current view and lighting as a **3200 × 2000 PNG**.

Surface maps come from the [NASA SVS CGI Moon Kit](https://science.nasa.gov/svs/cgi-moon-kit/), created by Ernie Wright (USRA) using LRO/LOLA elevation data and LROC WAC imagery (ASU). The [IAU / USGS Gazetteer of Planetary Nomenclature](https://planetarynames.wr.usgs.gov/Feature/3691) provides names and coordinates. The viewer exaggerates slopes and brightens the dark side to show relief. You control the light independently of the Moon’s current phase.

## Mark up a page beside the conversation

Drag a conversation in from the left, or a page or terminal from the right. Open *Lunar Seas* beside the conversation, draw a box around the Moon and add a note like “Change the Sea of Tranquility marker to a thin white ring. Keep it the same size as I zoom.”

<p align="center">
  <img src="./assets/readme/lunar-note.webp" width="100%" alt="Close-up of the development build. A thumbnail of the selected area, an editable note and the Add to draft button sit below the lighting control.">
</p>

A thumbnail next to the note shows the area you selected. Select 看全图 to find the area on the original page. Screenshots stay in local memory. Select 加入草稿 to put the location and suggestion in the chosen agent’s draft. You decide when to send it. 继续修改 includes only notes you’ve added and haven’t marked as done.

[Full split view](./assets/readme/lunar-split.webp) · [Original selection](./assets/readme/lunar-place.webp) · [Light view](./assets/readme/lunar-cream.webp)

[Watch browser notes at 02:09](https://www.bilibili.com/video/BV1sdSJzgEXs/?t=129). Select the Sea of Tranquility, open the thumbnail to see the original selection and hold the comparison button to see the previous marker. The demo keeps the note in a draft and adds the leader line to a local copy.

Resize any of six layouts, double-click a divider to even out the panes or undo a layout change. Saved layouts remember only the arrangement and proportions. Closing a pane leaves its task running.

## When to use Ultra or Persistent

**[Ultra](./apps/electron/default-skills/ultra/SKILL.md) runs independent tasks in parallel.** In the video, two agents count stock at separate sites. The east site reports 41 items first. Open its [detail pane](./assets/readme/ultra-detail.png) while the west site keeps counting. Once both report back, the lead checks the total.

<p align="center">
  <img src="./assets/readme/ultra-progress.png" width="100%" alt="One of two Ultra tasks has returned. The east inventory count is ready while the west check is still running.">
</p>

**[Persistent](./apps/electron/default-skills/persistent/SKILL.md) follows one goal through verification.** With automatic follow-ups on, the agent checked the ledger discrepancy, corrected it and reopened the file. Expand 执行过程 to see both follow-ups, how many rows were checked and why the run ended.

<p align="center">
  <img src="./assets/readme/persistent-progress.png" width="100%" alt="Persistent followed up twice, reopened the exported ledger and checked all 31 records. Mismatches went from one to zero.">
</p>

The lead model can set a **limit of 5 to 20 review rounds** while planning. If it leaves the limit open, the reviewer can set it at the first check. A task can finish in two rounds even with a limit of 20. Mirage stops early if progress stalls or it needs your input. You can pause or stop it at any time. Choose Ultra or Persistent in the reasoning panel. Both work with Fusion and may increase token usage.

## Eight themes and five wallpaper tints

Turn off the wallpaper to choose from [eight independent themes](./assets/readme/palettes.webp). The five light and three dark themes don’t come in pairs. [Vellum](./assets/readme/court.webp) adds a pale yellow glow around the composer. [Carbon](./assets/readme/carbon.webp) puts small points of light on either side.

With wallpaper on, you have [five tints](./assets/readme/bases.webp) to choose from — Sea White, Pine Green, Apricot, Classic Blue and Graphite. Adjust opacity and blur separately. Mirage remembers your theme and your wallpaper tint independently.

[Download the examples (ZIP)](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip), unzip the archive and open `workspaces.html` in your browser. The workspace viewer includes 23 screenshots. Drag the divider to compare themes, or try different tints on three wallpapers.

<details>
<summary><b>Try eight more offline examples, individually or as a ZIP</b></summary>

**[Download eight offline examples (ZIP)](https://github.com/kyoka-shuiyue/mirage/raw/refs/heads/main/examples/showcase/Mirage-examples.zip)**, unzip the archive and open any HTML file. For a single example, follow its link below and select **Download raw file** on GitHub. You don’t need an account or an API key. Use a browser with WebGL 2 for the 3D scenes. *Lunar Seas* is a separate download.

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

</details>

## Feature guide

Expand any section and follow the links to see the original screenshots. The app UI is in Chinese.

<details>
<summary><b>01　Move from Chat to Agent and inspect the work</b></summary>

Discuss the approach in Chat, then use the control under a response to carry the text of the conversation into Agent. Attachments and tool activity stay in Chat. Quick tasks respect your send shortcut. Agent and Chat without a usable model open a draft. Chat with a model selected can send to a new conversation directly. [Switch to Agent](./assets/readme/chat.webp)

The activity log lists progress updates, tool calls and command results in order. It collapses on completion, leaving the answer visible. Expand a file read to check the source, review changes, edit text or preview images, PDFs and Office documents in the side panel. [Activity log](./assets/readme/process.webp)

</details>

<details>
<summary><b>02　Execution, plans, goals and conversation branches</b></summary>

Use 执行 to act, 计划 to plan, 目标 to pin an outcome with a round limit, or Fusion to assign roles. Reasoning levels depend on the model. Ultra and Persistent appear at the end of the slider on some models and as separate controls on others. [Conversation modes](./assets/readme/control.webp)

Use 从此处探索 under a reply to try another approach with the history up to that point. The original stays in place. Bring a useful finding back to the main conversation as a draft. [Branch and original conversation](./assets/readme/branch.webp)

</details>

<details>
<summary><b>03　Projects, memory, Skills and MCP</b></summary>

Keep conversations, working directories and configuration organized by project. Use Memory to separate global preferences from project notes, such as which files to count when updating the source atlas. [Project memory](./assets/readme/memory.webp)

Choose Skills and MCP servers per project. To isolate the effect of a custom rule, right-click a project and disable all external configuration (禁用全部外部配置). This skips external Skills, MCP, instructions and memory while keeping built-in tools. Restore them from the same menu. [Project settings](./assets/readme/projects.webp)

</details>

<details>
<summary><b>04　Providers, subscriptions, vision and image generation</b></summary>

Connect an API, a compatible endpoint or a supported subscription in 模型配置. Choose a default model or switch per conversation. For supported text-only agents, select a separate model in 视觉助手 to inspect authorized images. [Provider menu](./assets/readme/providers.webp)

Choose a provider, model and default size in 生图模型. Use the highest supported quality for an aspect ratio or choose fixed dimensions. Start from text or edit with ordered reference images. Available controls depend on the provider. Results go to `outputs/images/` in the authorized working directory. [Image settings](./assets/readme/image.webp)

</details>

<details>
<summary><b>05　Tokens, cache usage and cost</b></summary>

The home calendar works with or without a wallpaper. It shows up to **53 weeks** and fits fewer weeks in a narrow pane. Each square is one day. Darker squares mean more tokens. On the right, compare model shares over 7 or 30 days.

Pick a day to see its total and the seven-day trend ending on that date. Here, December 25 is selected.

![December 25 selected with 211.2K tokens and a seven-day trend beside the calendar](./assets/readme/token-day.png)

Choose **当日明细** (daily breakdown) for exact counts of input, output, cache reads and cache writes. **完整详情** (full details) opens that day’s rankings by session and model.

![The same day shows 211,236 tokens across four categories, including 130,967 cache reads](./assets/readme/token-breakdown.png)

With the calendar focused, use the arrow keys to move and `Enter` to select. `Page Up` and `Page Down` move 13 weeks at a time. `Esc` returns to model shares.

In Settings, [Token usage](./assets/readme/calendar.webp) covers today, the last 7 or 30 days, or all time.

The parent total includes its workers. Open a worker to see its own usage. Set four rates per model in USD per million tokens. Estimates use current rates. Unpriced usage is marked and excluded from cost totals. Check your provider’s bill for actual charges. [Rates by model](./assets/readme/usage.webp)

</details>

<details>
<summary><b>06　Schedules, notes and messaging integrations</b></summary>

For a weekly source atlas update, set the project, instructions and schedule in 定时任务. The example shows the editor at 9 a.m. on Mondays, with the task still disabled. [Scheduled task draft](./assets/readme/automation.webp)

Open Todo, Calendar, Obsidian and scheduled tasks from 工具. Remote connections include Feishu, Slack, WeChat and DingTalk. Configure permissions for each platform you use. See the [Slack setup guide in Chinese](./docs/slack-bridge.md). [Tools menu](./assets/readme/tools.webp)

</details>

## Quick start

To run Mirage **mk.149** from source, install Git and [Bun](https://bun.sh/) 1.3 or later.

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

The home screen and token calendar were captured in mk.149. The video reuses collaboration and review footage from mk.148, which also appears in the ledger and inventory examples. The app runs locally with synthetic data and scripted model replies. Waits have been shortened. The full demo and some gallery images use builds mk.132–135.

Music in the update video is [Electric Dreams](https://www.scottbuckley.com.au/library/electric-dreams/) by Scott Buckley, licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), edited and mixed for this video.

<!-- README 1.0.9 · Mirage 0.19.149-mk.149 · UI previews mk.149, mk.148, mk.132–135 · 2026-12-31 -->
