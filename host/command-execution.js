import { AsyncLocalStorage } from 'node:async_hooks'
import { loadInstalled } from './installed.js'
import * as gate from '../modules/plain-shell/index.js'

export const inject = [
  'dshInfrastructureShellOptions', 'dshInfrastructureConfinedShell', ...gate.inject,
]

const isShell = (exec) => exec.name === 'bash' || exec.name === 'pwsh'
const blocked = 'Command execution settings changed. Retry the command with the current settings.'

const approvalFields = ['gate', 'dangerousPatterns']

/**
 * Rows from earlier packages whose saved command policy this router keeps
 * honoring: the standalone gate row, and the command row as the pre-rename
 * merged bundle named it. The Loader drops a patch whose asserted name no
 * longer matches, and after the old bundle is disabled the row is gone
 * entirely, so both forms are read straight from the profile's patch layers.
 */
const retiredRows = [
  { id: 'plain-shell-gate', names: [undefined, 'dsh-plain-shell'] },
  { id: 'dsh-infrastructure-command-execution', names: ['@aurora0/dsh-infrastructure/command-execution'] },
]

/** Configs the patch layers save for retired rows, in layer order. */
function retiredConfigs(patches) {
  const found = []
  const take = row => {
    const retired = row && retiredRows.find(({ id, names }) => id === row.id && names.includes(row.name))
    if (retired && row.config && typeof row.config === 'object') found.push(row.config)
  }
  for (const patch of patches) {
    if (patch.insert) {
      const walk = rows => {
        for (const row of rows ?? []) {
          take(row)
          if (row.group) walk(row.config)
        }
      }
      walk(patch.insert)
    } else {
      take(patch)
    }
  }
  return found
}

/**
 * Command policy saved by a retired row, for fields this row leaves unset.
 * The saved config is read when the router mounts, so a later edit applies on
 * the next command-mode change.
 */
function approvalConfig(ctx, config) {
  config ??= {}
  const profile = ctx.get('profileContext')
  const inheritedFields = approvalFields.filter(field => !Object.hasOwn(config, field))
  if (!profile || !inheritedFields.length) return config

  const { readProfilePatches } = loadInstalled('@deepseek-ai/dsh-app-boot')
  const { interpolate } = loadInstalled('@deepseek-ai/cordis-plugin-loader')
  let saved
  try {
    // The profile composes bundle, profile, home and launch-overlay layers in this order.
    saved = retiredConfigs(readProfilePatches('dsh', profile)).at(-1)
  } catch (error) {
    ctx.logger?.warn?.('dsh-infrastructure: cannot read saved command approval settings: ' + String(error))
    return config
  }
  if (saved == null) return config
  const fields = inheritedFields.filter(field => Object.hasOwn(saved, field))
  if (fields.length === 0) return config
  ctx.logger?.warn?.('dsh-infrastructure: keeping command approval settings saved by an earlier package: ' + fields.join(', '))
  const resolved = { ...config }
  for (const field of fields) resolved[field] = interpolate(ctx, saved[field])
  return resolved
}

/** Uses the installed shell implementations and invalidates old tool bindings on a mode change. */
export async function apply(ctx, config) {
  const options = ctx.dshInfrastructureShellOptions
  const confined = ctx.dshInfrastructureConfinedShell
  const localContext = ctx.isolate('shell')
  const dialect = process.platform === 'win32' ? 'pwsh' : 'bash'
  const Local = loadInstalled('@deepseek-ai/dsh-' + dialect + '-local').default
  await localContext.plugin(Local)
  const local = localContext.get('shell')
  if (confined.sandboxMode === undefined || local === undefined || local.sandboxMode !== undefined) {
    throw new Error('Unsupported DeepSeek Harness shell composition')
  }

  const calls = new WeakMap()
  const dispatch = new AsyncLocalStorage()
  const specOwner = Symbol('dsh-infrastructure: shell spec owner')
  let active
  let closed = false
  let revision = 0
  let tail = Promise.resolve()

  const current = () => {
    if (closed || active?.revision !== revision) return undefined
    if (!active.fallback && active.direct !== options.isEnabled()) return undefined
    return active
  }
  const sameCall = (exec) => {
    const selected = current()
    return selected !== undefined && calls.get(exec) === selected
  }

  gate.apply(ctx, approvalConfig(ctx, config), () => current()?.direct === true)

  // Record the generation before approval. Recheck it after approval and at
  // dispatch, including calls outside a model step (which have no toolSet).
  ctx.on('tools/pre-execute', (exec, next) => {
    if (!isShell(exec)) return next()
    const selected = current()
    if (selected === undefined) return { kind: 'deny', reason: blocked }
    calls.set(exec, selected)
    return next()
  }, { prepend: true })
  ctx.tools.guard(exec => isShell(exec) && !sameCall(exec) ? blocked : undefined)
  ctx.on('tools/execute', (exec, next) => {
    if (!isShell(exec)) return next()
    if (!sameCall(exec)) throw new Error(blocked)
    return dispatch.run(calls.get(exec), next)
  }, { prepend: true })

  function switchShell(direct, revision) {
    const selected = { direct, revision, fiber: undefined }
    const check = () => {
      const call = dispatch.getStore()
      if (current() !== selected || (call !== undefined && call !== selected)) throw new Error(blocked)
      return call
    }
    const exposed = {
      get sandboxMode() { return direct ? undefined : confined.sandboxMode },
      resolve(request) {
        // Calls outside the tool pipeline do not have a direct-execution decision.
        const call = check()
        const useLocal = direct && call === selected
        if (useLocal && request.sandboxPolicy !== undefined) throw new Error(blocked)
        const executor = useLocal ? local : confined
        return { ...executor.resolve(request), [specOwner]: { selected, executor } }
      },
      execute(spec) {
        const call = check()
        const owner = spec[specOwner]
        if (owner?.selected !== selected || (owner.executor === local && call !== selected)) throw new Error(blocked)
        return owner.executor.execute(spec)
      },
    }
    return {
      selected,
      start() {
        selected.fiber = ctx.plugin(function selectedShell(shellCtx) {
          shellCtx.provide('shell', exposed)
        })
        return selected.fiber
      },
    }
  }

  const update = direct => {
    const requested = ++revision
    tail = tail.then(async () => {
      if (closed || requested !== revision) return
      const previous = active
      active = undefined
      await previous?.fiber.dispose()
      if (closed || requested !== revision) return
      const candidate = switchShell(direct, requested)
      active = candidate.selected
      try {
        await candidate.start()
      } catch (error) {
        active = undefined
        await candidate.selected.fiber?.dispose()
        if (closed || requested !== revision || !direct) throw error
        const fallback = switchShell(false, requested)
        fallback.selected.fallback = true
        try {
          await fallback.start()
          if (closed || requested !== revision) {
            await fallback.selected.fiber?.dispose()
            return
          }
          active = fallback.selected
          ctx.logger.warn('Direct shell activation failed; using the confined shell until the next mode change.')
        } catch (fallbackError) {
          active = undefined
          await fallback.selected.fiber?.dispose()
          throw new AggregateError([error, fallbackError], 'Direct and confined shell activation both failed')
        }
      }
    }).catch(error => ctx.logger.error(error))
  }
  ctx.effect(() => {
    const unsubscribe = options.onEnabledChange(update)
    return async () => {
      closed = true
      unsubscribe()
      await tail
      await active?.fiber.dispose()
    }
  }, 'command execution mode')
}
