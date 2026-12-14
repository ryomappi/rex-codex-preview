import test from 'node:test'
import assert from 'node:assert/strict'
import { HistoryView } from '../src/session/history.ts'

const turns = Array.from({ length: 35 }, (_, i) => ({
  question: 'Q' + i,
  answer: 'A' + i,
  base: '/tmp',
}))
test('wheel navigation reaches both ends while keeping the current turn in the next window', () => {
  const view = new HistoryView()
  const count = turns.length
  function positions() {
    return view
      .window(turns)
      .map((_, i) => ({ id: view.start + i, top: i * 200 }))
  }
  const initial = positions()
  assert.equal(view.selected, count - 1)
  assert.ok(initial.length < count)
  view.position(initial, 0, initial.length * 200, 300)
  for (const direction of [-1, 1]) {
    for (let i = 0; i < count; i++) {
      const before = positions()
      const height = before.length * 200
      view.scroll(
        before,
        direction < 0 ? 0 : height - 300,
        height,
        300,
        count,
        direction,
      )
      const after = positions()
      assert.ok(after.some((p) => p.id === view.selected))
      if (after[0].id === before[0].id) break
    }
    assert.equal(view.selected, direction < 0 ? 0 : count - 1)
  }
})
test('new replies leave paused history in place until Go live', () => {
  const view = new HistoryView()
  view.window(turns)
  view.go(2, turns.length)
  const before = view.window(turns)
  const updated = [...turns, { question: 'New', answer: 'Fresh', base: '/tmp' }]
  assert.deepEqual(view.window(updated), before)
  assert.equal(view.selected, 2)
  view.go(updated.length - 1, updated.length, true)
  assert.equal(view.window(updated).at(-1)?.answer, 'Fresh')
})
