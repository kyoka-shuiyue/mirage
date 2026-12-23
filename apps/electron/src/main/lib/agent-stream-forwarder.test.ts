import { describe, expect, test } from 'bun:test'
import type { AgentAssistantDelta, AgentStreamEvent } from '@proma/shared'
import { AgentStreamForwarder } from './agent-stream-forwarder'

function setup() {
  let now = 0
  let nextId = 1
  const timers = new Map<number, { at: number; fire: () => void }>()
  const sent: AgentAssistantDelta[][] = []
  const forwarder = new AgentStreamForwarder({
    now: () => now,
    schedule(fire, delay) {
      const id = nextId++
      timers.set(id, { at: now + delay, fire })
      return id as unknown as ReturnType<typeof setTimeout>
    },
    cancel: (timer) => { timers.delete(Number(timer)) },
  })
  function advance(to: number): void {
    now = to
    for (const [id, timer] of timers) {
      if (timer.at <= to) {
        timers.delete(id)
        timer.fire()
      }
    }
  }
  function push(delta: AgentAssistantDelta, foreground = true, uuid = 'message'): void {
    const event: AgentStreamEvent = { sessionId: 's', payload: { kind: 'sdk_delta', delta: { uuid, deltas: [delta] } } }
    forwarder.forward(event, (out) => {
      if (out.payload.kind === 'sdk_delta') sent.push(out.payload.delta.deltas)
    }, foreground)
  }
  return { advance, push, sent, forwarder }
}

const thinking = (delta: string): AgentAssistantDelta => ({type: 'thinking_delta', contentIndex: 0, delta})
const start: AgentAssistantDelta = {type: 'thinking_start', contentIndex: 0}

describe('前台思考文字的 IPC 交付', () => {
  test('首个字与空闲后到达的字直接交付，连续增量合并到一帧内并保序', () => {
    const {advance, push, sent} = setup()
    push(thinking('一'))
    expect(sent).toEqual([[thinking('一')]])
    advance(2)
    push(thinking('二'))
    advance(5)
    push(thinking('三'))
    advance(15)
    expect(sent).toHaveLength(1)
    advance(16)
    expect(sent[1]).toEqual([thinking('二'), thinking('三')])
    advance(4500)
    push(thinking('四'))
    expect(sent[2]).toEqual([thinking('四')])
  })

  test('思考首字加入排队中的普通事件时，提前交付整批，旧定时器不会重发', () => {
    const {advance, push, sent} = setup()
    push(thinking('前'))
    advance(3)
    push(start)
    advance(4)
    push(thinking('后'))
    advance(16)
    expect(sent[1]).toEqual([start, thinking('后')])
    advance(80)
    expect(sent).toHaveLength(2)
  })

  test('后台限频，恢复前台时交付待发文字，切换消息不合并两个块', () => {
    const {advance, push, sent, forwarder} = setup()
    push(thinking('首'), false)
    advance(0)
    advance(5)
    push(thinking('次'), false)
    advance(100)
    expect(sent).toHaveLength(1)
    forwarder.promote('s')
    expect(sent[1]).toEqual([thinking('次')])
    push(thinking('旧'), true, 'old')
    push(thinking('新'), true, 'new')
    advance(116)
    expect(sent.slice(2)).toEqual([[thinking('旧')], [thinking('新')]])
  })
})
