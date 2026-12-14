import { bodyFrame } from '../ui.ts'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'

const run = promisify(execFile)
type Rect = [number, number, number, number]
export type Pane = {
  session: string
  label: string
  rect: Rect
  offsets: Rect
  columns: number
  rows: number
  inset: number
  cellWidth: number
  cellHeight: number
}

function record(input: unknown): input is Record<string, unknown> {
  return !!input && typeof input === 'object'
}

// Edge corrections in divider widths. Rex splits the remaining space
// after removing each divider, but session.view reports gapless rectangles.
function bounds(
  node: unknown,
  block: string,
  offsets: Rect = [0, 0, 0, 0],
): Pick<Pane, 'rect' | 'offsets'> | undefined {
  if (!record(node)) return
  if (node.block_id === block && Array.isArray(node.rect)) {
    const [x, y, w, h] = node.rect
    if (
      [x, y, w, h].every(Number.isFinite) &&
      x >= 0 &&
      y >= 0 &&
      w > 0 &&
      h > 0 &&
      x + w <= 1.001 &&
      y + h <= 1.001
    )
      return { rect: [x, y, w, h], offsets }
    return
  }
  const split = node.split
  if (!record(split)) return
  const { direction, ratio } = split
  if (
    (direction !== 'horizontal' && direction !== 'vertical') ||
    typeof ratio !== 'number' ||
    !(ratio > 0 && ratio < 1)
  )
    return
  const axis = direction === 'horizontal' ? 0 : 1
  const before: Rect = [...offsets],
    after: Rect = [...offsets]
  const start = offsets[axis]
  const edge = start + (offsets[axis + 2]! - start - 1) * ratio
  before[axis + 2] = edge
  after[axis] = edge + 1
  return (
    bounds(split.before, block, before) ?? bounds(split.after, block, after)
  )
}

export function placement(
  block: string,
  view: unknown,
  size: unknown,
): Pane | undefined {
  if (
    !record(view) ||
    !record(size) ||
    typeof view.label !== 'string' ||
    !view.label ||
    typeof view.session_id !== 'string' ||
    !Array.isArray(view.windows)
  )
    return
  if (!Array.isArray(size.desired) || !size.desired.length) return
  const win: unknown = view.windows.find(
    (w) => record(w) && w.window_id === view.active_window_id,
  )
  if (!record(win) || !Array.isArray(win.layers)) return
  const live = win.layers.filter((l) => l?.state !== 'minimized')
  if (live.length !== 1 || live[0]?.kind !== 'tiled') return
  const box = bounds(live[0].layout, block)
  if (!box || (win.zoomed_block_id && win.zoomed_block_id !== block)) return
  const {
    columns,
    rows,
    cell_width_px: cellWidth,
    cell_height_px: cellHeight,
  } = size
  if (
    typeof columns !== 'number' ||
    typeof rows !== 'number' ||
    typeof cellWidth !== 'number' ||
    typeof cellHeight !== 'number' ||
    columns < 10 ||
    rows < 5 ||
    cellWidth <= 0 ||
    cellHeight <= 0
  )
    return
  return {
    session: view.session_id,
    label: view.label,
    rect: win.zoomed_block_id ? [0, 0, 1, 1] : box.rect,
    offsets: win.zoomed_block_id ? [0, 0, 0, 0] : box.offsets,
    columns,
    rows,
    inset: bodyFrame(rows).inset,
    cellWidth,
    cellHeight,
  }
}

const rexQuery = async (...args: string[]): Promise<unknown> =>
  JSON.parse(
    (
      await run('rex', ['--autostart=false', ...args], {
        timeout: 1500,
        maxBuffer: 4 * 1024 * 1024,
      })
    ).stdout,
  )

function watchEvents(block: string, schedule: () => void) {
  const events = spawn(
    'rex',
    ['--autostart=false', 'events', '-s', block, '--json'],
    { stdio: ['ignore', 'pipe', 'ignore'] },
  )
  events.on('error', () => {})
  createInterface({ input: events.stdout }).on('line', (line) => {
    if (
      /window|layout|layer|focus|zoom|session_changed|block_(created|closed|moved|resized)/.test(
        line,
      )
    )
      schedule()
  })
  return () => {
    events.kill()
  }
}

export function trackPane(
  block: string,
  change: (p?: Pane, resizing?: boolean) => void,
  query = rexQuery,
  subscribe = watchEvents,
) {
  let stopped = false,
    busy = false,
    again = false,
    last = ''
  let generation = 0
  async function refresh() {
    if (stopped || timer) return
    if (busy) {
      again = true
      return
    }
    const current = generation
    busy = true
    let pane: Pane | undefined
    try {
      const [view, size] = await Promise.all([
        query('api', 'call', '-s', block, 'session.view'),
        query('block', 'call', '-b', block, 'size'),
      ])
      pane = placement(block, view, size)
    } catch {}
    const key = JSON.stringify(pane ?? null)
    if (!stopped && current === generation && key !== last) {
      last = key
      change(pane)
    }
    busy = false
    if (again) {
      again = false
      schedule()
    }
  }
  let timer: NodeJS.Timeout | undefined
  function schedule() {
    timer ??= setTimeout(() => {
      timer = undefined
      void refresh()
    }, 55)
  }
  const unsubscribe = subscribe(block, schedule)
  const poll = setInterval(refresh, 1500)
  function invalidate() {
    generation++
    clearTimeout(timer)
    if (last !== 'resizing') change(undefined, true)
    last = 'resizing'
    timer = setTimeout(() => {
      timer = undefined
      void refresh()
    }, 120)
  }
  process.stdout.prependListener('resize', invalidate)
  void refresh()
  return () => {
    stopped = true
    process.stdout.off('resize', invalidate)
    clearInterval(poll)
    clearTimeout(timer)
    unsubscribe()
  }
}

export type NativeEvent =
  | { type: 'lost' }
  | { type: 'key'; key: string; shift: boolean }
  | { type: 'link'; href: string; turn?: number }
  | { type: 'scroll'; x: number; y: number }

export function nativeEvent(value: unknown): NativeEvent | undefined {
  if (!record(value)) return
  const { type, key, shift, href, turn, x, y } = value
  if (type === 'lost') return { type }
  if (type === 'key' && typeof key === 'string')
    return { type, key, shift: shift === true }
  if (type === 'link' && typeof href === 'string')
    return { type, href, turn: typeof turn === 'number' ? turn : undefined }
  if (type === 'scroll' && typeof x === 'number' && typeof y === 'number')
    return { type, x, y }
}

declare global {
  interface Window {
    webkit: {
      messageHandlers: { rex: { postMessage: (event: NativeEvent) => void } }
    }
    rexMove: (x: number, y: number) => void
    rexNative: boolean
  }
}
export function installInteraction() {
  const host = window
  const send = (event: NativeEvent) =>
    host.webkit.messageHandlers.rex.postMessage(event)
  let left = 0,
    top = 0
  host.rexMove = (x, y) => {
    if (Math.abs(scrollX - x) > 0.5 || Math.abs(scrollY - y) > 0.5)
      scrollTo(x, y)
    left = scrollX
    top = scrollY
  }
  addEventListener('scroll', () => {
    if (!host.rexNative || (left === scrollX && top === scrollY)) return
    left = scrollX
    top = scrollY
    send({ type: 'scroll', x: left, y: top })
  })
  addEventListener('click', (event) => {
    if (!(event.target instanceof Element)) return
    const anchor =
      event.target.closest('a[href]') ?? event.target.closest('[data-target]')
    if (!anchor) return
    event.preventDefault()
    if (
      !host.rexNative ||
      !event.isTrusted ||
      anchor.closest('figure,svg') ||
      !getSelection()?.isCollapsed
    )
      return
    const href =
      anchor.getAttribute('href') ?? anchor.getAttribute('data-target')
    const id = anchor.closest('section[data-turn]')?.getAttribute('data-turn')
    if (href) send({ type: 'link', href, turn: id ? Number(id) : undefined })
  })
  addEventListener('keydown', (event) => {
    if (!host.rexNative || !event.isTrusted || event.altKey || event.ctrlKey)
      return
    if (event.metaKey && !['+', '=', '-', '0'].includes(event.key)) return
    if (
      ![
        '[',
        ']',
        't',
        'v',
        'g',
        'G',
        'q',
        's',
        'c',
        'n',
        'r',
        'w',
        'f',
        'k',
        'j',
        'Tab',
        'Escape',
        '+',
        '=',
        '-',
        '0',
      ].includes(event.key)
    )
      return
    event.preventDefault()
    send({ type: 'key', key: event.key, shift: event.shiftKey })
  })
}
