import assert from 'node:assert/strict'
import test from 'node:test'
import { codeBlock } from '../src/render/code.ts'

test('file gutters stay independent of multiline syntax and blank lines', async () => {
  const src = '/* start\r\n * end */\r\n\r\nconst n = 1\r\n'
  const html = await codeBlock(src, 'ts', 'dark', true)
  assert.equal(html.match(/class="code-row"/g)?.length, 4)
  assert.match(html, /id="L2">2<\/span><span class="code-body"/)
  assert.match(html, /color:#[A-Fa-f0-9]+">const</)
  assert.doesNotMatch(html, /\r/)
})
test('fences preserve literals and cannot hijack file line anchors', async () => {
  const html = await codeBlock('<img src=x>\n\tcode\nend', 'unknown', 'light')
  assert.match(html, /&lt;img src=x&gt;/)
  assert.doesNotMatch(html, /id="L|<img/)
  assert.match(html, /--indent:6ch/)
  const diff = await codeBlock('- old\n+ new', 'diff', 'light')
  assert.match(diff, /code-row removed/)
  assert.match(diff, /code-row added/)
})
