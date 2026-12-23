/** 开发版各窗口与 Vite 共用同一个本机端口；正式版始终走打包文件。 */
export function getDevServerPort(raw = process.env.PROMA_DEV_SERVER_PORT): number {
  if (raw === undefined) return 5173
  if (!/^\d{1,5}$/.test(raw)) throw new Error('开发服务器端口必须是有效数字')
  const port = Number(raw)
  if (port < 1024 || port > 65535) throw new Error('开发服务器端口必须在 1024 到 65535 之间')
  return port
}

export function getDevServerOrigin(raw = process.env.PROMA_DEV_SERVER_PORT): string {
  return `http://127.0.0.1:${getDevServerPort(raw)}`
}
