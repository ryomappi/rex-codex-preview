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
import { HistoryView } from './history.ts'
import { SessionPicker, type PickerCommand } from './picker.ts'
import { sessions, Thread, type Session } from './sessions.ts'
import { target, openWeb, hit, loadFile, type LocalDocument } from './links.ts'
import { bodyFrame, hints, help, fit, historyKey } from './ui.ts'
import { findNeovim, canEdit, openNeovim } from './editor.ts'
import type { Renderer, Layout } from './render.ts'
import { watch, type FSWatcher } from 'node:fs'
import { trackPane, type NativeEvent, type Pane } from './pane.ts'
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
const barColor = () =>
  theme() === 'light'
    ? '\x1b[48;2;225;237;247m\x1b[38;2;12;84;98m'
    : '\x1b[48;2;28;44;60m\x1b[38;2;146;224;219m'
function bar(row: number, s: string, hover = false) {
  if (row === stdout.rows && !hover) {
    footer = s
    hoverLabel = ''
  }
  write(
    '\x1b[' +
      row +
      ';1H' +
      barColor() +
      '\x1b[K ' +
      fit(s, stdout.columns - 2) +
      '\x1b[0m',
  )
}
let thread: Thread | null = null,
  current: Session,
  browser: Renderer | undefined,
  history = new HistoryView(),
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
  if (bodyFrame(stdout.rows).inset === 2) {
    const surface = theme() === 'light' ? '253;253;255' : '16;21;30'
    write(
      '\x1b[48;2;' +
        surface +
        'm\x1b[2;1H\x1b[K\x1b[' +
        (stdout.rows - 1) +
        ';1H\x1b[K\x1b[0m',
    )
  }
  if (tabs.length <= 1) {
    const header = stdout.columns >= 48 ? 'Codex   |   ' + status : status
    return bar(
      1,
      stdout.columns > header.length + 12
        ? header + '   |   ' + current.title
        : header,
    )
  }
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
    const from = 2 + i * width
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
        fit(tabs[id].title, width - 6, width - 5) +
        suffix +
        '\x1b[0m',
    )
    tabButtons.push({ id, from, to: from + width - 2 })
  })
  const progress = (pct + '%').padStart(4)
  write(
    '\x1b[1;' + (stdout.columns - 4) + 'H' + barColor() + progress + '\x1b[0m',
  )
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
async function follow(link: string | LocalDocument, page = 1, turn?: number) {
  if (loading || !thread) return
  const origin = tabs[active]
  try {
    const reload = typeof link !== 'string'
    const dest = reload
      ? { path: link.path, anchor: link.highlight }
      : target(
          link,
          turn === undefined
            ? (pageView?.base ?? thread.cwd)
            : (thread.turns[turn]?.base ?? thread.cwd),
        )
    if ('url' in dest && dest.url !== undefined) {
      loading = true
      pointer()
      notice('Opening in browser...  ' + dest.url)
      await openWeb(dest.url)
      return
    }
    if (dest.path === undefined) {
      if (!layout) return
      const prefix = turn === undefined ? '' : turn + ':'
      const offset =
        layout.anchors[prefix + dest.anchor.toLowerCase()] ??
        layout.anchors[prefix + dest.anchor]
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

let pane: Pane | undefined,
  attached: Pane | undefined,
  native = false
let stopTracking: (() => void) | undefined
let retry: NodeJS.Timeout | undefined
let resizing = false
function changePane(next?: Pane, pending = false) {
  resizing = pending
  clearTimeout(retry)
  pane = next
  draw()
}

function nativeInput(event: NativeEvent) {
  if (done || !thread || !native) return
  if (event.type === 'lost') {
    attached = undefined
    return void draw()
  }
  if (!pageView || loading) return
  if (event.type === 'link') return void follow(event.href, 1, event.turn)
  if (event.type === 'key')
    return void keypress(event.key, {
      name: event.key.toLowerCase(),
      shift: event.shift,
    })
  if (working) return
  const dy = event.y - y
  x = event.x
  y = event.y
  const wasLive = history.live,
    selected = history.selected,
    start = history.start
  scrollHistory(dy)
  if (
    wasLive !== history.live ||
    selected !== history.selected ||
    start !== history.start
  )
    draw()
}

let watcher: FSWatcher | undefined
let updatePending = false
let starting: Promise<Renderer> | undefined

function startRenderer() {
  starting ??= import('./render.ts')
    .then(({ renderer }) => renderer(nativeInput))
    .catch((error) => {
      starting = undefined
      throw error
    })
  return starting
}

let imageOnly = process.env.REX_PREVIEW_MODE === 'image'
function trackOverlay() {
  stopTracking?.()
  stopTracking = undefined
  if (process.env.REX_BLOCK && !imageOnly)
    stopTracking = trackPane(process.env.REX_BLOCK, changePane)
  else changePane()
}

function menu() {
  resizing = false
  stopTracking?.()
  clearTimeout(retry)
  pane = undefined

  watcher?.close()
  watcher = undefined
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
  if (!imageOnly) trackOverlay()
  try {
    const fileWatcher = watch(item.file, checkUpdates)
    fileWatcher.on('error', () => fileWatcher.close())
    watcher = fileWatcher
  } catch {
    // Polling also covers missing or replaced files.
  }
  write(clear)
  history = new HistoryView()
  goal = null
  x = y = 0
  last = cache = ''
  draw()
}
let resizeEpoch = 0
function resize() {
  goal = null
  if (!resizing) pageView = null
  // Use logical cell units: Rex scales the placement with its native font zoom.
  w = Math.max(8, stdout.columns * 8)
  h = bodyFrame(stdout.rows).rows * 16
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
        if (native && browser) await browser.attach()
        native = false
        attached = undefined
        picker()
        continue
      }
      if (!pageView || !cache) thread.update()
      const { turns, note } = thread
      const doc = activeFile()
      const showNote =
        !!note && history.live && (notes || !turns.some((t) => !t.pending))
      const base = doc?.base ?? thread.cwd
      const text = doc?.text ?? ''
      const window = doc ? [] : history.window(turns)
      const start = history.start
      if (showNote && !doc) {
        const pending = window.at(-1)
        if (pending?.pending)
          window[window.length - 1] = { ...pending, answer: note }
        else window.push({ question: '', answer: note, base })
      }
      if (!browser) bar(1, 'Codex  /  Starting renderer...')
      browser ??= await startRenderer()
      if (done) return
      if (v !== version) continue
      if (pane !== attached || (native && !pane)) {
        attached = pane
        native = await browser.attach(pane)
        if (!native && pane) {
          clearTimeout(retry)
          retry = setTimeout(() => {
            attached = undefined
            draw()
          }, 1000)
        }
        if (v !== version) continue
      }
      // Wait for a fresh grid instead of rasterizing every intermediate size.
      if (resizing) continue
      const palette = theme()
      const key = JSON.stringify([
        w,
        h,
        scale,
        font,
        palette,
        native,
        doc?.path,
        doc?.page,
        doc?.highlight,
        text,
        doc
          ? null
          : [start, turns.length, showNote ? note : '', thread.revision],
      ])
      if (!layout || cache !== key) {
        const previous = layout
        const source = doc
          ? text
          : window.length
            ? window
            : 'Waiting for an answer...'
        const next = await browser.layout(
          source,
          w,
          h,
          scale,
          font,
          palette,
          doc,
          start,
          native,
        )
        if (done) return
        if (v !== version && (!thread || doc !== activeFile())) {
          cache = ''
          continue
        }
        layout = next
        if (!doc && previous?.positions.length && pageView && !history.jump) {
          const anchor =
            previous.positions.findLast((p) => p.top <= y + 12) ??
            previous.positions[0]
          const moved = layout.positions.find((p) => p.id === anchor.id)
          if (moved) {
            const delta = moved.top - anchor.top
            y += delta
            if (goal !== null) goal += delta
          }
        } else if (doc && previous && text === last && pageView)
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
      if (!doc && history.jump) {
        y = history.position(layout.positions, y, layout.height, h)
        x = 0
        goal = null
      }
      if (doc?.anchor) {
        const offset =
          layout.anchors[doc.anchor] ?? layout.anchors[doc.anchor.toLowerCase()]
        if (typeof offset === 'number') y = offset
        doc.anchor = ''
      }
      x = clamp(x, layout.width - w)
      y = clamp(y, layout.height - h)
      if (native) {
        if (visible) write(remove(visible))
        visible = 0
        tile = null
        await browser.show(x, y)
        if (v !== version) continue
      } else {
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
              bodyFrame(stdout.rows).rows,
              bodyFrame(stdout.rows).first,
            ),
        )
      }
      const progress = (y + h) / Math.max(layout.height, h)
      const pct = Math.round(
        100 *
          (doc || !turns.length
            ? progress
            : Math.min(1, (start + progress * window.length) / turns.length)),
      )
      pageView = { base, x, y, links: layout.links }
      const status =
        (history.live ? 'Live' : 'Paused') +
        '  ' +
        (showNote
          ? 'In progress'
          : (turns.length ? history.selected + 1 : 0) + '/' + turns.length) +
        (note && !showNote ? '  ' + hints(Infinity, ['progress']) : '')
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
            [
              'previous',
              'next',
              'live',
              'scroll',
              'sessions',
              'quit',
              'overlay',
              'zoom',
              'theme',
            ],
            mode,
            width >= 60 ? '   ' : '  ',
          ),
        )
      }
    } while (v !== version && !done)
  } catch (e) {
    if (!done) {
      if (native && browser) await browser.attach().catch(() => {})
      native = false
      attached = undefined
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
    if (updatePending) {
      updatePending = false
      checkUpdates()
    }
  }
}
async function quit() {
  if (done) return
  done = true
  stopTracking?.()
  clearTimeout(retry)
  clearInterval(timer)
  clearInterval(appearance)
  clearTimeout(frame)
  stdin.setRawMode(false)
  stdin.pause()
  if (visible) write(remove(visible))
  write(disable + clear + '\x1b[?25h\x1b[?1049l')
  watcher?.close()
  const running = await starting?.catch(() => undefined)
  await running?.close()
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
  if (thread && str === 'v' && process.env.REX_BLOCK) {
    imageOnly = !imageOnly
    return trackOverlay()
  }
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
  const count = thread.turns.length
  if (str === '[' || str === ']')
    history.go(history.selected + (str === '[' ? -1 : 1), count)
  else if (str === 'f' || str === 'c') {
    if (str === 'c') notes = !notes
    history.go(count - 1, count, true)
  } else if (str === 'g' || str === 'G') {
    if (doc) y = str === 'g' ? 0 : Infinity
    else
      history.go(str === 'g' ? 0 : count - 1, count, str === 'G', str === 'G')
  } else if (str === '0') font = 16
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
    scrollHistory(dy)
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
function scrollHistory(dy: number) {
  if (active || !thread || !layout || !pageView || history.jump) return
  if (dy < 0) history.live = false
  const top = clamp(y, layout.height - h)
  history.scroll(
    layout.positions,
    top,
    layout.height,
    h,
    thread.turns.length,
    dy,
  )
}

function animate() {
  frame = undefined
  if (done) return
  if (goal !== null) {
    const gap = goal - y
    y += Math.sign(gap) * Math.ceil(Math.abs(gap) * 0.42)
    scrollHistory(gap)
    if (y === goal) goal = null
    else frame = setTimeout(animate, 16)
  }
  draw()
}
// Hover and click share one hit test against the last displayed frame.
const trackPointer = pointerTracker(write, (col, row) => {
  const doc = activeFile()
  if (!loading && !done && thread && !doc && row === stdout.rows) {
    const key = historyKey(footer, col)
    if (key) return { label: '', run: () => keypress(key, {}) }
  }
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
    const { first, rows } = bodyFrame(stdout.rows)
    if (row < first || row >= first + rows) return
    const link = hit(
      pageView.links,
      col,
      row - first + 2,
      pageView.x,
      pageView.y,
    )
    if (link)
      return {
        label: 'Open  ' + link.href,
        run: () => follow(link.href, 1, link.turn),
      }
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
    else {
      goal = clamp((goal ?? y) + direction * 32, layout.height - h)
      if (goal === y) scrollHistory(direction)
    }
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
function checkUpdates() {
  if (!thread || active || done) return
  if (working) {
    updatePending = true
    return
  }
  try {
    const n = thread.revision,
      old = thread.note
    thread.update()
    if (missing || thread.revision !== n || old !== thread.note) {
      missing = false
      draw()
    }
  } catch {
    if (!missing) {
      missing = true
      draw()
    }
  }
}
const timer = setInterval(checkUpdates, 800)
if (match) choose(match)
resize()
if (!match && list.items.length) startRenderer().catch(() => {})
