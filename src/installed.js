/** Load a public DSH runtime package from the running installation. */
import { createRequire } from 'node:module'
import path from 'node:path'

/**
 * Resolve a package from the host installation so this plugin shares the
 * runtime's module instances instead of carrying its own copy.
 * @param {string} specifier - package name
 * @returns {any} the resolved module
 */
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
      if (error?.code !== 'MODULE_NOT_FOUND') throw error
    }
  }
  throw new Error(`Cannot resolve ${specifier} from the running DeepSeek Harness installation`)
}
