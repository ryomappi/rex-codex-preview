import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { executable } from '../src/rex/webkit.ts'

const root = dirname(import.meta.dirname)
const template = readFileSync(join(root, 'rex.lua'), 'utf8').trim()
const begin = '-- BEGIN rex-codex-preview'
const end = '-- END rex-codex-preview'
const block = [begin, template, end].join('\n')

export function updateConfig(text: string, remove: boolean) {
  const start = text.indexOf(begin)
  if (start !== -1 || text.includes(end)) {
    if (
      start < 0 ||
      start !== text.lastIndexOf(begin) ||
      text.indexOf(end) !== text.lastIndexOf(end) ||
      !text.startsWith(block, start) ||
      (start > 0 && text[start - 1] !== '\n') ||
      !['\n', undefined].includes(text[start + block.length])
    )
      throw Error(
        'The managed Rex configuration was edited. Review init.lua before retrying.',
      )
    if (!remove) return text
    return (
      text.slice(0, start) + text.slice(start + block.length).replace(/^\n/, '')
    )
  }
  if (remove || text.includes(template)) return text
  const active = text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
  if (/\bcodex_preview\b/.test(active))
    throw Error('An existing codex_preview action needs manual review.')
  for (const [, key] of active.matchAll(
    /rex\s*\.\s*(?:bind|unbind)\s*\(\s*["']([^"']+)["']/gi,
  )) {
    const parts = key
      .toLowerCase()
      .replace(/\s/g, '')
      .replace(/command|super|meta/g, 'cmd')
      .split('+')
    if (parts.sort().join('+') === 'cmd+m+shift')
      throw Error(
        'Cmd+Shift+M is already configured in Rex. Resolve the conflict in init.lua first.',
      )
  }
  return text + (text && !text.endsWith('\n') ? '\n' : '') + block + '\n'
}

function quote(value: string) {
  return "'" + value.replaceAll("'", "'\\''") + "'"
}

async function setup(remove: boolean) {
  const config = JSON.parse(
    execFileSync('rex', ['config', 'check', '--json'], { encoding: 'utf8' }),
  ) as { path: string }
  const file = config.path
  const bin = join(homedir(), '.local/bin/rex-preview')
  const entry = join(root, 'preview.ts')
  const marker = '# rex-codex-preview ' + JSON.stringify(root)
  const info = lstatSync(bin, { throwIfNoEntry: false })
  const manual =
    info?.isSymbolicLink() && resolve(dirname(bin), readlinkSync(bin)) === entry
  const managed =
    info?.isFile() && readFileSync(bin, 'utf8').split('\n')[1] === marker
  if (info && !manual && !managed)
    throw Error('Refusing to replace an unrelated command at ' + bin)
  const original = existsSync(file) ? readFileSync(file, 'utf8') : ''
  const updated = updateConfig(original, remove)
  if (
    updated !== original &&
    lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()
  )
    throw Error(
      'Rex config is a symlink. Add rex.lua to your dotfiles manually.',
    )
  if (remove && !managed && updated === original) {
    console.log(
      'Nothing managed to remove. Manual installations are preserved.',
    )
    return
  }
  const rex = execFileSync('/bin/sh', ['-c', 'command -v rex'], {
    encoding: 'utf8',
  }).trim()
  const launcher = [
    '#!/bin/sh',
    marker,
    'export PATH=' + quote(dirname(rex)) + ':"$PATH"',
    'exec ' + quote(process.execPath) + ' ' + quote(entry) + ' "$@"',
    '',
  ].join('\n')
  mkdirSync(dirname(file), { recursive: true })
  const tmp = mkdtempSync(join(dirname(file), '.rex-preview-'))
  try {
    const candidate = join(tmp, 'init.lua')
    if (updated !== original) {
      writeFileSync(candidate, updated, { mode: 0o600 })
      execFileSync('rex', ['config', 'check', candidate, '--json'])
    }
    if (!remove) {
      const stamp = join(root, 'node_modules/.rex-preview-lock')
      const lock = readFileSync(join(root, 'package-lock.json'), 'utf8')
      if (
        !existsSync(stamp) ||
        readFileSync(stamp, 'utf8') !== lock ||
        !existsSync(join(root, 'node_modules/mermaid/dist/mermaid.min.js'))
      ) {
        console.log('Installing dependencies...')
        execFileSync(
          'npm',
          [
            'ci',
            '--ignore-scripts',
            '--no-audit',
            '--no-fund',
            '--prefer-offline',
          ],
          { cwd: root, stdio: 'inherit' },
        )
        writeFileSync(stamp, lock)
      }
      console.log('Preparing WebKit. The first build may take a minute...')
      await executable()
      execFileSync(process.execPath, [entry, '--help'])
    }
    if ((existsSync(file) ? readFileSync(file, 'utf8') : '') !== original)
      throw Error('Rex config changed during setup. Retry.')
    if (!remove && !manual) {
      mkdirSync(dirname(bin), { recursive: true })
      writeFileSync(bin, launcher, { flag: managed ? 'w' : 'wx', mode: 0o755 })
    }
    if (updated !== original) {
      try {
        renameSync(candidate, file)
      } catch (error) {
        if (!remove && !info) unlinkSync(bin)
        throw error
      }
    }
    if (remove && managed && !updated.includes(template)) unlinkSync(bin)
    try {
      execFileSync('rex', ['--autostart=false', 'config', 'reload'], {
        stdio: 'pipe',
      })
    } catch {
      console.warn('Rex did not reload. Start Rex or run rex config reload.')
    }
    if (remove)
      console.log(
        'Removed managed entries. Manual entries and project files are preserved.',
      )
    else
      console.log(
        'Ready. Open Rex and press Cmd+Shift+M for Codex Markdown Preview.',
      )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
}
if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2)
  if (args.length > 1 || (args.length && args[0] !== '--uninstall')) {
    console.log('Usage: ./install.sh [--uninstall]')
    process.exit(
      args.length === 1 && ['--help', '-h'].includes(args[0]) ? 0 : 2,
    )
  }
  setup(args[0] === '--uninstall').catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
