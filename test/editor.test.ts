import assert from 'node:assert/strict'
import test from 'node:test'
import { findNeovim, canEdit, openNeovim } from '../src/rex/editor.ts'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('Neovim is optional and only executable PATH entries are used', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rex-editor-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  assert.equal(findNeovim(dir), undefined)
  writeFileSync(join(dir, 'nvim'), '#!/bin/sh\n', { mode: 0o755 })
  assert.equal(findNeovim(':' + dir), join(dir, 'nvim'))
  assert.equal(canEdit(undefined, { type: 'source', path: '/a' }), false)
})
test('Neovim receives a literal path, a numeric line and no shell', async () => {
  const editor = '/bin/nvim'
  const doc = {
    type: 'source',
    base: '/tmp',
    path: '/tmp/-a $(echo hi).js',
    highlight: 'L77',
  } as const
  const calls: [string, string[]][] = []
  const launch = (...args: [string, string[]]) => calls.push(args)
  await openNeovim(editor, doc, launch)
  assert.deepEqual(calls[0], [
    'rex',
    [
      'run',
      '--shell=none',
      '--cwd',
      '/tmp',
      '--',
      editor,
      '+77',
      '--',
      doc.path,
    ],
  ])
  await openNeovim(
    editor,
    { ...doc, type: 'markdown', highlight: 'L1|quit' },
    launch,
  )
  assert.deepEqual(calls[1][1].slice(-3), [editor, '--', doc.path])
  for (const type of ['directory', 'image', undefined] as const)
    await assert.rejects(openNeovim(editor, { ...doc, type }, launch))
  assert.equal(calls.length, 2)
})
