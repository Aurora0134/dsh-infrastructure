/**
 * Host half of the dsh-network-recovery bundle.
 *
 * Skeleton: this module declares the plugin identity only. The behaviour —
 * waiting out a network outage inside the agent loop's request recovery and
 * retrying the same step once the network returns — is not implemented yet.
 */

export const name = 'dsh-network-recovery'

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 */
export function apply(ctx) {
  void ctx
}
