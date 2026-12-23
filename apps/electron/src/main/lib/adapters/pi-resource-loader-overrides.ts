/**
 * Mirage-managed Pi mode deliberately opts out of Pi's ambient local resources.
 *
 * Mirage supplies the system prompt, Skills and product tools explicitly. Do not
 * let a user project's ancestor context files, extensions, or APPEND_SYSTEM.md
 * silently alter that managed runtime. Inline extension factories remain
 * available: Pi loads them independently of `noExtensions`.
 */
export interface PromaProjectInstructionFile {
  path: string
  content: string
}

export function createPromaManagedResourceLoaderOptions() {
  return {
    noContextFiles: true,
    noExtensions: true,
    // Mirage 已有 MCP 与工具路由，不让 SDK 的同类入口重复注册。
    disabledBuiltinExtensions: ['mcp', 'codemode'],
    noSkills: true,
    // An explicit empty source prevents Pi from discovering APPEND_SYSTEM.md.
    appendSystemPrompt: [],
  }
}

/**
 * Pi still owns the final <project_context> formatting. Mirage supplies this override only after validating explicit Mirage-managed
 * workspace paths and user-authorized project paths, so no ambient context-file
 * discovery is re-enabled.
 */
export function createPromaProjectInstructionFilesOverride(files: PromaProjectInstructionFile[]) {
  const agentsFiles = files.map(({ path, content }) => ({ path, content }))
  return () => ({ agentsFiles })
}


/**
 * 全局规则排在工作区与项目规则之前。
 *
 * 顺序即呈现顺序：跨宿主通用的全局规则先入上下文，再是该工作区的，最后是仓库自己的项目地图。
 */
export function combinePromaInstructionFiles(
  globalFile: PromaProjectInstructionFile | undefined,
  workspaceFile: PromaProjectInstructionFile | undefined,
  projectFiles: PromaProjectInstructionFile[],
): PromaProjectInstructionFile[] {
  return [globalFile, workspaceFile, ...projectFiles].filter(
    (file): file is PromaProjectInstructionFile => file !== undefined,
  )
}
