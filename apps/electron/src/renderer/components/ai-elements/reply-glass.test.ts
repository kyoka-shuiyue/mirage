import { describe, expect, test } from 'bun:test'
import { replyGlassPath } from './reply-glass'

const view = { left: 240, top: 80, width: 600, height: 400 }
const line = (x: number, y: number, width: number) => ({ left: view.left + x, top: view.top + y, width, height: 18 })

describe('壁纸下的回复遮罩', () => {
  test('长文换行时保留短行尾部的空白，分屏坐标相对各自的视口', () => {
    const rows = [line(24, 16, 550), line(24, 44, 80)]
    expect(replyGlassPath(rows, view)).toBe('M17 14H581v22H17ZM17 42H111v22H17Z')
    expect(replyGlassPath(rows, { ...view, left: 1000 })).toBe('')
  })

  test('大段历史只取视口附近的行，滚动的上下缓冲区也能绘制', () => {
    const history = [-300, -100, 80, 500, 900].map(y => line(20, y, 40))
    expect(replyGlassPath(history, view)).toBe(replyGlassPath(history.slice(1, 4), view))
    expect(replyGlassPath(history, view).match(/M/g)).toHaveLength(3)
  })

  test('忽略空行和不可见内容，横向溢出限制在本栏', () => {
    expect(replyGlassPath([], view)).toBe('')
    expect(replyGlassPath([line(0, 30, 0), line(-60, 0, 40), line(605, 0, 2)], view)).toBe('')
    expect(replyGlassPath([line(-45, 32, 900)], view)).toBe('M-7 30H607v22H-7Z')
  })
})
