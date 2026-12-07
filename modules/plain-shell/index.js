/**
 * Host half of the dsh-plain-shell bundle.
 *
 * The composition patch swaps the confining shell executors for the direct
 * ones, so bash/pwsh commands run in fresh unsandboxed processes at user
 * privilege. This module owns the compensating approval gate: a
 * tools/pre-execute listener that resolves the calling session's file-policy
 * mode and returns an 'ask' decision for commands that need the user's
 * consent. The shared tool pipeline routes that decision through the approval
 * seam, so the existing approval UI prompts, and anything other than an
 * 'allowed-once' answer denies the call. A system-prompt section teaches the
 * model the standing behavior whenever a shell tool is visible.
 */

/** Model-facing shell tool names this gate watches. */
const SHELL_TOOLS = ['bash', 'pwsh']

/**
 * High-precision default sources for commands that always ask: recursive or
 * forced deletes, formatting and disk changes, boot-configuration tools, and
 * device-level writes. The row's 'dangerousPatterns' replaces this list.
 */
const DEFAULT_PATTERN_SOURCES = [
  '\\brm\\s+-[a-z]*r',
  '\\brm\\s+-[a-z]*f',
  '\\b(remove-item|ri|rd|del|erase)\\b[^\\n]*\\s-(rec|recurse)\\b',
  '\\bdel\\s+[^|;&\\n]*\\s/[sq]\\b',
  '\\brd\\s+/s\\b',
  '\\bformat\\s+[a-z]:',
  '\\b(format-volume|initialize-disk|clear-disk|remove-partition)\\b',
  '\\b(diskpart|bcdedit|mkfs(\\.[a-z]+)?|fdisk|parted)\\b',
  '\\bdd\\s+[^|;&\\n]*\\bof=/dev/',
  '\\b(shutdown|stop-computer|restart-computer)\\b',
  '\\bgit\\s+clean\\b[^\\n]*-\\w*f',
  '\\breg\\s+delete\\b',
  '\\bchmod\\b[^|;&\\n]*777\\s+/',
]

/** The audited reason recorded with every approval request this gate raises. */
const ASK_REASON = 'run this command directly at user privilege'

/** The localized prompt text shown on the approval card. */
const ASK_DISPLAY_REASON = {
  en: 'Run this command with your full user privileges?',
  zh: '以你的完整用户权限执行此命令？',
  'zh-CN': '以你的完整用户权限执行此命令？',
}

/** Standing model guidance while any shell tool is visible. */
const GUIDANCE = [
  'Shell commands run directly on this machine at user privilege, outside any OS-level sandbox: a bash or pwsh call can read and modify any file the current user can.',
  'Commands that look risky, and every shell command while the session is read-only, ask the user for approval before running; a rejection denies the call, so after one rejection choose a different approach instead of retrying the same command.',
  'File tools and run_code keep their own sandbox semantics; their denial and escalation guidance still applies.',
].join(' ')

/** Prompt placement: the tool-report band that already carries tool guidance. */
const SECTION_ORDER = 2850

/**
 * Compile the configured pattern sources, warning about and dropping entries
 * that are not usable regular expressions so a broken override never disables
 * the whole gate.
 * @param {unknown} sources configured pattern list, when present.
 * @param {(message: string) => void} warn deployment logger callback.
 * @returns compiled case-insensitive patterns.
 */
function compilePatterns(sources, warn) {
  const patterns = []
  if (!Array.isArray(sources)) return patterns
  for (const source of sources) {
    if (typeof source !== 'string' || source.length === 0) continue
    try {
      patterns.push(new RegExp(source, 'i'))
    } catch {
      warn('dsh-plain-shell: ignoring invalid dangerousPatterns entry: ' + JSON.stringify(source))
    }
  }
  return patterns
}

/**
 * The effective file-policy mode for one shell call: the calling session's
 * resolved mode, or the deployment default when the call has no agent.
 * @param {object} ctx plugin context providing sandboxPolicy.
 * @param {object} exec pending tool execution.
 * @param {(message: string) => void} warn deployment logger callback.
 * @returns the mode the gate should assume.
 */
function effectiveMode(ctx, exec, warn) {
  const session = exec?.agent?.session
  try {
    return session === undefined
      ? ctx.sandboxPolicy.resolve().mode
      : ctx.sandboxPolicy.resolve({ session }).mode
  } catch (error) {
    warn('dsh-plain-shell: policy resolution failed (' + String(error) + '); approval required')
    return 'read-only'
  }
}

export const name = 'dsh-plain-shell'
export const inject = ['tools', 'sandboxPolicy', 'systemPrompt']

/**
 * Register the approval gate and its prompt section.
 * @param {object} ctx Cordis context.
 * @param {object} [config] Loader row config.
 * @param {() => boolean} [enabled] Whether direct execution is active.
 */
export function apply(ctx, config = {}, enabled = () => true) {
  let logger
  try {
    logger = ctx.get?.('logger')
  } catch {
    logger = undefined
  }
  const warn = (message) => { logger?.warn?.(message) }

  const configuredGate = config.gate
  const gate = ['auto', 'ask-all', 'off'].includes(configuredGate) ? configuredGate : 'auto'
  if (gate !== configuredGate && configuredGate !== undefined) {
    warn('dsh-plain-shell: gate must be one of "auto", "ask-all", "off"; using ' + gate + '.')
  }
  const patterns = compilePatterns(config.dangerousPatterns ?? DEFAULT_PATTERN_SOURCES, warn)

  ctx.on('tools/pre-execute', async (exec, next) => {
    if (!enabled() || gate === 'off' || !SHELL_TOOLS.includes(exec.name)) return next()
    const mode = effectiveMode(ctx, exec, warn)
    if (gate === 'auto' && mode === 'danger-full-access') return next()
    const args = exec.arguments
    const command = typeof args === 'object' && args !== null && typeof args.command === 'string'
      ? args.command
      : ''
    const needsAsk = gate === 'ask-all'
      || mode === 'read-only'
      || patterns.some((pattern) => pattern.test(command))
    const decision = await next()
    if (!needsAsk || decision.kind !== 'allow') return decision
    return { kind: 'ask', reason: ASK_REASON, displayReason: ASK_DISPLAY_REASON }
  }, { prepend: true })

  ctx.systemPrompt.section({
    name: 'tool:plain-shell',
    order: SECTION_ORDER,
    text: ({ scope, toolSet }) => (enabled() && SHELL_TOOLS.some((tool) => ctx.tools.get(tool, scope, toolSet) !== undefined)
      ? GUIDANCE
      : ''),
  })
}
