import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { updateConfig } from '../scripts/setup.ts'

test('install once and remove only managed lines', () => {
  for (const initial of [
    '',
    '-- personal settings\n',
    'rex.bind("cmd+i","example")\n',
  ]) {
    const installed = updateConfig(initial, false)
    assert.ok(installed.startsWith(initial))
    assert.equal(installed.match(/rex\.action/g)?.length, 1)
    assert.equal(updateConfig(installed, false), installed)
    assert.equal(updateConfig(installed, true), initial)
    assert.equal(updateConfig(initial, true), initial)
  }
})
test('keep existing manual configuration intact', () => {
  const manual = readFileSync(new URL('../rex.lua', import.meta.url), 'utf8')
  assert.equal(updateConfig(manual, false), manual)
  assert.equal(updateConfig(manual, true), manual)
})
test('detect conflicting shortcuts, actions and edited sections', () => {
  for (const key of ['cmd+shift+m', 'Shift + Command + M', 'super+m+shift']) {
    assert.throws(
      () => updateConfig(`rex.bind ('${key}', 'custom')`, false),
      /already configured/,
    )
  }
  assert.throws(
    () => updateConfig('rex.action{name="codex_preview"}', false),
    /review/,
  )
  const edited = updateConfig('', false).replace('cmd+shift+m', 'cmd+shift+r')
  assert.throws(() => updateConfig(edited, true), /edited/)
  assert.throws(() => updateConfig(edited, false), /edited/)
})
