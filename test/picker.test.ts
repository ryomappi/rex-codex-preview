import { pickerView } from '../src/session/picker-view.ts'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { SessionPicker } from '../src/session/picker.ts'
import { metadata, type Session } from '../src/session/sessions.ts'
import { inputParser } from '../src/rex/terminal.ts'

const time = new Date(2026, 11, 14, 16, 32).getTime()
const items: Session[] = [
  {
    time,
    id: '1abc',
    file: '1abc.jsonl',
    title: '図表の検証',
    cwd: '/alpha/project',
    branch: 'feature/ui',
  },
  {
    time,
    id: '2def',
    file: '2def.jsonl',
    title: 'Guardian review',
    cwd: '/alpha/project',
    kind: 'Review',
  },
  {
    time,
    id: '3ghi',
    file: '3ghi.jsonl',
    title: '図表の修正',
    cwd: '/beta/project',
    branch: 'main',
  },
  {
    time,
    id: '4jkl',
    file: '4jkl.jsonl',
    title: 'Other',
    cwd: '/alpha/project',
    branch: 'main',
  },
  {
    time,
    id: '5mno',
    file: '5mno.jsonl',
    title: 'Task',
    cwd: '/other',
    kind: 'Agent',
  },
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
  assert.equal(p.row?.id, '3ghi')
  p.setQuery('guardian')
  assert.equal(p.count, 0)
  p.move(1)
  assert.equal(p.rows.length, 0)
  assert.equal(p.row?.id, undefined)
  p.toggleAgents()
  assert.equal(p.row?.id, '2def')
  p.setQuery('')
  assert.equal(p.count, 5)
})
test('group by full directory, keep selection on reload, expand when filtering', () => {
  const p = new SessionPicker(items)
  p.toggleView()
  assert.deepEqual(
    p.rows.filter((r) => r.group === true).map((r) => r.count),
    [2, 1],
  )
  p.fold(true)
  assert.equal(p.row?.group && p.row.closed, true)
  assert.equal(p.rows.length, 3)
  p.setQuery('図表')
  assert.equal(p.row?.id, '1abc')
  p.move(Infinity)
  assert.equal(p.visible(2)[1].id, '3ghi')
  p.reload([...items].reverse())
  assert.equal(p.row?.id, '3ghi')
  p.toggleView()
  assert.equal(p.row?.id, '3ghi')
  p.move(-Infinity)
  assert.equal(p.visible(2)[0].id, p.row?.id)
})
test('sessions with missing metadata remain visible in a fallback folder', () => {
  const p = new SessionPicker([{ time, id: 'a', file: 'a.jsonl', title: 'A' }])
  p.toggleView()
  assert.equal(p.row?.folder, 'Unknown folder')
  assert.equal(p.activate()?.file, 'a.jsonl')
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
test('picker returns shared commands without applying them', () => {
  const p = new SessionPicker(items)
  assert.equal(p.key('a', { name: 'a' }), 'agents')
  assert.equal(p.key('/', {}), 'search')
  assert.equal(p.all, false)
  assert.equal(p.editing, false)
  for (const name of ['q', 'escape', 't', 'r', 's'])
    assert.equal(p.key(name, { name }), undefined)
  p.editing = true
  assert.equal(p.key('', { name: 'tab' }), 'view')
  assert.equal(p.key('', { name: 'return' }), 'activate')
  assert.equal(p.key('', { name: 'f', ctrl: true }), 'search')
  assert.equal(p.tree, false)
  assert.equal(p.editing, true)
})
test('search keeps shortcuts literal and deletes a Unicode code point', () => {
  const p = new SessionPicker(items)
  p.editing = true
  for (const name of 'qjka/😀') assert.equal(p.key(name, { name }), 'typing')
  assert.equal(p.key('', { name: 'backspace' }), 'typing')
  assert.equal(p.key('', { name: 'j', ctrl: true }), 'ignore')
  assert.equal(p.key('k', { name: 'k', meta: true }), 'ignore')
  assert.equal(p.query, 'qjka/')
  assert.equal(p.key('', { name: 'u', ctrl: true }), 'typing')
  assert.equal(p.query, '')
  assert.equal(p.key('', { name: 'escape' }), 'paint')
  assert.equal(p.editing, false)
  p.setQuery('beta')
  assert.equal(p.key('', { name: 'escape' }), 'paint')
  assert.equal(p.query, '')
})
test('picker navigates while searching and reserves j/k for normal mode', () => {
  const p = new SessionPicker(items)
  assert.equal(p.key('j', { name: 'j' }), 'paint')
  assert.equal(p.selected, 1)
  p.key('k', { name: 'k' })
  assert.equal(p.selected, 0)
  p.editing = true
  assert.equal(p.key('', { name: 'pagedown' }, 2), 'paint')
  assert.equal(p.selected, 2)
  p.key('', { name: 'up' })
  assert.equal(p.selected, 1)
  p.toggleView()
  p.key('', { name: 'left' })
  assert.equal(p.row?.group && p.row.closed, true)
  p.key('', { name: 'right' })
  assert.equal(p.row?.group && p.row.closed, false)
})

test('the displayed session opens after scrolling and survives a reload', () => {
  const p = new SessionPicker(items)
  p.move(Infinity)
  const view = pickerView(p, 42, 6, 'auto')
  assert.match(view.lines[3].text, /Other$/)
  const hit = view.hit(5, 4)
  assert.equal(hit?.command, 'activate')
  assert.equal(hit.label, 'Open  Other')
  assert.equal(p.activate(hit.index)?.id, '4jkl')
  assert.equal(view.hit(5, 5), undefined)
  p.reload([...items].reverse())
  assert.equal(p.row?.id, '4jkl')
})
test('folder and session headers have matching keyboard and mouse actions', () => {
  const p = new SessionPicker(items)
  for (const tree of [false, true]) {
    if (tree) p.toggleView()
    const view = pickerView(p, 80, 10, 'auto')
    const labels = view.lines[0].text
    assert.equal(
      view.hit(labels.indexOf('[') + 2, 1)?.command,
      p.key('', { name: 'tab' }),
    )
    assert.equal(
      view.hit(labels.lastIndexOf('[') + 2, 1)?.command,
      p.key('a', { name: 'a' }),
    )
    assert.equal(view.hit(4, 2)?.command, p.key('/', {}))
  }
  const group = pickerView(p, 80, 10, 'auto').hit(6, 3)
  assert.equal(group?.command, 'activate')
  assert.equal(p.activate(group.index), undefined)
  assert.equal(p.row?.group && p.row.closed, true)
  assert.match(pickerView(p, 80, 10, 'auto').hit(6, 3)?.label ?? '', /^Expand/)
})
