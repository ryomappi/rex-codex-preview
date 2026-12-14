import test from 'node:test'
import assert from 'node:assert/strict'
import { nativeEvent, placement } from '../src/rex/pane.ts'
const grid = {
  columns: 100,
  rows: 50,
  cell_width_px: 14,
  cell_height_px: 28,
  desired: [{}],
}
const layer = {
  kind: 'tiled',
  layout: {
    split: {
      direction: 'horizontal',
      ratio: 0.4,
      before: { block_id: 'left', rect: [0, 0, 0.4, 1] },
      after: { block_id: 'right', rect: [0.4, 0, 0.6, 1] },
    },
  },
}
const window = { window_id: 'a', layers: [layer], focused_block_id: 'right' }
const view = {
  label: 'test',
  session_id: 'session',
  active_window_id: 'a',
  windows: [window],
}
test('follow the matching tiled block, including zoom', () => {
  assert.deepEqual(placement('right', view, grid)?.rect, [0.4, 0, 0.6, 1])
  const zoomed = { ...view, windows: [{ ...window, zoomed_block_id: 'left' }] }
  assert.deepEqual(placement('left', zoomed, grid)?.rect, [0, 0, 1, 1])
  assert.equal(placement('right', zoomed, grid), undefined)
})
test('hide for inactive tabs, detached blocks and floating layers', () => {
  assert.equal(
    placement('right', { ...view, active_window_id: 'b' }, grid),
    undefined,
  )
  assert.equal(placement('right', view, { ...grid, desired: [] }), undefined)
  assert.equal(
    placement(
      'right',
      {
        ...view,
        windows: [{ ...window, layers: [layer, { kind: 'floating' }] }],
      },
      grid,
    ),
    undefined,
  )
  assert.equal(placement('other', view, grid), undefined)
})

test('native link and scroll events preserve turn and coordinates', () => {
  const link = { type: 'link', href: '../src/main.ts#L22', turn: 8 }
  assert.deepEqual(nativeEvent(link), link)
  const position = { type: 'scroll', x: 0, y: 307.5 }
  assert.deepEqual(nativeEvent(position), position)
  assert.equal(nativeEvent({ type: 'link', href: 123 }), undefined)
  assert.equal(nativeEvent({ type: 'scroll', x: '0', y: 1 }), undefined)
})

test('each nested split removes its own divider before applying the ratio', () => {
  const split = layer.layout.split
  const nested = {
    kind: 'tiled',
    layout: {
      split: {
        ...split,
        after: {
          split: {
            direction: 'horizontal',
            ratio: 0.5,
            before: { block_id: 'middle', rect: [0.4, 0, 0.3, 1] },
            after: { block_id: 'last', rect: [0.7, 0, 0.3, 1] },
          },
        },
      },
    },
  }
  const data = {
    ...view,
    windows: [{ ...window, layers: [nested, { state: 'minimized' }] }],
  }
  assert.deepEqual(
    placement('middle', data, grid)?.offsets.map((n) => Math.round(n * 100)),
    [60, 0, -20, 0],
  )
  assert.deepEqual(
    placement('last', data, grid)?.offsets.map((n) => Math.round(n * 100)),
    [80, 0, 0, 0],
  )
})

test('resize ignores stale queries and restores even an identical grid', async () => {
  const { trackPane } = await import('../src/rex/pane.ts')
  const { setTimeout: wait } = await import('node:timers/promises')
  const updates: string[] = []
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  let count = 0
  const query = async (...args: string[]) => {
    if (++count <= 2) await pending
    return args[0] === 'api' ? view : grid
  }
  const stop = trackPane(
    'right',
    (pane, resizing) => {
      updates.push(resizing ? 'resize' : pane ? 'attached' : 'hidden')
    },
    query,
    () => () => {},
  )
  try {
    process.stdout.emit('resize')
    release()
    await wait(10)
    assert.deepEqual(updates, ['resize'])
    process.stdout.emit('resize')
    await wait(160)
    assert.deepEqual(updates, ['resize', 'attached'])
    process.stdout.emit('resize')
    await wait(160)
    assert.deepEqual(updates, ['resize', 'attached', 'resize', 'attached'])
  } finally {
    stop()
  }
})
