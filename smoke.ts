import { renderer } from './render.ts'
import { writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const r = await renderer()
const source = [
  '# Codex  /  Markdown Preview',
  '日本語と **太字**、数式 $E=mc^2$、[関連資料](https://example.org)',
  '`src/main.ts:21`  `~/project/`  `config.json`  `⌘ + Shift + M`',
  '> [!TIP]\n> 図や表もホイールでスクロールできます。',
  '- [x] データの読み込み\n- [ ] レポートを生成',
  '~~~mermaid\nflowchart LR\n A[入力] --> B{判定} --> C[(保存)]\n~~~',
  '|項目|描画|\n|---|---|\n|数式|\\(x^2\\)|',
  '~~~js\nconst x = 42\n~~~',
].join('\n\n')
try {
  for (const theme of ['dark', 'light'] as const) {
    const stats = await r.layout(source, 560, 320, 1, 16, theme)
    assert.ok(stats.links.some((l) => l.href === 'https://example.org'))
    assert.ok(stats.links.some((l) => l.href === 'src/main.ts:21'))
    console.log(theme, stats.links.length, 'link regions')
    const png = await r.shot(0, 0, stats.height)
    assert.equal(png.readUInt32BE(20), stats.height)
    writeFileSync(
      new URL(
        theme === 'dark' ? './sample.png' : './sample-light.png',
        import.meta.url,
      ),
      png,
    )
    assert.equal(stats.diagrams, 1)
    assert.equal(stats.math, 2)
    const long =
      '/* test\n * continued */\nconst message = "' +
      '長い文字列'.repeat(35) +
      '"\n\nreturn message'
    const file = await r.layout(long, 360, 260, 1.75, 16, theme, {
      type: 'source',
      text: long,
      title: 'sample.ts',
      path: '/sample.ts',
      base: '/',
      x: 0,
      y: 0,
      lang: 'ts',
      highlight: 'L3',
    })
    assert.equal(file.width, 360)
    assert.ok(file.anchors.L5 > file.anchors.L3 + 60)
    const block = await r.layout(
      '~~~ts\n' + long + '\n~~~',
      360,
      260,
      1.75,
      16,
      theme,
    )
    assert.equal(block.width, 360)
    assert.equal((await r.shot(0, 0)).readUInt32BE(16), 630)
  }
} finally {
  await r.close()
}
