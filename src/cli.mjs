import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { homedir } from 'node:os'
import { delimiter, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const windows = process.platform === 'win32'

async function executable(name, override) {
  const home = homedir()
  const dirs = [
    ...(process.env.PATH || '').split(delimiter).filter(isAbsolute),
    join(home, '.local', 'bin'),
    ...(name === 'pi-roam' ? [join(home, '.local', 'share', 'pi', 'install', 'current', 'bin')] : [
      join(dirname(process.execPath), 'resources', 'bin'),
      join(dirname(process.execPath), '..', 'Resources', 'bin')
    ]),
    ...(windows ? [
      join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Pi', 'install', 'bin'),
      join(process.env.LOCALAPPDATA || join(home, 'AppData', 'Local'), 'Pi', 'bin')
    ] : ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/Orca.app/Contents/Resources/bin'])
  ]
  const suffixes = windows ? ['.exe', '.cmd'] : ['']
  const files = override && isAbsolute(override)
    ? [override]
    : dirs.flatMap(dir => suffixes.map(suffix => join(dir, name + suffix)))
  for (const file of files) {
    try {
      await access(file, constants.X_OK)
      return file
    } catch { /* try the next install location */ }
  }
  throw new Error(name === 'pi-roam'
    ? 'Install the Pi Roam CLI from pi.dev/roam and reopen Orca.'
    : 'Enable the Orca CLI in Orca and reopen the app.')
}

export function windowsCommand(file, args) {
  // cmd parses batch launchers. Do not permit expansion or escaping out of quotes.
  return '"' + [file, ...args].map(word => {
    if (/["%\r\n\0]/.test(word)) throw new Error('Unsupported character in Windows launcher argument')
    return '"' + word + '"'
  }).join(' ') + '"'
}

async function invoke(file, args, stdin) {
  const batch = windows && /\.cmd$/i.test(file)
  const command = batch ? join(process.env.SystemRoot, 'System32', 'cmd.exe') : file
  const argv = batch ? ['/d', '/v:off', '/s', '/c', windowsCommand(file, args)] : args
  try {
    const execution = execute(command, argv, {
      cwd: homedir(), timeout: 90000, maxBuffer: 4194304,
      windowsHide: true, windowsVerbatimArguments: batch, encoding: 'utf8'
    })
    if (stdin !== undefined) {
      // A closed pipe also fails the CLI call. Do not surface the payload on errors.
      execution.child.stdin.on('error', () => {})
      execution.child.stdin.end(stdin)
    }
    const { stdout } = await execution
    return stdout
  } catch (error) {
    // Orca reports structured errors on stdout. Never log child output: Pi can print a sign-in link.
    if (error.stdout && args.includes('--json')) {
      try {
        if (JSON.parse(error.stdout).ok === false) return error.stdout
      } catch { /* never expose a child process's raw output */ }
    }
    throw new Error('Could not run ' + (batch ? 'launcher' : file.split(/[\\/]/).pop()) +
      ' ' + args[0] + ' (' + (error.killed ? 'timeout' : error.code) + ')')
  }
}

export async function tools() {
  const cli = await executable(process.platform === 'linux' ? 'orca-ide' : 'orca', process.env.ORCA_CLI_COMMAND)
  const pi = await executable('pi-roam', process.env.PI_ROAM_CLI)
  return {
    pi: args => invoke(pi, args),
    async orca(args, stdin) {
      if (stdin !== undefined && !(args[0] === 'fill' && args.includes('--value-stdin'))) {
        throw new Error('Orca input requires fill --value-stdin.')
      }
      const text = await invoke(cli, [...args, '--environment', 'local', '--json'], stdin)
      let reply
      try { reply = JSON.parse(text) }
      catch { throw new Error('Invalid Orca CLI response. Check the CLI version.') }
      if (!reply.ok) {
        const code = reply.error?.code || 'unknown'
        if (args[0] === 'tab' && args[1] === 'create' &&
            (code === 'browser_tab_not_found' || reply.error?.message === 'browser_tab_not_found')) {
          throw new Error('Orca could not create a tab. For separate windows, update Orca to 1.4.313 or later, restart it and retry Alt+P.')
        }
        throw Object.assign(new Error('Orca ' + args.slice(0, 2).join(' ') + ': ' + code), { code })
      }
      return reply.result
    }
  }
}
