import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { watchRaffleChannel, type ChannelLike, type ClientLike } from '../raffle-channel'

/** Imita realtime-js: `channel(topic)` reutiliza el existente hasta que se confirma su salida. */
class FakeChannel implements ChannelLike {
  leaving = false
  subscribers: ((s: string) => void)[] = []
  handlers: ((msg: unknown) => void)[] = []
  constructor(public topic: string) {}
  on(_t: 'broadcast', _f: { event: string }, cb: (msg: unknown) => void) {
    this.handlers.push(cb)
    return this
  }
  subscribe(cb: (s: string) => void) {
    if (!this.leaving) this.subscribers.push(cb) // en un canal que sale, subscribe no hace nada
    return this
  }
  emitStatus(s: string) {
    this.subscribers.forEach((cb) => cb(s))
  }
  broadcast() {
    this.handlers.forEach((cb) => cb({}))
  }
}

class FakeClient implements ClientLike {
  channels: FakeChannel[] = []
  created: FakeChannel[] = []
  resolveLeave: (() => void)[] = []
  channel(topic: string) {
    const found = this.channels.find((c) => c.topic === topic)
    if (found) return found
    const c = new FakeChannel(topic)
    this.channels.push(c)
    this.created.push(c)
    return c
  }
  removeChannel(ch: ChannelLike) {
    const c = ch as FakeChannel
    c.leaving = true
    return new Promise<unknown>((resolve) => {
      this.resolveLeave.push(() => {
        this.channels = this.channels.filter((x) => x.topic !== c.topic)
        c.emitStatus('CLOSED')
        resolve('ok')
      })
    })
  }
}

const flush = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('SUBSCRIBED → no stale; broadcast con debounce de 1 s', async () => {
  const client = new FakeClient()
  const onChange = vi.fn()
  const onStale = vi.fn()
  const stop = watchRaffleChannel(client, 'r1', { onChange, onStale })
  await flush()
  client.created[0].emitStatus('SUBSCRIBED')
  client.created[0].broadcast()
  await vi.advanceTimersByTimeAsync(500)
  client.created[0].broadcast()
  await vi.advanceTimersByTimeAsync(999)
  expect(onChange).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(onChange).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(onStale).not.toHaveBeenCalledWith(true)
  stop()
})

test('sin SUBSCRIBED en 10 s → stale', async () => {
  const client = new FakeClient()
  const onStale = vi.fn()
  const stop = watchRaffleChannel(client, 'r1', { onChange: vi.fn(), onStale })
  await vi.advanceTimersByTimeAsync(10_001)
  expect(onStale).toHaveBeenLastCalledWith(true)
  client.created[0].emitStatus('SUBSCRIBED')
  expect(onStale).toHaveBeenLastCalledWith(false)
  stop()
})

test('remontar el mismo topic espera la salida del canal anterior y no queda stale', async () => {
  const client = new FakeClient()
  const stop1 = watchRaffleChannel(client, 'r1', { onChange: vi.fn(), onStale: vi.fn() })
  await flush()
  client.created[0].emitStatus('SUBSCRIBED')
  stop1()

  const onChange = vi.fn()
  const onStale = vi.fn()
  const stop2 = watchRaffleChannel(client, 'r1', { onChange, onStale })
  await flush()
  expect(client.created).toHaveLength(1) // todavía no reutiliza el canal que sale
  client.resolveLeave[0]() // confirma la salida (el viejo recibe CLOSED)
  await flush()
  expect(client.created).toHaveLength(2)
  const fresh = client.created[1]
  expect(fresh.subscribers).toHaveLength(1)
  fresh.emitStatus('SUBSCRIBED')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(onStale).not.toHaveBeenCalledWith(true)
  fresh.broadcast()
  await vi.advanceTimersByTimeAsync(1_000)
  expect(onChange).toHaveBeenCalledTimes(1)
  stop2()
})

test('callbacks tardíos tras desmontar no arman stale ni llaman onChange', async () => {
  const client = new FakeClient()
  const onChange = vi.fn()
  const onStale = vi.fn()
  const stop = watchRaffleChannel(client, 'r1', { onChange, onStale })
  await flush()
  const ch = client.created[0]
  ch.emitStatus('SUBSCRIBED')
  ch.broadcast()
  stop()
  ch.emitStatus('CLOSED')
  ch.broadcast()
  await vi.advanceTimersByTimeAsync(30_000)
  expect(onStale).not.toHaveBeenCalledWith(true)
  expect(onChange).not.toHaveBeenCalled()
})

test('desmontar antes de crear el canal no crea ninguno', async () => {
  const client = new FakeClient()
  const stop1 = watchRaffleChannel(client, 'r1', { onChange: vi.fn(), onStale: vi.fn() })
  await flush()
  stop1()
  const stop2 = watchRaffleChannel(client, 'r1', { onChange: vi.fn(), onStale: vi.fn() })
  stop2()
  client.resolveLeave[0]()
  await flush()
  expect(client.created).toHaveLength(1)
})
