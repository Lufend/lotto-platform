/**
 * Suscripción Realtime a `raffle:<id>` (broadcast `tickets_changed`) con debounce y detección de
 * canal caído. Independiente de React para poder probarla con un cliente falso.
 *
 * Por qué espera a que termine el `removeChannel` anterior: el cliente de navegador es singleton y
 * `channel(topic)` devuelve el canal existente con ese topic mientras su `leave` no se confirme;
 * `subscribe()` sobre un canal que se está cerrando no hace nada, y al cerrarse `_remove` quita del
 * cliente todos los canales con ese topic. Así que un remontaje (cambio de rifa, StrictMode) crearía
 * un canal muerto. Además, los callbacks tardíos de un canal ya desechado se ignoran.
 */

export type ChannelLike = {
  on(type: 'broadcast', filter: { event: string }, cb: (msg: unknown) => void): ChannelLike
  subscribe(cb: (status: string) => void): unknown
}

export type ClientLike = {
  channel(topic: string): ChannelLike
  removeChannel(channel: ChannelLike): Promise<unknown>
}

export type WatchOptions = {
  /** Llamado (con debounce) cuando llega `tickets_changed`. */
  onChange: () => void
  /** true = el canal lleva > staleMs sin estar SUBSCRIBED; false al (re)suscribirse. */
  onStale: (stale: boolean) => void
  debounceMs?: number
  staleMs?: number
}

const pendingRemovals = new WeakMap<ClientLike, Map<string, Promise<unknown>>>()

export function watchRaffleChannel(client: ClientLike, raffleId: string, opts: WatchOptions): () => void {
  const { onChange, onStale, debounceMs = 1_000, staleMs = 10_000 } = opts
  const topic = `raffle:${raffleId}`
  let disposed = false
  let channel: ChannelLike | null = null
  let debounce: ReturnType<typeof setTimeout> | null = null
  let staleTimer: ReturnType<typeof setTimeout> | null = null

  const armStale = () => {
    if (disposed || staleTimer) return
    staleTimer = setTimeout(() => {
      staleTimer = null
      if (!disposed) onStale(true)
    }, staleMs)
  }
  const clearStale = () => {
    if (staleTimer) clearTimeout(staleTimer)
    staleTimer = null
  }

  armStale()
  let removals = pendingRemovals.get(client)
  if (!removals) pendingRemovals.set(client, (removals = new Map()))
  const previous = removals.get(topic) ?? Promise.resolve()

  void previous.then(() => {
    if (disposed) return
    const ch = client.channel(topic)
    channel = ch
    ch.on('broadcast', { event: 'tickets_changed' }, () => {
      if (disposed) return
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(() => {
        debounce = null
        if (!disposed) onChange()
      }, debounceMs)
    })
    ch.subscribe((status) => {
      if (disposed || channel !== ch) return
      if (status === 'SUBSCRIBED') {
        clearStale()
        onStale(false)
      } else {
        armStale()
      }
    })
  })

  return () => {
    disposed = true
    clearStale()
    if (debounce) clearTimeout(debounce)
    debounce = null
    const ch = channel
    channel = null
    if (!ch) return
    const done: Promise<unknown> = client.removeChannel(ch).catch(() => undefined)
    removals.set(topic, done)
    void done.then(() => {
      if (removals.get(topic) === done) removals.delete(topic)
    })
  }
}
