import { copyFile, lstat, mkdtemp } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'

const files = ['README.md', 'package.json', 'plugin.json', 'plugin.ts', 'server.ts', 'tsconfig.json']

// Pi links directory sources in place. Orca prunes old builds.
// Only replace a missing, unpinned directory belonging to a previous build.
export async function missingBundle(entry) {
  if (entry.pinned !== false || entry.listing?.layer !== 'app' || entry.listing.file !== null ||
      entry.listing.shadows?.length || !entry.source?.startsWith('dir:') ||
      !Array.isArray(entry.plugins) || entry.plugins.some(name => name !== 'local.orca')) return false
  const folder = entry.source.slice(4)
  const dir = entry.running || entry.wanted
  if (!isAbsolute(folder) || dir?.kind !== 'dir' || dir.path !== folder ||
      !/\/plugins\/[\w.-]+\.pi-roam\/[a-f0-9]{64}\/roam$/.test(folder.replaceAll('\\', '/'))) return false
  return lstat(folder).then(() => false, error => error.code === 'ENOENT')
}

export async function installCompanion(pi, data, progress, repairOnly = false) {
  const { plugins } = JSON.parse(await pi(['plugin', 'list', '--json']))
  const installed = plugins.find(p => p.name === 'local.orca')
  if (installed?.state === 'off' || installed?.switch?.on === false) {
    throw new Error('Check local.orca in Pi Roam → Plugins (off)')
  }
  if (repairOnly && installed?.state !== 'needs_install') return
  const { sources } = JSON.parse(await pi(['plugin', 'sources', '--json']))
  const stale = []
  for (const entry of sources) {
    if (await missingBundle(entry)) stale.push(entry.source)
    else if (entry.plugins?.includes('local.orca')) {
      if (repairOnly) return
      throw new Error('Check local.orca in Pi Roam → Plugins.')
    }
  }
  if (installed && !stale.length) throw new Error('Check local.orca in Pi Roam → Plugins (' + installed.state + ')')
  if (repairOnly && !stale.length) return
  if (!isAbsolute(data)) throw new Error('Invalid Pi data directory.')
  await progress('Setting up')
  try {
    const folder = await mkdtemp(join(data, 'orca-companion-'))
    for (const file of files) await copyFile(new URL('../roam/' + file, import.meta.url), join(folder, file))
    for (const source of stale) await pi(['plugin', 'remove', source])
    await pi(['plugin', 'install', folder, '--yes'])
  } catch {
    throw new Error('Could not install local.orca. Check Pi Roam → Plugins and the server log.')
  }
}
