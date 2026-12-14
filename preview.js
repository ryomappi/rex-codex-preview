#!/usr/bin/env node
import { stdin, stdout, argv } from 'node:process'
import { emitKeypressEvents } from 'node:readline'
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
} from './terminal.js'
import { SessionPicker } from './picker.js'
import { sessions, Thread } from './sessions.js'
import { target, openWeb, hit, loadFile } from './links.js'
import { hints, help } from './ui.js'
import { findNeovim, canEdit, openNeovim } from './editor.js'
import { renderer } from './render.js'

const editor = findNeovim()
const editorHint = hints(Infinity, ['editor'])
const write = (s) => stdout.write(s)
const clear = '\x1b_Ga=d,d=A,q=2\x1b\\\x1b[2J\x1b[H'
const clamp = (x, max) => Math.max(0, Math.min(x, max))
const clean = (s) => s.replace(/[\p{Cc}\p{Cf}]/gu, ' ')
function label(s, width = stdout.columns - 2) {
  let left = width,
    out = ''
  for (const c of clean(s)) {
    left -= c.codePointAt(0) > 127 ? 2 : 1
    if (left < 0) break
    out += c
  }
  return out
}
let visible = 0
let mode = 'auto',
  detected = 'dark',
  tile,
  serial = 63000,
  viewEnd = 0,
  filterEnd = 0
const theme = () => (mode === 'auto' ? detected : mode)
let footer = '',
  hoverLabel = ''
function bar(row, s, hover = false) {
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
      label(s) +
      '\x1b[0m',
  )
}
let list,
  thread,
  current,
  browser,
  index = null,
  notes = false
let x = 0,
  y = 0,
  font = 16,
  w = 0,
  h = 0,
  scale = 2,
  layout,
  cache = '',
  last = '',
  version = 0,
  working = false,
  done = false,
  missing = false
let tabs = [],
  active = 0,
  tabButtons = [],
  pageView = null,
  loading = false
function notice(message) {
  if (!done) bar(stdout.rows, message)
}
function tabBar(pct, status) {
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
    let title = '',
      used = 0
    for (const c of clean(tabs[id].title)) {
      const size = c.codePointAt(0) > 127 ? 2 : 1
      if (used + size > width - 5) break
      title += c
      used += size
    }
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
        title +
        ' '.repeat(Math.max(0, width - used - 4)) +
        suffix +
        '\x1b[0m',
    )
    tabButtons.push({ id, from, to: from + width - 1 })
  })
  write('\x1b[1;' + (1 + width * slots) + 'H ' + pct + '%')
}
function switchTab(id, anchor = '') {
  if (!tabs[id] || loading) return
  if (tabs[active]) Object.assign(tabs[active], { x, y, last })
  active = id
  const doc = tabs[id]
  goal = null
  x = doc.x || 0
  y = doc.y || 0
  last = doc.last ?? doc.text ?? ''
  doc.anchor = anchor
  if (doc.path && /^L\d+$/.test(anchor)) doc.highlight = anchor
  pageView = null
  draw()
}
function closeTab(id) {
  if (!id || loading) return
  if (active === id) switchTab(id - 1)
  tabs.splice(id, 1)
  if (active > id) active--
  draw()
}
async function follow(href, page = 1, reload = false) {
  if (loading || !thread) return
  const origin = tabs[active]
  try {
    const dest = reload ? { path: origin.path } : target(href, pageView.base)
    if (dest.url) {
      loading = true
      pointer()
      notice('Opening in browser...  ' + dest.url)
      await openWeb(dest.url)
      return
    }
    if (!dest.path) {
      const offset =
        layout.anchors[dest.anchor.toLowerCase()] ?? layout.anchors[dest.anchor]
      if (typeof offset !== 'number') throw Error('Heading not found')
      goal = null
      y = offset
      return draw()
    }
    let id = tabs.findIndex((tab) => tab.path === dest.path)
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
        if (page !== origin.page) x = y = 0
      }
      loading = false
    }
    switchTab(id, reload ? origin.highlight : dest.anchor)
  } catch (e) {
    notice(
      'Cannot open  ' +
        (e.code === 'ENOENT' ? 'File not found' : e.message.split('\n')[0]),
    )
  } finally {
    loading = false
    if (!done) pointer()
  }
}

async function editFile(doc) {
  if (!canEdit(editor, doc) || loading) return
  loading = true
  pointer()
  notice('Opening in Neovim...  ' + doc.path)
  let error
  try {
    await openNeovim(editor, doc)
  } catch (e) {
    error = e.message.split('\n')[0]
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
  list.editing = false
  write(clear)
  thread = null
  draw()
}
function choose(item) {
  if (!item) return
  tabs = [{ title: 'Codex' }]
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
        const { cell_width_px, cell_height_px } = JSON.parse(output)
        if (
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
function activateRow() {
  const row = list.row
  if (!row) return
  if (row.group) {
    list.fold(!row.closed)
    return draw()
  }
  list.editing = false
  choose(row)
}
function startSearch() {
  list.editing = true
  draw()
}
function toggleView() {
  list.toggleView()
  draw()
}
function toggleAgents() {
  list.toggleAgents()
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
  const width = stdout.columns - 2
  const size = Math.max(1, stdout.rows - 4)
  const line = (row, text, style = '') =>
    write(
      '\x1b[' +
        row +
        ';1H' +
        surface +
        style +
        '\x1b[K ' +
        label(text) +
        '\x1b[0m',
    )
  const view = list.tree ? 'Folders' : 'Recent'
  const filter = list.all ? 'All' : 'Chats'
  const count =
    list.count + '/' + (list.items.length - (list.all ? 0 : list.agentCount))
  const header = '[ ' + view + ' ]  [ ' + filter + ' ]'
  viewEnd = view.length + 5
  filterEnd = header.length + 1
  bar(1, header + '   ' + count + (width >= 49 ? ' sessions' : ''))
  const query = list.query
  const tail = Array.from(
    label(Array.from(query).reverse().join(''), Math.max(1, width - 12)),
  )
    .reverse()
    .join('')
  line(
    2,
    list.editing
      ? 'Search  ' + (tail === query ? '' : '...') + tail + '|'
      : query
        ? 'Search  ' + query
        : '/ Search sessions',
    list.editing ? accent : muted,
  )
  const rows = list.visible(size)
  for (let i = 0; i < size; i++) {
    const item = rows[i]
    if (!item) {
      line(
        i + 3,
        i !== 0
          ? ''
          : list.query
            ? 'No matches. Try another search.'
            : list.agentCount
              ? 'No chats. Select All to show agents.'
              : 'No sessions found.',
        muted,
      )
      continue
    }
    const title = item.group
      ? ''
      : (item.kind && item.kind !== item.title ? '[' + item.kind + '] ' : '') +
        item.title
    const project = label(item.project || '', 14)
    const cells = Array.from(project).reduce(
      (n, c) => n + (c.codePointAt(0) > 127 ? 2 : 1),
      0,
    )
    const context =
      !list.tree && width >= 60 ? project + ' '.repeat(16 - cells) : ''
    const text = item.group
      ? (item.closed ? '+ ' : '- ') + '(' + item.count + ') ' + item.folder
      : (list.tree ? '  |  ' : '') + item.stamp + '  ' + context + title
    if (list.start + i === list.selected) bar(i + 3, '> ' + text)
    else line(i + 3, '  ' + text, item.group ? accent : '')
  }
  const item = list.row
  line(
    stdout.rows - 1,
    !item
      ? ''
      : item.group
        ? item.folder
        : [item.id.slice(-6), item.branch, item.folder]
            .filter(Boolean)
            .join('  '),
    muted,
  )
  bar(
    stdout.rows,
    hints(
      width,
      list.editing
        ? ['clear', 'cancel', 'enter', 'view']
        : ['search', 'view', 'agents', 'enter', 'reload', 'theme', 'quit'],
      mode,
    ),
  )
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
      const doc = active ? tabs[active] : null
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
      if (cache !== key) {
        if (!browser) bar(1, 'Codex  /  Starting renderer...')
        browser ??= await renderer()
        if (done) {
          await browser.close()
          return
        }
        const previous = layout
        const next = await browser.layout(text, w, h, scale, font, palette, doc)
        if (done) return
        if (
          v !== version &&
          (!thread || doc !== (active ? tabs[active] : null))
        ) {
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
            doc !== (active ? tabs[active] : null) ||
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
      bar(1, 'Error: ' + e.message)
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
let pendingSearch
function moveSelection(key) {
  const size = Math.max(1, stdout.rows - 4)
  if (key === 'left' || key === 'right') list.fold(key === 'left')
  else {
    const step = {
      up: -1,
      down: 1,
      j: 1,
      k: -1,
      pageup: -size,
      pagedown: size,
      home: -Infinity,
      end: Infinity,
    }[key]
    if (!step) return
    list.move(step)
  }
  draw()
}
function keypress(str, key) {
  if (done) return
  goal = null
  if (key.ctrl && key.name === 'c') return quit()
  if (!thread) {
    if (key.name === 'tab') return toggleView()
    if (key.name === 'return') return activateRow()
    if (key.name === 'escape' && (list.editing || list.query)) {
      list.editing = false
      list.setQuery('')
      return draw()
    }
    if (key.ctrl && key.name === 'f') return startSearch()
    if (list.editing) {
      if (key.ctrl && key.name === 'u') list.setQuery('')
      else if (key.name === 'backspace' || key.name === 'delete')
        list.setQuery(Array.from(list.query).slice(0, -1).join(''))
      else if (str && !key.ctrl && !key.meta && !/[\p{Cc}]/u.test(str))
        list.setQuery(list.query + str)
      else if (
        ![
          'up',
          'down',
          'left',
          'right',
          'pageup',
          'pagedown',
          'home',
          'end',
        ].includes(key.name)
      )
        return
      else return moveSelection(key.name)
      // Coalesce IME commits and pasted search text into one paint.
      if (!pendingSearch)
        pendingSearch = setImmediate(() => {
          pendingSearch = null
          if (!thread && !done) draw()
        })
      return
    }
    if (str === '/') return startSearch()
    if (str === 'a') return toggleAgents()
  }
  if (str === 'q' || key.name === 'escape') return quit()
  if (loading) return
  if (thread && key.name === 'tab')
    return switchTab(
      (active + (key.shift ? -1 : 1) + tabs.length) % tabs.length,
    )
  if (active) {
    const doc = tabs[active]
    if (str === 'n') return editFile(doc)
    if (str === 'w') return closeTab(active)
    if (str === 'r') return follow('', doc.page, true)
    if (str === '[' || str === ']') {
      if (doc.pages) {
        const page = doc.page + (str === '[' ? -1 : 1)
        if (page >= 1 && page <= doc.pages) return follow('', page, true)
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
  if (!thread) return moveSelection(key.name)
  else {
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
      const dy = {
        up: -48,
        down: 48,
        j: 48,
        k: -48,
        pageup: 32 - h,
        pagedown: h - 32,
        space: h - 32,
      }[key.name]
      if (!dy) return
      y += dy
    }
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
list = new SessionPicker(sessions())
const match = id && list.items.find((item) => item.id === id)
if (id && !match) throw Error('Session not found')
write('\x1b[?1049h\x1b[?25l')
const keys = new PassThrough()
emitKeypressEvents(keys)
stdin.setRawMode(true)
keys.on('keypress', keypress)
let frame,
  goal = null
function animate() {
  frame = null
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
  if (
    !loading &&
    !done &&
    row === stdout.rows &&
    col >= 2 &&
    col <= editorHint.length + 1 &&
    footer.startsWith(editorHint) &&
    canEdit(editor, tabs[active])
  ) {
    const doc = tabs[active]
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
    if (row === 1 && col >= 2 && col <= viewEnd)
      return { label: 'Tab View', run: toggleView }
    if (row === 1 && col >= viewEnd + 3 && col <= filterEnd)
      return { label: 'a Agents', run: toggleAgents }
    if (row === 2) return { label: '/ Search', run: startSearch }
    const id = list.start + row - 3
    const entry = list.rows[id]
    if (row >= 3 && row < stdout.rows - 1 && entry)
      return {
        label: entry.group
          ? (entry.closed ? 'Expand  ' : 'Collapse  ') + entry.folder
          : 'Open  ' + entry.title,
        run: () => {
          list.selected = id
          activateRow()
        },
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
function pointer(col, row) {
  const action = trackPointer(col, row)
  const next = !thread && list.editing ? '' : (action?.label ?? '')
  // Keep a visible hover response on clients that ignore OSC 22.
  if (hoverLabel !== next) {
    hoverLabel = next
    bar(stdout.rows, next || footer, true)
  }
  return action?.run
}
function mouse(button, col, row) {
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
function applyTheme(color) {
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
