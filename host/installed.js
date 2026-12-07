/** Load a public DSH runtime package from the running installation. */
import { createRequire } from 'node:module'
import path from 'node:path'

export function loadInstalled(specifier) {
  const roots = [process.env.DSH_INSTALL_DIR]
  if (process.resourcesPath) {
    roots.push(path.join(process.resourcesPath, 'app.asar', 'dsh'), path.join(process.resourcesPath, 'dsh'))
  }
  for (const root of roots) {
    if (!root) continue
    const requireFromInstall = createRequire(path.resolve(root, 'package.json'))
    try {
      return requireFromInstall(specifier)
    } catch (error) {
      if (error?.code !== 'MODULE_NOT_FOUND' || !error.message.startsWith("Cannot find module '" + specifier + "'")) throw error
    }
  }
  throw new Error('Cannot resolve ' + specifier + ' from the running DeepSeek Harness installation')
}
