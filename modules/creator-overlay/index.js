/**
 * Host half of `dsh-creator-overlay`.
 *
 * The Web preset model is one flat plugin list per preset: a session selects a
 * single preset id before its first turn and keeps that composition for its
 * whole life. There is no inheritance and no per-session overlay, so the
 * "creation mode on top of a base mode" switch is realized as three composed
 * presets:
 *
 *   standard  -> `cordis`            (the shipped creation preset, reused as-is)
 *   ptc       -> `ptc-creation`      (copied ptc list + the creation increment)
 *   minimal   -> `minimal-creation`  (copied minimal list + the creation increment)
 *
 * The composed ids are hidden from the agent-preset roster by wrapping the
 * registry's `remoteExportList`; `cordis` is hidden too, so the Web surface no
 * longer offers Creator as a mode and its native creator entry points disappear.
 * The client half puts the "创造模式" switch beside the mode chip and selects the
 * composed id on the blank session.
 *
 * A Host `onEnabledChange` switch composes on top of that: the composed presets
 * stay registered in every state, so sessions already bound to them still
 * resolve by id. While the switch is off the shipped Creator preset returns to
 * the roster and its `defaultId` passes through, and only the composed ids
 * stay hidden: no new entries, old ones alive.
 *
 * Each composition also appends the shipped Creator persona sentence to the
 * base persona row: that sentence is the model-facing creator-mode marker, and
 * without it the model treats a composed session as non-creation.
 *
 * The copied ptc/minimal lists live in ./host/presets.js and must be re-synced
 * when the shipped presets change.
 *
 * @module dsh-creator-overlay
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { minimalPlugins, ptcPlugins } from './host/presets.js'

/** Loader row id and plugin name. */
export const name = 'dsh-creator-overlay'

/** Composing needs the preset registry; the plugin is inert without one. */
export const inject = ['agentPresets']

/** Preset ids this plugin owns. */
const PTC_CREATION = 'ptc-creation'
const MINIMAL_CREATION = 'minimal-creation'
const CORDIS = 'cordis'

/** Composed ids this plugin owns; they stay hidden from the roster in every switch state. */
const COMPOSED_IDS = new Set([PTC_CREATION, MINIMAL_CREATION])

/** Ids hidden from the client roster while enabled: the creation composites plus the shipped creator preset. */
const HIDDEN_IDS = new Set([CORDIS, ...COMPOSED_IDS])

/**
 * The persona sentence the shipped Creator preset adds after the shared
 * coding-agent line. It is the model-facing creator-mode marker (see the
 * "model experience" section of the dsh-web-app README), so a composed preset
 * without it reads as a non-creation session to the model. Kept verbatim with
 * the persona row of the shipped `cordis.patch.yml`; re-sync if DSH rewords it.
 */
const CREATOR_PERSONA_SENTENCE = 'You help the user customize DeepSeek Harness itself.'

/** Error text without the stack. */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Bind the module switch to the Host options. The initial state comes from
 * `isEnabled()` when present, and `onEnabledChange` keeps it current; its
 * callback receives booleans and runs synchronously once at registration. The
 * default (options missing, or reads failing) leaves the module enabled exactly
 * like the original plugin. The unsubscribe is held by `ctx.effect`.
 * @param {object} ctx Cordis context of this plugin.
 * @param {object | undefined} options Host options of this activation.
 * @returns {{ enabled: boolean }} Mutable switch state.
 */
function bindEnabled(ctx, options) {
  const state = { enabled: true }
  if (typeof options?.isEnabled === 'function') {
    try {
      state.enabled = options.isEnabled() === true
    } catch (error) {
      ctx.logger?.warn?.(`creator-overlay: cannot read the enabled state: ${messageOf(error)}`)
    }
  }
  const onEnabledChange = typeof options?.onEnabledChange === 'function' ? options.onEnabledChange : undefined
  if (onEnabledChange === undefined) return state
  let unsubscribe
  try {
    unsubscribe = onEnabledChange((enabled) => {
      state.enabled = enabled === true
    })
  } catch (error) {
    ctx.logger?.warn?.(`creator-overlay: cannot bind the enabled switch: ${messageOf(error)}`)
    return state
  }
  ctx.effect(() => () => {
    try {
      if (typeof unsubscribe === 'function') unsubscribe()
    } catch (error) {
      ctx.logger?.warn?.(`creator-overlay: cannot unsubscribe the enabled switch: ${messageOf(error)}`)
    }
  }, 'creator-overlay.enabledSwitch')
  return state
}

/**
 * Resolve the install anchors that may hold the shipped `@deepseek-ai` packages:
 * the packaged Desktop root first, then `DSH_INSTALL_DIR`, which the CLI and
 * Web hosts export regardless of Electron.
 * @returns {string[]}
 */
function installAnchors() {
  const anchors = []
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.length > 0) {
    anchors.push(path.join(process.resourcesPath, 'app.asar', 'dsh'))
  }
  if (typeof process.env.DSH_INSTALL_DIR === 'string' && process.env.DSH_INSTALL_DIR.length > 0) {
    anchors.push(process.env.DSH_INSTALL_DIR)
  }
  return anchors
}

/**
 * Resolve one shipped package directory from an install anchor. An anchor is
 * either a root with `node_modules/@deepseek-ai` below it (packaged Desktop,
 * source checkout) or the installed `@deepseek-ai/dsh` package itself, whose
 * siblings are the shipped packages (npm, pnpm).
 * @param {string} anchor
 * @param {string} packageName
 * @returns {string | undefined}
 */
function shippedPackageDir(anchor, packageName) {
  for (const candidate of [
    path.join(anchor, 'node_modules', '@deepseek-ai', packageName),
    path.join(anchor, '..', packageName),
  ]) {
    if (existsSync(path.join(candidate, 'package.json'))) return candidate
  }
  return undefined
}

/**
 * Find the first install anchor that resolves one shipped package directory.
 * @param {string} packageName
 * @returns {string | undefined}
 */
function resolveShippedPackage(packageName) {
  for (const anchor of installAnchors()) {
    const dir = shippedPackageDir(anchor, packageName)
    if (dir !== undefined) return dir
  }
  return undefined
}

/** The directory holding the creation skills shipped with `@deepseek-ai/dsh-agent-preset`. */
function creationSkillsDir() {
  const dir = resolveShippedPackage('dsh-agent-preset')
  if (dir === undefined) return undefined
  const skills = path.join(dir, 'skills')
  return existsSync(skills) ? skills : undefined
}

/**
 * Resolve the `!!js` disabled conditions copied from the shipped presets into
 * plain booleans. The original expressions only cover the current platform and
 * the presence of a profile; unknown expressions stay enabled so a composition
 * never silently loses a row.
 * @param {string} expression
 * @param {boolean} hasProfile
 * @returns {boolean}
 */
function evaluateDisabled(expression, hasProfile) {
  if (expression.includes("process.platform === 'win32'")) return process.platform === 'win32'
  if (expression.includes("process.platform !== 'win32'")) return process.platform !== 'win32'
  if (expression.includes("!ctx.get('profileContext')")) return !hasProfile
  return false
}

/**
 * Deep-copy a copied preset list, resolving `{ __js }` markers.
 * @param {unknown} value
 * @param {boolean} hasProfile
 * @returns {unknown}
 */
function materialize(value, hasProfile) {
  if (Array.isArray(value)) return value.map((entry) => materialize(entry, hasProfile))
  if (value !== null && typeof value === 'object') {
    if (typeof value.__js === 'string') return evaluateDisabled(value.__js, hasProfile)
    const out = {}
    for (const [key, entry] of Object.entries(value)) out[key] = materialize(entry, hasProfile)
    return out
  }
  return value
}

/** Find a top-level row by id. */
function rowById(rows, id) {
  return rows.find((row) => row?.id === id)
}

/**
 * Append the creation increment to a copied base list.
 * @param {object[]} rows
 * @param {string | undefined} skillsDir
 * @param {{ withSkillSystem: boolean, withMarket: boolean, hasProfile: boolean }} options
 * @returns {object[]}
 */
function withCreationIncrement(rows, skillsDir, options) {
  const next = [...rows]

  const skillRow = rowById(next, 'skill-filesystem')
  if (skillRow !== undefined && skillsDir !== undefined) {
    skillRow.config = { ...(skillRow.config ?? {}), customSkillDirs: [skillsDir] }
  } else if (skillRow === undefined && skillsDir !== undefined) {
    next.push({ id: 'skill-filesystem', name: '@deepseek-ai/dsh-skill-filesystem', config: { customSkillDirs: [skillsDir] } })
  }
  if (options.withSkillSystem && rowById(next, 'tool-skill') === undefined) {
    next.push({ id: 'tool-skill', name: '@deepseek-ai/dsh-tool-skill' })
  }

  next.push({ id: 'tool-cordis', name: '@deepseek-ai/dsh-tool-cordis' })

  const manager = rowById(next, 'tool-plugin-manager')
  if (manager === undefined) {
    next.push({ id: 'tool-plugin-manager', name: '@deepseek-ai/dsh-plugin-manager/tools', disabled: !options.hasProfile })
  } else {
    manager.disabled = !options.hasProfile
  }

  if (options.withMarket) {
    const market = rowById(next, 'tool-plugin-market')
    if (market === undefined) {
      next.push({ id: 'tool-plugin-market', name: '@deepseek-ai/dsh-plugin-market/tools', disabled: !options.hasProfile })
    } else {
      market.disabled = !options.hasProfile
    }
  }

  // Stack the creator persona marker on the base persona row: without the
  // sentence the model reads a composed preset as a non-creation session and
  // re-asks for the development authorization the overlay switch already gave.
  const personaRow = rowById(next, 'persona')
  const personaPrefix = personaRow?.config?.prefix
  if (personaRow !== undefined && typeof personaPrefix === 'string' && !personaPrefix.includes(CREATOR_PERSONA_SENTENCE)) {
    personaRow.config = { ...personaRow.config, prefix: `${personaPrefix.replace(/\s+$/, '')} ${CREATOR_PERSONA_SENTENCE}` }
  }

  return next
}

/**
 * Find a property descriptor by walking the prototype chain.
 * @param {object} service
 * @param {string} property
 * @returns {{ owner: object, descriptor: PropertyDescriptor } | undefined}
 */
function findDescriptor(service, property) {
  let owner = Object.getPrototypeOf(service)
  while (owner !== null) {
    const descriptor = Object.getOwnPropertyDescriptor(owner, property)
    if (descriptor !== undefined) return { owner, descriptor }
    owner = Object.getPrototypeOf(owner)
  }
  return undefined
}

/**
 * Keep a service method patched on its declaring prototype for the plugin
 * lifetime and restore it on unload. Patching the prototype (rather than the
 * instance) keeps the override alive when the service instance is recreated.
 * The gateway resolves remote methods through `Reflect.get` on the instance, so
 * the prototype method is what it calls.
 * @param {object} ctx
 * @param {object} service
 * @param {string} method
 * @param {(original: Function) => Function} wrap
 */
function patchServiceMethod(ctx, service, method, wrap) {
  const found = findDescriptor(service, method)
  if (found === undefined || typeof found.descriptor.value !== 'function') {
    ctx.logger?.warn?.(`creator-overlay: service method "${method}" is unavailable; the creation presets stay visible`)
    return false
  }
  const patched = wrap(found.descriptor.value)
  try {
    Object.defineProperty(found.owner, method, { ...found.descriptor, value: patched })
  } catch (error) {
    ctx.logger?.warn?.(`creator-overlay: cannot patch "${method}": ${messageOf(error)}`)
    return false
  }
  ctx.effect(() => () => {
    try {
      Object.defineProperty(found.owner, method, found.descriptor)
    } catch (error) {
      ctx.logger?.warn?.(`creator-overlay: cannot restore "${method}": ${messageOf(error)}`)
    }
  })
  return true
}

/**
 * Keep the effective new-task default off the hidden ids. A profile that still
 * saves Creator as its default would otherwise start every new session in
 * creation mode now that Creator is no longer a selectable mode.
 * @param {object} ctx
 * @param {object} service
 * @param {{ enabled: boolean }} state Host switch state.
 * @returns {boolean} whether the effective default is now guarded
 */
function patchDefaultId(ctx, service, state) {
  const found = findDescriptor(service, 'defaultId')
  if (typeof found?.descriptor.get !== 'function') {
    ctx.logger?.warn?.('creator-overlay: default preset getter is unavailable; a saved hidden default stays effective')
    return false
  }
  const getter = found.descriptor.get
  try {
    Object.defineProperty(found.owner, 'defaultId', {
      ...found.descriptor,
      get() {
        const id = getter.call(this)
        // Enabled guards the whole hidden set; disabled releases the shipped
        // Creator preset while the composed ids keep their guard.
        const hidden = state.enabled ? HIDDEN_IDS : COMPOSED_IDS
        return typeof id === 'string' && hidden.has(id) ? 'standard' : id
      },
    })
  } catch (error) {
    ctx.logger?.warn?.(`creator-overlay: cannot guard the default preset: ${messageOf(error)}`)
    return false
  }
  ctx.effect(() => () => {
    try {
      Object.defineProperty(found.owner, 'defaultId', found.descriptor)
    } catch {
      // The plugin is unloading; a failed restore leaves the guard in place.
    }
  })
  return true
}

/**
 * Register the Host half.
 * @param {object} ctx Cordis context of this plugin
 */
export async function apply(ctx, options = {}) {
  const state = bindEnabled(ctx, options)
  const hasProfile = ctx.get('profileContext') !== undefined
  const anchors = installAnchors()
  const skillsDir = creationSkillsDir()
  if (anchors.length === 0) {
    ctx.logger?.warn?.('creator-overlay: no install anchor found; child rows resolve against the profile base')
  }
  if (skillsDir === undefined) {
    ctx.logger?.warn?.('creator-overlay: creation skill directory not found; the creation presets will lack the shipped skills')
  }

  // Child rows resolve from the declaring context's base URL. Point that base
  // at the shipped Harness packages so the copied rows keep resolving the
  // shipped plugin names exactly like the built-in presets do.
  const baseDir = resolveShippedPackage('dsh-web-app')
  const baseUrl = baseDir !== undefined ? pathToFileURL(`${baseDir}${path.sep}`).href : undefined
  const scope = baseUrl === undefined ? ctx : ctx.extend({ baseUrl })
  const presets = scope.agentPresets

  const ptcRows = withCreationIncrement(materialize(ptcPlugins, hasProfile), skillsDir, {
    withSkillSystem: false,
    withMarket: true,
    hasProfile,
  })
  const minimalRows = withCreationIncrement(materialize(minimalPlugins, hasProfile), skillsDir, {
    withSkillSystem: true,
    withMarket: true,
    hasProfile,
  })

  const definitions = [
    { id: PTC_CREATION, name: 'PTC 模式--创造', description: 'PTC mode with the creation toolset.', order: 30, plugins: ptcRows },
    { id: MINIMAL_CREATION, name: '极简模式--创造', description: 'Minimal mode with the creation toolset.', order: 40, plugins: minimalRows },
  ]

  const disposers = []
  for (const definition of definitions) {
    try {
      const dispose = await presets.register(definition)
      disposers.push(dispose)
      const resolved = await presets.resolve(definition.id)
      if (resolved?.broken !== undefined) {
        ctx.logger?.warn?.(`creator-overlay: preset "${definition.id}" is broken: ${resolved.broken}`)
      } else {
        ctx.logger?.info?.(`creator-overlay: registered preset "${definition.id}"`)
      }
    } catch (error) {
      ctx.logger?.error?.(`creator-overlay: cannot register preset "${definition.id}": ${messageOf(error)}`)
    }
  }
  ctx.effect(() => async () => {
    for (const dispose of disposers.reverse()) {
      try {
        await dispose()
      } catch (error) {
        ctx.logger?.warn?.(`creator-overlay: preset disposal failed: ${messageOf(error)}`)
      }
    }
  }, 'creator-overlay: composed presets')

  // Hide the creation compositions (and, while enabled, the shipped Creator
  // preset) from the client roster. The registry still resolves them for
  // session binding, so sessions already bound to a composed id keep working
  // when the switch turns off.
  patchServiceMethod(ctx, ctx.agentPresets, 'remoteExportList', (original) => async function patchedRoster(...args) {
    const roster = await original.apply(this, args)
    if (roster === null || typeof roster !== 'object' || !Array.isArray(roster.presets)) return roster
    const hidden = state.enabled ? HIDDEN_IDS : COMPOSED_IDS
    return { ...roster, presets: roster.presets.filter((row) => !hidden.has(row?.id)) }
  })

  // A profile that still saves Creator as its new-task default must not start
  // every session in creation mode now that Creator is no longer selectable.
  patchDefaultId(ctx, ctx.agentPresets, state)
}
