#!/usr/bin/env node
import { stdin, stdout, argv } from 'node:process'
import { emitKeypressEvents, type Key } from 'node:readline'
import { execFile } from 'node:child_process'
import { PassThrough } from 'node:stream'
import {
  enable,
  disable,
  query,
  inputParser,
  pointerTracker,
  upload,
  place,
  remove,
} from './terminal.ts'
import { pickerView, pageSize } from './picker-view.ts'
import { SessionPicker, type PickerCommand } from './picker.ts'
import { sessions, Thread, type Session } from './sessions.ts'
import { target, openWeb, hit, loadFile, type LocalDocument } from './links.ts'
import { hints, help, fit } from './ui.ts'
import { findNeovim, canEdit, openNeovim } from './editor.ts'
import { renderer, type Renderer, type Layout } from './render.ts'
import type { Theme } from './code.ts'

type CodexTab = {
  type: 'codex'
  title: 'Codex'
  x: number
  y: number
  last?: string
}
type Tile = { id: number; top: number; bottom: number; x: number }
type PageView = { base: string; x: number; y: number; links: Layout['links'] }
type TabButton = { id: number; from: number; to: number }

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

const editor = findNeovim()
const editorHint = hints(Infinity, ['editor'])
const write = (s: string) => stdout.write(s)
const clear = '\x1b_Ga=d,d=A,q=2\x1b\\\x1b[2J\x1b[H'
const clamp = (x: number, max: number) => Math.max(0, Math.min(x, max))
let visible = 0
let mode: Theme | 'auto' = 'auto',
  detected: Theme = 'dark',
  tile: Tile | null = null,
  serial = 63000,
  pickerFrame: ReturnType<typeof pickerView> | undefined
const theme = () => (mode === 'auto' ? detected : mode)
let footer = '',
  hoverLabel = ''
function bar(row: number, s: string, hover = false) {
  if (row === stdout.rows && !hover) {
    footer = s
    hoverLabel = ''
  }
  write(
    '\x1b[' +
      row +
      ';1H' +
      (theme() === 'light'
        ? '\x1b[48;2;225;237;247m\x1b[38;2;12;84;98m'
        : '\x1b[48;2;28;44;60m\x1b[38;2;146;224;219m') +
      '\x1b[K ' +
      fit(s, stdout.columns - 2) +
      '\x1b[0m',
  )
}
let thread: Thread | null = null,
  current: Session,
  browser: Renderer | undefined,
  index: number | null = null,
  notes = false
let x = 0,
  y = 0,
  font = 16,
  w = 0,
  h = 0,
  scale = 2,
  layout: Layout | undefined,
  cache = '',
  last = '',
  version = 0,
  working = false,
  done = false,
  missing = false
let tabs: (CodexTab | LocalDocument)[] = [],
  active = 0,
  tabButtons: TabButton[] = [],
  pageView: PageView | null = null,
  loading = false
function activeFile() {
  const tab = tabs[active]
  return !tab || tab.type === 'codex' ? null : tab
}
function notice(message: string) {
  if (!done) bar(stdout.rows, message)
}
function tabBar(pct: number, status: string) {
  tabButtons = []
  if (tabs.length <= 1)
    return bar(1, 'Codex  /  ' + status + '   ' + pct + '%   ' + current.title)
  if (stdout.columns < 20) return bar(1, tabs[active].title)
  const slots = Math.max(
    2,
    Math.min(tabs.length, Math.floor((stdout.columns - 6) / 17)),
  )
  const width = Math.min(26, Math.floor((stdout.columns - 6) / slots))
  const start = Math.max(
    1,
    Math.min(active - (slots > 2 ? 1 : 0), tabs.length - slots + 1),
  )
  const ids = [0, ...Array.from({ length: slots - 1 }, (_, i) => start + i)]
  bar(1, '')
  ids.forEach((id, i) => {
    const from = 1 + i * width
    const suffix = id ? ' x ' : '   '
    const selected =
      theme() === 'dark'
        ? '\x1b[48;2;37;112;112m\x1b[97m'
        : '\x1b[48;2;16;94;132m\x1b[97m'
    const normal =
      theme() === 'dark'
        ? '\x1b[48;2;28;44;60m\x1b[37m'
        : '\x1b[48;2;225;237;247m\x1b[30m'
    write(
      '\x1b[1;' +
        from +
        'H' +
        (id === active ? selected : normal) +
        ' ' +
        fit(tabs[id].title, width - 5, width - 4) +
        suffix +
        '\x1b[0m',
    )
    tabButtons.push({ id, from, to: from + width - 1 })
  })
  write('\x1b[1;' + (1 + width * slots) + 'H ' + pct + '%')
}
function switchTab(id: number, anchor = '') {
  if (!tabs[id] || loading) return
  if (tabs[active]) Object.assign(tabs[active], { x, y, last })
  active = id
  const doc = tabs[id]
  goal = null
  x = doc.x || 0
  y = doc.y || 0
  if (doc.type === 'codex') last = doc.last ?? ''
  else {
    last = doc.last ?? doc.text ?? ''
    doc.anchor = anchor
    if (/^L\d+$/.test(anchor)) doc.highlight = anchor
  }
  pageView = null
  draw()
}
function closeTab(id: number) {
  if (!id || loading) return
  if (active === id) switchTab(id - 1)
  tabs.splice(id, 1)
  if (active > id) active--
  draw()
}
async function follow(link: string | LocalDocument, page = 1) {
  if (loading || !thread) return
  const origin = tabs[active]
  try {
    const reload = typeof link !== 'string'
    const dest = reload
      ? { path: link.path, anchor: link.highlight }
      : target(link, pageView?.base ?? thread.cwd)
    if ('url' in dest && dest.url !== undefined) {
      loading = true
      pointer()
      notice('Opening in browser...  ' + dest.url)
      await openWeb(dest.url)
      return
    }
    if (dest.path === undefined) {
      if (!layout) return
      const offset =
        layout.anchors[dest.anchor.toLowerCase()] ?? layout.anchors[dest.anchor]
      if (typeof offset !== 'number') throw Error('Heading not found')
      goal = null
      y = offset
      return draw()
    }
    let id = tabs.findIndex(
      (tab) => tab.type !== 'codex' && tab.path === dest.path,
    )
    if (id < 0 || reload) {
      loading = true
      pointer()
      notice('Loading...  ' + dest.path)
      const doc = await loadFile(dest.path, page)
      if (done || tabs[active] !== origin) return
      if (id < 0) id = tabs.push(doc) - 1
      else {
        cache = ''
        tabs[id] = doc
        if (reload && page !== link.page) x = y = 0
      }
      loading = false
    }
    switchTab(id, dest.anchor)
  } catch (e) {
    notice(
      'Cannot open  ' +
        (e instanceof Error && 'code' in e && e.code === 'ENOENT'
          ? 'File not found'
          : messageOf(e).split('\n')[0]),
    )
  } finally {
    loading = false
    if (!done) pointer()
  }
}

async function editFile(doc: LocalDocument) {
  if (!canEdit(editor, doc) || loading) return
  loading = true
  pointer()
  notice('Opening in Neovim...  ' + doc.path)
  let error
  try {
    await openNeovim(editor, doc)
  } catch (e) {
    error = messageOf(e).split('\n')[0]
  } finally {
    loading = false
  }
  if (done) return
  if (error) notice('Cannot open Neovim  ' + error)
  else draw()
}

function menu() {
  tabs = []
  tabButtons = []
  active = 0
  pageView = null
  list.reload(sessions(), thread ? current.id : list.row?.id)
  write(clear)
  thread = null
  draw()
}
function choose(item: Session) {
  if (!item) return
  tabs = [{ type: 'codex', title: 'Codex', x: 0, y: 0 }]
  active = 0
  pageView = null
  current = item
  thread = new Thread(item.file)
  write(clear)
  index = null
  x = y = 0
  last = cache = ''
  draw()
}
let resizeEpoch = 0
function resize() {
  goal = null
  pageView = null
  // Use logical cell units: Rex scales the placement with its native font zoom.
  w = Math.max(8, stdout.columns * 8)
  h = Math.max(16, (stdout.rows - 2) * 16)
  // Match the physical width of a terminal cell to avoid resampling glyphs.
  const epoch = ++resizeEpoch
  execFile(
    'rex',
    ['block', 'call', 'size'],
    { timeout: 1200 },
    (error, output) => {
      if (done || error || epoch !== resizeEpoch) return
      try {
        const size: unknown = JSON.parse(output)
        if (
          !size ||
          typeof size !== 'object' ||
          !('cell_width_px' in size) ||
          !('cell_height_px' in size)
        )
          return
        const { cell_width_px, cell_height_px } = size
        if (
          typeof cell_width_px === 'number' &&
          cell_width_px >= 6 &&
          cell_width_px <= 32 &&
          cell_height_px === cell_width_px * 2 &&
          scale !== cell_width_px / 8
        ) {
          scale = cell_width_px / 8
          tile = null
          draw()
        }
      } catch {}
    },
  )
  tile = null
  draw()
}
let pendingSearch: NodeJS.Immediate | null = null
function pickerAction(command: PickerCommand, index?: number) {
  switch (command) {
    case 'paint':
      return draw()
    case 'ignore':
      return
    case 'typing':
      pendingSearch ??= setImmediate(() => {
        pendingSearch = null
        if (!thread && !done) draw()
      })
      return
    case 'view':
      list.toggleView()
      break
    case 'agents':
      list.toggleAgents()
      break
    case 'search':
      list.editing = true
      break
    case 'activate': {
      const session = list.activate(index)
      if (session) return choose(session)
      break
    }
    default:
      command satisfies never
  }
  draw()
}
function picker() {
  if (visible) write(remove(visible))
  visible = 0
  tile = null
  const light = theme() === 'light'
  const surface = light
    ? '\x1b[48;2;253;253;255m\x1b[38;2;36;47;65m'
    : '\x1b[48;2;16;21;30m\x1b[38;2;219;228;239m'
  const muted = light ? '\x1b[38;2;84;104;130m' : '\x1b[38;2;149;170;196m'
  const accent = light ? '\x1b[38;2;0;100;109m' : '\x1b[38;2;121;223;206m'
  const colors = { normal: '', muted, accent }
  pickerFrame = pickerView(list, stdout.columns, stdout.rows, mode)
  pickerFrame.lines.forEach(({ text, style }, i) => {
    if (style === 'bar') bar(i + 1, text)
    else
      write(
        '\x1b[' +
          (i + 1) +
          ';1H' +
          surface +
          colors[style] +
          '\x1b[K ' +
          fit(text, stdout.columns - 2) +
          '\x1b[0m',
      )
  })
}
async function draw() {
  version++
  if (working || done || !w) return
  working = true
  if (!pageView) pointer()
  try {
    let v
    do {
      v = version
      if (!thread) {
        picker()
        continue
      }
      thread.update()
      const { answers, note } = thread
      const showNote = !!note && index === null && (notes || !answers.length)
      const n =
        index === null ? answers.length - 1 : clamp(index, answers.length - 1)
      const doc = activeFile()
      const base =
        doc?.base ?? (showNote ? thread.cwd : (thread.bases[n] ?? thread.cwd))
      const text = doc
        ? (doc.text ?? '')
        : showNote
          ? note
          : answers[n] || 'Waiting for an answer...'
      const status =
        (index === null ? 'Live' : 'Paused') +
        '  ' +
        (showNote ? 'In progress' : n + 1 + '/' + answers.length) +
        (note && !showNote ? '  ' + hints(Infinity, ['progress']) : '')
      const palette = theme()
      const key = JSON.stringify([
        w,
        h,
        scale,
        font,
        palette,
        doc?.path,
        doc?.page,
        doc?.highlight,
        text,
      ])
      if (!browser || !layout || cache !== key) {
        if (!browser) bar(1, 'Codex  /  Starting renderer...')
        browser ??= await renderer()
        if (done) {
          await browser.close()
          return
        }
        const previous = layout
        const next = await browser.layout(text, w, h, scale, font, palette, doc)
        if (done) return
        if (v !== version && (!thread || doc !== activeFile())) {
          cache = ''
          continue
        }
        layout = next
        if (previous && text === last && pageView)
          y = Math.round((y * layout.height) / previous.height)
        tile = null
        cache = key
        if (text !== last) {
          goal = null
          x = y = 0
        }
        last = text
      }
      if (done) return
      if (v !== version) continue
      if (doc?.anchor) {
        const offset =
          layout.anchors[doc.anchor] ?? layout.anchors[doc.anchor.toLowerCase()]
        if (typeof offset === 'number') y = offset
        doc.anchor = ''
      }
      x = clamp(x, layout.width - w)
      y = clamp(y, layout.height - h)
      // Reuse a tall strip in terminal memory. A wheel tick only moves its crop.
      let packet = ''
      if (!tile || tile.x !== x || y < tile.top || y + h > tile.bottom) {
        const height = Math.max(
          h,
          Math.min(layout.height, h * 4, Math.floor(6144 / scale)),
        )
        const top = clamp(
          y - Math.floor((height - h) / 2),
          layout.height - height,
        )
        const origin = x,
          renderedScale = scale
        const png = await browser.shot(x, top, height)
        if (done) return
        if (
          v !== version &&
          (!thread ||
            doc !== activeFile() ||
            origin !== x ||
            renderedScale !== scale ||
            y < top ||
            y + h > top + height ||
            cache !== key)
        )
          continue
        const id = ++serial
        packet = upload(png, id)
        tile = { id, top, bottom: top + height, x }
      }
      if (visible && visible !== tile.id) packet += remove(visible)
      visible = tile.id
      write(
        packet +
          place(
            tile.id,
            Math.round((y - tile.top) * scale),
            w * scale,
            h * scale,
            stdout.columns,
            stdout.rows - 2,
          ),
      )
      const pct = Math.round(((y + h) / Math.max(layout.height, h)) * 100)
      pageView = { base, x, y, links: layout.links }
      tabBar(pct, status)
      const width = stdout.columns - 2
      if (doc) {
        const page = doc.pages ? 'PDF ' + doc.page + '/' + doc.pages + '  ' : ''
        const keys = hints(
          width - page.length,
          doc.pages
            ? ['pages', 'tabs', 'close']
            : canEdit(editor, doc)
              ? ['editor', 'tabs', 'close']
              : ['tabs', 'close'],
        )
        bar(stdout.rows, page + keys + '  ' + doc.path)
      } else {
        bar(
          stdout.rows,
          hints(
            width,
            ['scroll', 'zoom', 'theme', 'sessions', 'quit', 'answers', 'live'],
            mode,
          ),
        )
      }
    } while (v !== version && !done)
  } catch (e) {
    if (!done) {
      pageView = null
      tabButtons = []
      tile = null
      write(clear)
      bar(1, 'Error: ' + messageOf(e))
      bar(
        stdout.rows,
        hints(stdout.columns - 2, [
          active ? 'close' : 'sessions',
          'reload',
          'quit',
        ]),
      )
      cache = ''
    }
  } finally {
    working = false
    if (!done) pointer()
  }
}
async function quit() {
  if (done) return
  done = true
  clearInterval(timer)
  clearInterval(appearance)
  clearTimeout(frame)
  stdin.setRawMode(false)
  stdin.pause()
  if (visible) write(remove(visible))
  write(disable + clear + '\x1b[?25h\x1b[?1049l')
  await browser?.close()
}
function keypress(str: string | undefined, key: Key) {
  if (done) return
  goal = null
  if (key.ctrl && key.name === 'c') return quit()
  if (!thread) {
    const command = list.key(str, key, pageSize(stdout.rows))
    if (command) return pickerAction(command)
  }
  if (str === 'q' || key.name === 'escape') return quit()
  if (loading) return
  if (thread && key.name === 'tab')
    return switchTab(
      (active + (key.shift ? -1 : 1) + tabs.length) % tabs.length,
    )
  const doc = activeFile()
  if (doc) {
    if (str === 'n') return editFile(doc)
    if (str === 'w') return closeTab(active)
    if (str === 'r') return follow(doc, doc.page)
    if (str === '[' || str === ']') {
      if (doc.pages) {
        const page = doc.page + (str === '[' ? -1 : 1)
        if (page >= 1 && page <= doc.pages) return follow(doc, page)
      }
      return
    }
    if (str === 'f' || str === 'c') switchTab(0)
  }
  if (str === 't') {
    mode =
      mode === 'auto'
        ? detected === 'dark'
          ? 'light'
          : 'dark'
        : mode === (detected === 'dark' ? 'light' : 'dark')
          ? detected
          : 'auto'
    if (mode === 'auto') refreshTheme()
    return draw()
  }
  if (str === 's' || (!thread && str === 'r')) return menu()
  if (!thread) return
  const end = thread.answers.length - 1
  if (str === '[' || str === ']')
    index = clamp((index ?? end) + (str === '[' ? -1 : 1), end)
  else if (str === 'f') index = null
  else if (str === 'c') {
    notes = !notes
    index = null
  } else if (str === 'g') y = 0
  else if (str === 'G') y = Infinity
  else if (str === '0') font = 16
  else if (str === '+' || str === '=' || str === '-')
    font = Math.min(32, Math.max(10, font + (str === '-' ? -2 : 2)))
  else if (str === 'r') cache = ''
  else if (key.name === 'left' || key.name === 'right')
    x += key.name === 'left' ? -80 : 80
  else {
    const scroll: Record<string, number> = {
      up: -48,
      down: 48,
      j: 48,
      k: -48,
      pageup: 32 - h,
      pagedown: h - 32,
      space: h - 32,
    }
    const dy = scroll[key.name ?? '']
    if (!dy) return
    y += dy
  }
  draw()
}
if (argv[2] === '--help') {
  console.log(help)
  process.exit(0)
}
if (!stdin.isTTY || !stdout.isTTY)
  throw Error('Run this command in a Rex terminal')
const id = argv[2] === '--pick' ? null : argv[2] || process.env.CODEX_THREAD_ID
const list = new SessionPicker(sessions())
const match = id && list.items.find((item) => item.id === id)
if (id && !match) throw Error('Session not found')
write('\x1b[?1049h\x1b[?25l')
const keys = new PassThrough()
emitKeypressEvents(keys)
stdin.setRawMode(true)
keys.on('keypress', keypress)
let frame: NodeJS.Timeout | undefined,
  goal: number | null = null
function animate() {
  frame = undefined
  if (done) return
  if (goal !== null) {
    const gap = goal - y
    y += Math.sign(gap) * Math.ceil(Math.abs(gap) * 0.42)
    if (y === goal) goal = null
    else frame = setTimeout(animate, 16)
  }
  draw()
}
// Hover and click share one hit test against the last displayed frame.
const trackPointer = pointerTracker(write, (col, row) => {
  const doc = activeFile()
  if (
    !loading &&
    !done &&
    row === stdout.rows &&
    col >= 2 &&
    col <= editorHint.length + 1 &&
    footer.startsWith(editorHint) &&
    doc &&
    canEdit(editor, doc)
  ) {
    return { label: editorHint + '  ' + doc.path, run: () => editFile(doc) }
  }
  if (
    loading ||
    done ||
    col < 1 ||
    col > stdout.columns ||
    row < 1 ||
    row >= stdout.rows
  )
    return
  if (!thread) {
    const target = pickerFrame?.hit(col, row)
    if (target)
      return {
        label: target.label,
        run: () => pickerAction(target.command, target.index),
      }
  } else if (row === 1) {
    const item = tabButtons.find((t) => col >= t.from && col <= t.to)
    if (item && tabs[item.id]) {
      const title = tabs[item.id].title
      return item.id && col >= item.to - 2
        ? { label: 'Close tab  ' + title, run: () => closeTab(item.id) }
        : { label: 'Switch tab  ' + title, run: () => switchTab(item.id) }
    }
  } else if (pageView) {
    const href = hit(pageView.links, col, row, pageView.x, pageView.y)
    if (href) return { label: 'Open  ' + href, run: () => follow(href) }
  }
})
function pointer(col?: number, row?: number) {
  const action = trackPointer(col, row)
  const next = !thread && list.editing ? '' : (action?.label ?? '')
  // Keep a visible hover response on clients that ignore OSC 22.
  if (hoverLabel !== next) {
    hoverLabel = next
    bar(stdout.rows, next || footer, true)
  }
  return action?.run
}
function mouse(button: number, col: number, row: number) {
  if (done) return
  const code = button & ~28
  const action = pointer(col, row)
  if (code === 0) {
    goal = null
    return action?.()
  }
  if (code < 64 || code > 67) return
  const direction = code % 2 ? 1 : -1
  if (!thread) list.move(direction)
  else if (layout) {
    if (code >= 66 || button & 4)
      x = clamp(x + direction * 36, layout.width - w)
    else goal = clamp((goal ?? y) + direction * 32, layout.height - h)
  }
  frame ??= setTimeout(animate, 5)
}
let terminalColor = false
function applyTheme(color: Theme) {
  if (done || detected === color) return
  detected = color
  if (mode === 'auto') draw()
}
function refreshTheme() {
  if (done || mode !== 'auto') return
  write(query)
  if (!terminalColor && process.platform === 'darwin') {
    execFile(
      '/usr/bin/defaults',
      ['read', '-g', 'AppleInterfaceStyle'],
      { timeout: 1000 },
      (err, value) => {
        if (!terminalColor)
          applyTheme(value?.trim() === 'Dark' ? 'dark' : 'light')
      },
    )
  }
}
const appearance = setInterval(refreshTheme, 10000)
stdin.on(
  'data',
  inputParser(
    (s) => keys.write(s),
    mouse,
    (color) => {
      if (done) return
      if (!color) return write(query)
      terminalColor = true
      applyTheme(color)
    },
  ),
)
write(enable)
refreshTheme()
stdout.on('resize', resize)
for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT']) process.on(signal, quit)
const timer = setInterval(() => {
  if (!thread || working || active) return
  try {
    const n = thread.answers.length,
      old = thread.note
    thread.update()
    if (missing || thread.answers.length !== n || old !== thread.note) {
      missing = false
      draw()
    }
  } catch {
    if (!missing) {
      missing = true
      draw()
    }
  }
}, 800)
if (match) choose(match)
resize()
