---
name: agent-collaboration
description: Mirage 协作工具的分工、等待和返工。用于并行调查、独立复核、分模块实现及用户指定的多 Agent 工作。
group: mirage
version: "1.2.4"
---

# Mirage 子 Agent 协作

遵守当前模式和用户的权限。普通模式直接完成短查询。固定顺序的步骤复用已有工作流或在同一任务内推进。Ultra 可把实现或独立验证交给子 Agent，Fusion 的实际制作与修复一律由所选执行者承担。子会话只做分配的任务，不能再次委派。

## 派发

使用当前可用的 `mcp__collaboration__` 工具。只能通过这些工具管理协作会话，不用脚本或修改配置文件模拟委派。

- `delegate_agent` 分配一个目标。多个独立任务用 `delegate_agents`，共享材料放在 `sharedContext`。每项写清输入、可改文件或只读边界、依赖、交付物和通过条件。子会话看不到完整对话，把影响执行的用户纠偏和约束一起传入。多人同时工作时，划分互不重叠的写入范围，不覆盖他人修改。并发数依实际需要决定，每个父会话最多 50 个运行中的子任务。
- 验证有争议的结论时，把原始材料、待检验问题和限制交给独立审查者，不暗示答案。方向未定时可并行探索不同方法，按相同条件比较。审查与探索默认只读。
- 省略模型参数使用会话选择。Fusion 遵从用户选定的执行模型。其他模式需要指定型号时先查 `list_available_agent_models`，跨渠道同时给 channelId 和 modelId。会话已开启 Ultra 或 Persistent 时，子任务固定请求 max，再按实际能力归一化。其他模式保留显式 thinkingLevel，或用 `set_delegation_thinking_level` 修改后续轮次。

## 收取与返工

启动只表示已派发。保存成功项的 delegationId，批量结果有 failures 时只补失败项。还有独立工作就先做，否则立即等待。

1. 用 `wait_for_delegations` 传全部 ID 和 mode=all。用户明确只要部分结果时才选 mode=any 与 minCompleted。`list_delegations` 查状态，`get_delegation_results` 按 ID 取结果。
2. completed 只代表等到了终态。看 allSucceeded、succeededCount，再查各项 status、resultSummary、error 和 pendingBlockedEvents。运行中或超时就查进度再等，受阻先处理条件，权限交给用户确认。
3. 对照实际产物验收。workEvidence 只描述工具行为。优先查未回读文件 unreadFiles、未复验失败 unresolvedChecks 和只有局部测试的模块 focusedOnly。把最短复现、实测差异和通过条件交给 `continue_delegation`，只查这次新增的结果。重复、方向已变或用户叫停的任务用 `stop_delegation` 或 `stop_delegations`。汇报核实过的结果与缺口。
