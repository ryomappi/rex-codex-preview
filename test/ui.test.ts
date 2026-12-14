import test from 'node:test'
import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import { decorate, kind } from '../src/render/decorate.ts'
import { inputParser, place, upload } from '../src/rex/terminal.ts'

test('wheel, click, keyboard and color replies coexist', () => {
  const events: (string | null | number[])[] = []
  const feed = inputParser(
    (k) => events.push(k),
    (...mouse) => events.push(mouse),
    (color) => events.push(color),
  )
  feed('\x1b[<65;2;')
  feed('3M\x1b[<0;4;5M\x1b[<0;4;5m\x1b]11;rgb:ffff/ffff/ffff\x1b\\j')
  feed('\x1b]11;rgb:10/10/10\x07\x1b[?997;1n')
  assert.deepEqual(events, [[65, 2, 3], [0, 4, 5], 'light', 'j', 'dark', null])
})
test('scrolling uses a compact crop command with a stable placement', () => {
  const packet = upload(Buffer.alloc(40000), 12)
  assert.match(packet, /a=t,f=100/)
  for (const y of [0, 30, 100]) {
    const cmd = place(12, y, 1000, 800, 80, 24)
    assert.ok(cmd.length < 100)
    assert.ok(cmd.includes('i=12,p=1,x=0,y=' + y + ','))
  }
})
test('context icons and markdown isolation', () => {
  const md = new MarkdownIt({ linkify: true })
  decorate(md)
  for (const [path, k] of [
    ['main.rs:44', 'file-code'],
    ['/tmp/図.png', 'file-image'],
    ['~/docs/', 'folder'],
    ['README.md', 'file-text'],
    ['npm test', 'terminal'],
    ['⌘+M', 'keyboard'],
    ['https://github.com/a/b/pull/12', 'git-pull-request'],
    ['1.23', null],
  ] satisfies [string, string | null][]) {
    assert.equal(kind(path), k)
  }
  const html = md.render(
    '> [!NOTE]\n> Hello\n\n- [x] done\n\n[docs](/a/b/file.md)\n\nmain.rs\n\n~~~sh\necho README.md\n~~~',
  )
  for (const name of [
    'info',
    'square-check',
    'file-text',
    'file-code',
    'terminal',
  ])
    assert.ok(html.includes('lucide-' + name), name)
  assert.equal(html.match(/lucide-file-text/g)?.length, 1)
  assert.ok(!md.render('<script>alert(1)</script>').includes('<script>'))
})

import { help, hints, historyKey, type Action } from '../src/ui.ts'
test('footers share English action names with help and fit narrow panes', () => {
  assert.equal(hints(25, ['tabs', 'close']), 'Tab Switch tab')
  assert.equal(
    hints(50, ['theme', 'reload'], 'dark'),
    't Theme (Dark)  r Reload',
  )
  for (const name of [
    'click',
    'enter',
    'sessions',
    'tabs',
    'close',
    'theme',
    'pages',
    'previous',
    'next',
    'live',
    'progress',
    'quit',
    'scroll',
    'zoom',
    'reset',
    'reload',
  ] satisfies Action[]) {
    assert.ok(help.includes(hints(Infinity, [name])))
  }
  assert.doesNotMatch(help, /[^\x20-\x7e\n]/)
})

import { enable, disable, pointerTracker } from '../src/rex/terminal.ts'
test('motion changes the pointer only at target boundaries and never activates a link', () => {
  const out: string[] = []
  let clicked = 0,
    offset = 0
  const track = pointerTracker(
    (s) => out.push(s),
    (c, r) => (r + offset === 3 && c < 10 ? () => clicked++ : undefined),
  )
  const feed = inputParser(
    () => {},
    (button, c, r) => {
      const action = track(c, r)
      if (button === 0) action?.()
    },
    () => {},
  )
  feed('\x1b[<35;4;3M\x1b[<35;5;3M\x1b[<32;6;3M')
  assert.equal(clicked, 0)
  assert.deepEqual(out, ['\x1b]22;pointer\x1b\\'])
  offset = 1
  track()
  assert.equal(out.at(-1), '\x1b]22;default\x1b\\')
  feed('\x1b[<0;4;2M\x1b[<0;4;2m\x1b[<35;10;2M')
  assert.equal(clicked, 1)
  assert.equal(out.length, 4)
  assert.ok(
    enable.includes('?1003h') &&
      disable.includes('?1003l') &&
      disable.includes(']22;\x1b\\'),
  )
})

test('history clicks follow the visible footer on narrow panes', () => {
  const keys = ['previous', 'next', 'live'] as const
  const wide = hints(40, keys)
  assert.equal(historyKey(wide, 2), '[')
  assert.equal(historyKey(wide, 13), undefined)
  assert.equal(historyKey(wide, 14), ']')
  assert.equal(historyKey(wide, 22), 'f')
  assert.equal(historyKey(hints(8, keys), 2), ']')
  assert.equal(historyKey(hints(8, keys), 22), undefined)
})

import { bodyFrame } from '../src/ui.ts'
test('preview margins keep graphics clear of controls on short and tall panes', () => {
  for (const height of [5, 15, 16, 25, 55]) {
    const { first, rows, inset } = bodyFrame(height)
    assert.equal(first, height < 16 ? 2 : 3)
    assert.equal(first + rows - 1, height - inset)
    assert.ok(
      place(1, 0, 320, rows * 16, 40, rows, first).startsWith(
        '\x1b[' + first + ';1H',
      ),
    )
  }
})

import { tabBar } from '../src/rex/bars.ts'
test('tab click targets follow active tabs and leave room for progress', () => {
  const options = {
    columns: 48,
    rows: 20,
    theme: 'dark' as const,
    active: 5,
    pct: 100,
    title: 'Thread',
    status: 'Live',
    tabs: Array.from({ length: 6 }, (_, i) => ({ title: 'tab' + i })),
  }
  const { text, buttons } = tabBar(options)
  assert.deepEqual(
    buttons.map((b) => b.id),
    [0, 5],
  )
  assert.ok(buttons[0].to < buttons[1].from)
  assert.ok(buttons[1].to < options.columns - 4)
  assert.ok(text.includes('100%'))
  const compact = tabBar({ ...options, columns: 18 })
  assert.ok(compact.text.includes('tab5'))
  assert.deepEqual(compact.buttons, [])
})
