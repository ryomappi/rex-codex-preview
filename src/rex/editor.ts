import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Launch, LocalDocument } from '../links.ts'

const run = promisify(execFile)

export function findNeovim(path = process.env.PATH ?? '') {
  for (const directory of path.split(delimiter)) {
    if (!isAbsolute(directory)) continue
    const file = join(directory, 'nvim')
    try {
      accessSync(file, constants.X_OK)
      if (statSync(file).isFile()) return file
    } catch {
      /* Not installed here. */
    }
  }
}

type EditorTarget = Partial<Pick<LocalDocument, 'type' | 'path'>>

export function canEdit(editor: string | undefined, doc: EditorTarget | undefined) {
  return Boolean(
    editor &&
    (doc?.type === 'source' || doc?.type === 'markdown') &&
    doc.path &&
    isAbsolute(doc.path),
  )
}

export async function openNeovim(
  editor: string | undefined,
  doc: EditorTarget & Pick<LocalDocument, 'path' | 'base' | 'highlight'>,
  launch: Launch = run,
) {
  if (!editor || !canEdit(editor, doc))
    throw Error('Neovim is unavailable for this file')
  const line = /^L([1-9]\d*)$/.exec(doc.highlight ?? '')?.[1]
  // Rex inherits the session from REX_BLOCK. Keep the path out of shell and Ex syntax.
  await launch('rex', [
    'run',
    '--shell=none',
    '--cwd',
    doc.base,
    '--',
    editor,
    ...(line ? ['+' + line] : []),
    '--',
    doc.path,
  ])
}
