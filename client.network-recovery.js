/**
 * Browser half of this bundle's `network-recovery` module, as an on-demand
 * chunk of the merged client bundle: the main entry loads it with
 * `require.async('./client.network-recovery.js')` while the `networkRecovery`
 * setting is on, and mounts the returned plugin object under its own context.
 *
 * One full-width status line above the composer card reports that a model
 * request is waiting for the network. It is a dock entry of
 * `conversation.input.dock`, so it renders outside the message flow, never
 * becomes a chat row, and disappears completely as soon as the wait ends.
 *
 * Where the state comes from: the wait runs in the Host half's process memory,
 * and no supported client channel reads Host memory. A client receives finished
 * session projection values computed by the Host, so the Host half publishes the
 * wait as a projection unit with a `wire` view and this entry reads that value
 * through the standard `useProjection` seat of the slot kit. The client never
 * folds session events itself. While no such unit is registered the key stays
 * absent and this entry renders nothing, which is also the state of a Host that
 * has no network recovery at all.
 *
 * Projection contract, owned by the Host half:
 *   key    'network-recovery'
 *   value  null | {
 *     status: 'waiting' | 'probing', // 'probing' while a connectivity check runs
 *     probeAt?: number,              // epoch ms of the next check; the line
 *                                    // switches to the reconnecting copy at it
 *     reason?: string,               // raw failure text, shown in the tooltip
 *   }
 *
 * The dictionaries below are the single copy of the visible text: the bundle's
 * `locale/*.json` files carry Plugin Manager metadata only, because the browser
 * module table loads no JSON at runtime.
 */
window.__ModuleLoader__.load({
  id: '@aurora0/dsh-infrastructure-optimization',
  chunk: 'client.network-recovery.js',
  factory(require) {
    const { createElement: h, Fragment, useEffect, useState } = require('react')

    /** Full-width entries above the composer card. */
    const SLOT = 'conversation.input.dock'
    /** Cell key of this entry: a fresh id leaves the shipped entries untouched. */
    const ENTRY_ID = 'network-recovery-notice'
    /** Between the queue entry (20) and the session-rollback entry (40). */
    const ENTRY_ORDER = 30
    /** Locale namespace this entry declares; the slot kit derives `t` from it. */
    const NAMESPACE = 'networkRecovery'
    /** Session projection key published by the Host half. */
    const PROJECTION_KEY = 'network-recovery'

    const EN = {
      'status.waiting': 'Network connection interrupted or slow. The task resumes automatically once it recovers',
      'status.reconnecting': 'Network connection interrupted or slow. Trying to reconnect',
      'detail.label': 'Failure details',
    }
    const ZH = {
      'status.waiting': '网络连接中断或缓慢，恢复后自动继续',
      'status.reconnecting': '网络连接中断或缓慢，正在尝试重新连接',
      'detail.label': '失败详情',
    }

    /**
     * A status strip above the composer: one hairline, one line of secondary
     * text. Geometry follows the composer card (side clearance and max width),
     * type follows the input bar's own notice line, so the strip belongs to
     * the stack instead of floating over it.
     */
    const STYLES = [
      '.dsh-infrastructure-network-recovery {',
      '  box-sizing: border-box;',
      '  flex: none;',
      '  width: calc(100% - var(--dsh-composer-side-clearance) - var(--dsh-composer-side-clearance));',
      '  max-width: var(--dsh-composer-card-max-width);',
      '  margin: 0 auto;',
      '  padding-top: 8px;',
      '  border-top: 1px solid var(--dsw-alias-border-l1);',
      '}',
      '.dsh-infrastructure-network-recovery__row {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 6px;',
      '  width: fit-content;',
      '  max-width: 100%;',
      '  min-height: 20px;',
      '  color: var(--dsw-alias-label-secondary);',
      '  font-size: 12px;',
      '  line-height: 18px;',
      '}',
      '.dsh-infrastructure-network-recovery__text {',
      '  flex: 0 1 auto;',
      '  min-width: 0;',
      '  overflow: hidden;',
      '  text-overflow: ellipsis;',
      '  white-space: nowrap;',
      '}',
      '.dsh-infrastructure-network-recovery__detail {',
      '  display: grid;',
      '  flex: none;',
      '  place-items: center;',
      '  width: 16px;',
      '  height: 16px;',
      '  color: var(--dsw-alias-label-tertiary);',
      '}',
    ].join('\n')

    /** Outlined information glyph, drawn in the inherited label color. */
    const DETAIL_ICON = h('svg', {
      viewBox: '0 0 16 16', width: 16, height: 16, fill: 'none', 'aria-hidden': true,
    },
    h('circle', { cx: 8, cy: 8, r: 6.75, stroke: 'currentColor', strokeWidth: 1.5 }),
    h('circle', { cx: 8, cy: 4.9, r: 0.9, fill: 'currentColor' }),
    h('path', { d: 'M8 7.4v3.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
    )

    /**
     * Read one projection value as a waiting state.
     * @param value - raw projection value, or undefined while the key is absent.
     * @returns the normalized state, or undefined when nothing is waiting.
     */
    function readWaiting(value) {
      if (value === null || typeof value !== 'object') return undefined
      const { status } = value
      if (status !== 'waiting' && status !== 'probing') return undefined
      const probeAt = typeof value.probeAt === 'number' && Number.isFinite(value.probeAt)
        ? value.probeAt
        : undefined
      const reason = typeof value.reason === 'string' && value.reason.trim() !== ''
        ? value.reason
        : undefined
      return { status, probeAt, reason }
    }

    /** Reader used when the slot kit carries no projection seat. */
    function useNoProjection() {
      return undefined
    }

    /**
     * The status line. Renders nothing unless the Host reports a wait.
     * @param props - slot kit props: the projection seat and the entry's translate seat.
     */
    function Notice({ useProjection, t }) {
      // The kit is fixed for the lifetime of an entry, so the reader identity is stable.
      const readProjection = typeof useProjection === 'function' ? useProjection : useNoProjection
      const waiting = readWaiting(readProjection(PROJECTION_KEY))
      const probeAt = waiting === undefined ? undefined : waiting.probeAt
      const [probeDue, setProbeDue] = useState(false)

      // One deadline, no countdown: the line switches when the next check starts.
      useEffect(() => {
        if (probeAt === undefined) {
          setProbeDue(false)
          return undefined
        }
        const remaining = probeAt - Date.now()
        if (remaining <= 0) {
          setProbeDue(true)
          return undefined
        }
        setProbeDue(false)
        const timer = setTimeout(() => { setProbeDue(true) }, remaining)
        return () => { clearTimeout(timer) }
      }, [probeAt])

      if (waiting === undefined) return null

      const translate = typeof t === 'function' ? t : key => EN[key] ?? key
      const reconnecting = waiting.status === 'probing' || probeDue
      const text = translate(reconnecting ? 'status.reconnecting' : 'status.waiting')
      const detail = waiting.reason

      return h(Fragment, null,
        h('style', null, STYLES),
        h('div', { className: 'dsh-infrastructure-network-recovery' },
          h('div', { className: 'dsh-infrastructure-network-recovery__row', role: 'status' },
            h('span', { className: 'dsh-infrastructure-network-recovery__text' }, text),
            detail === undefined ? null : h('span', {
              className: 'dsh-infrastructure-network-recovery__detail',
              role: 'img',
              title: detail,
              'aria-label': translate('detail.label') + ': ' + detail,
            }, DETAIL_ICON),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(
          () => ctx.locale.register(NAMESPACE, { en: EN, zh: ZH }),
          'network-recovery: status line dictionaries',
        )
        ctx.slots.inject(SLOT, () => ctx.slots.register({
          name: SLOT,
          id: ENTRY_ID,
          order: ENTRY_ORDER,
          locale: NAMESPACE,
        }, Notice))
      },
    }
  },
})
