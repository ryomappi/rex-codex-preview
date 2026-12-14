import test from 'node:test'
import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import { decorate, kind } from './decorate.js'
import { inputParser, place, upload } from './terminal.js'

test('wheel, click, keyboard and color replies coexist', () => {
  const events = []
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
  ]) {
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
  assert.equal(html.match(/lucide-file-text/g).length, 1)
  assert.ok(!md.render('<script>alert(1)</script>').includes('<script>'))
})

import { help, hints } from './ui.js'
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
    'answers',
    'live',
    'progress',
    'quit',
    'scroll',
    'zoom',
    'reset',
    'reload',
  ]) {
    assert.ok(help.includes(hints(Infinity, [name])))
  }
  assert.doesNotMatch(help, /[^\x20-\x7e\n]/)
})
