/**
 * Routes a compaction request from an idle session to the model the session
 * selected while it was idle.
 *
 * DSH sends a compaction summary to the route that produced the latest
 * assistant message, so a model selected on an idle session reaches the
 * compaction only after a turn has used it. This plugin swaps the route of an
 * idle session's compaction request for the pending selection, which the
 * `modelSelection` projection publishes as `next`.
 */

export const name = 'idle-model-switch'

export const inject = ['agents', 'sessionProjections']

/** Purpose every compaction backend stamps on its summarization call. */
const COMPACTION_PURPOSE = 'compaction'

/**
 * The selection a session recorded but no request has used yet.
 * @param ctx - context carrying the session projection table.
 * @param session - idle session whose compaction route is selected here.
 * @returns the unused selection, or `undefined` when the last request already used it.
 */
function pendingSelection(ctx, session) {
  const { values } = ctx.sessionProjections.snapshot(session, ['modelSelection'])
  const view = values.modelSelection
  if (view === undefined || view.next === null) return undefined
  const { lastUsed, next } = view
  // `next` is `pending ?? lastUsed`, so the two disagree only while a
  // selection waits for a request to use it.
  const used = lastUsed !== null
    && lastUsed.provider === next.provider
    && lastUsed.model === next.model
    && lastUsed.reasoningEffort === next.reasoningEffort
  return used ? undefined : next
}

/**
 * Install the compaction route listener.
 * @param ctx - plugin context that owns the listener.
 * @param feature - optional live feature setting.
 */
export function apply(ctx, feature) {
  ctx.on('llm/stream', (options, next) => {
    if (feature?.isEnabled() === false) return next()
    if (options.purpose !== COMPACTION_PURPOSE || options.sessionId === undefined) return next()
    const agent = ctx.agents.get(options.sessionId)
    // An idle agent is the whole condition: a manual compaction can only start
    // from it, while compaction inside a turn keeps the route that produced the
    // history because the newly selected model may not accept it.
    if (agent === undefined || agent.status !== 'idle') return next()
    const selected = pendingSelection(ctx, agent.session)
    if (selected === undefined) return next()
    if (selected.provider === options.provider && selected.model === options.model) return next()
    ctx.logger.info(
      `idle-model-switch: compaction uses ${selected.provider}/${selected.model}, the model selected `
      + `while the session was idle, instead of ${options.provider}/${options.model}`,
    )
    // The waterfall hands every listener the same request object, so the
    // rewrite reaches the adapter dispatch and the recorded summary envelope.
    options.provider = selected.provider
    options.model = selected.model
    return next()
  })
}
