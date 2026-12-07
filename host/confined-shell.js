export const inject = ['shell']

export function apply(ctx) {
  ctx.provide('dshInfrastructureConfinedShell', ctx.shell)
}
