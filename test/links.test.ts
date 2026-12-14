import { test } from 'node:test'
import assert from 'node:assert/strict'
import { target, openWeb, hit, loadFile } from '../src/links.ts'
import { Thread } from '../src/session/sessions.ts'
import fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('web targets only go through the macOS default handler as one argument', async () => {
  const calls: [string, string[]][] = []
  const launch = (...args: [string, string[]]) => calls.push(args)
  const url = 'https://example.org/path?a=1&b=2#heading'
  await openWeb(url, launch)
  for (const bad of [
    'file:///tmp/a',
    'javascript:alert(1)',
    'data:text/html,abc',
    'https://user:pw@host',
    'mailto:a@example.org',
    '-a',
  ]) {
    await assert.rejects(openWeb(bad, launch))
  }
  assert.deepEqual(calls, [['/usr/bin/open', [url]]])
})
test('local links, source lines and coordinates', async () => {
  assert.deepEqual(target('source.js:77', '/tmp'), {
    path: '/tmp/source.js',
    anchor: 'L77',
  })
  assert.deepEqual(target('../a%20b.ts:23:4', '/tmp/src'), {
    path: '/tmp/a b.ts',
    anchor: 'L23',
  })
  assert.deepEqual(target('file:///tmp/test.md#heading', '/'), {
    path: '/tmp/test.md',
    anchor: 'heading',
  })
  assert.deepEqual(target('#abc', '/'), { anchor: 'abc' })
  const links = [{ href: 'a', top: 320, bottom: 340, left: 80, right: 148 }]
  assert.equal(hit(links, 6, 2, 40, 320)?.href, 'a')
  assert.equal(hit(links, 6, 1, 40, 320), undefined)
  assert.equal((await loadFile(import.meta.dirname)).type, 'directory')
  assert.equal(
    (await loadFile(join(import.meta.dirname, '../README.md'))).type,
    'markdown',
  )
  assert.equal(
    (await loadFile(join(import.meta.dirname, '../assets/sample.png'))).type,
    'image',
  )
})
test('answers preserve their original working directories', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'preview-test-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'log')
  const msg = {
    type: 'response_item',
    payload: {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'hello' }],
    },
  }
  fs.writeFileSync(
    file,
    [
      { type: 'session_meta', payload: { cwd: '/a' } },
      msg,
      { type: 'turn_context', payload: { cwd: '/b' } },
      msg,
    ]
      .map((x) => JSON.stringify(x))
      .join('\n') + '\n',
  )
  const thread = new Thread(file)
  thread.update()
  assert.deepEqual(
    thread.turns.map((t) => t.base),
    ['/a', '/b'],
  )
})
