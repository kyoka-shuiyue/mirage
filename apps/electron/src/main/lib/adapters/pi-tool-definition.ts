import type { defineTool } from '@earendil-works/pi-coding-agent'

/** 主进程只构造受管工具的声明。完整 Pi 在实际执行查询的独立运行时中加载。 */
export interface PiToolFactory {
  defineTool: typeof defineTool
}

// Pi 的 defineTool 仅为 TypeBox 提供参数推断。把实现锁在其签名上，升级时用真 SDK 对照。
// SDK 的返回类型还与擦除泛型后的工具声明取交集，供异构工具数组使用。
const declareTool = (<T>(definition: T) => definition) as typeof defineTool
export const piToolFactory: PiToolFactory = { defineTool: declareTool }
