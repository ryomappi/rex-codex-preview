import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SessionPicker } from './picker.js'
import { metadata } from './sessions.js'
import { inputParser } from './terminal.js'

const time = new Date(2026, 11, 14, 16, 32).getTime()
const items = [
  {
    time,
    id: '1abc',
    title: '図表の検証',
    cwd: '/alpha/project',
    branch: 'feature/ui',
  },
  {
    time,
    id: '2def',
    title: 'Guardian review',
    cwd: '/alpha/project',
    kind: 'Review',
  },
  {
    time,
    id: '3ghi',
    title: '図表の修正',
    cwd: '/beta/project',
    branch: 'main',
  },
  { time, id: '4jkl', title: 'Other', cwd: '/alpha/project', branch: 'main' },
  { time, id: '5mno', title: 'Task', cwd: '/other', kind: 'Agent' },
]
test('normalized AND search across metadata and optional automated sessions', () => {
  const p = new SessionPicker(items)
  assert.equal(p.count, 3)
  p.setQuery('図表　ＦＥＡＴＵＲＥ 1AB 2026-12-14')
  assert.deepEqual(
    p.rows.map((x) => x.id),
    ['1abc'],
  )
  p.setQuery('beta/ 12/14 MAIN')
  assert.equal(p.row.id, '3ghi')
  p.setQuery('guardian')
  assert.equal(p.count, 0)
  p.move(1)
  assert.equal(p.row, undefined)
  p.toggleAgents()
  assert.equal(p.row.id, '2def')
  p.setQuery('')
  assert.equal(p.count, 5)
})
test('group by full directory, keep selection on reload, expand when filtering', () => {
  const p = new SessionPicker(items)
  p.toggleView()
  assert.deepEqual(
    p.rows.filter((r) => r.group).map((r) => r.count),
    [2, 1],
  )
  p.fold(true)
  assert.equal(p.row.closed, true)
  assert.equal(p.rows.length, 3)
  p.setQuery('図表')
  assert.equal(p.row.id, '1abc')
  p.move(Infinity)
  assert.equal(p.visible(2)[1].id, '3ghi')
  p.reload([...items].reverse())
  assert.equal(p.row.id, '3ghi')
  p.toggleView()
  assert.equal(p.row.id, '3ghi')
  p.move(-Infinity)
  assert.equal(p.visible(2)[0].id, p.row.id)
})
test('metadata reads only the header and tolerates incomplete records', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rex-header-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'log')
  writeFileSync(
    path,
    JSON.stringify({
      type: 'session_meta',
      payload: {
        cwd: '/tmp/図',
        git: { branch: 'test' },
        thread_source: 'subagent',
      },
    }) + '\ninvalid',
  )
  assert.deepEqual(metadata(path), {
    cwd: '/tmp/図',
    branch: 'test',
    kind: 'Agent',
  })
  writeFileSync(path, '{"type":')
  assert.deepEqual(metadata(path), {})
})
test('UTF-8 search input survives packet boundaries', () => {
  let input = ''
  const feed = inputParser(
    (s) => (input += s),
    () => {},
    () => {},
  )
  for (const byte of Buffer.from('/図表')) feed(Buffer.from([byte]))
  assert.equal(input, '/図表')
})
