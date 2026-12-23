/** 只压缩输入栏的显示名。保留型号开头和变体后缀，选择器仍使用完整名称和 ID。 */
export function compactModelName(name: string): string {
  const label = name.trim()
  if (Array.from(label).length <= 22) return label
  const model = label.replace(/^(?:[\w.@-]+\/)+(?=[^/\s])/u, '')
  const chars = Array.from(model)
  return chars.length <= 22 ? model : `${chars.slice(0, 14).join('')}…${chars.slice(-7).join('')}`
}
