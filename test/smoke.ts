import { renderer } from '../src/render/render.ts'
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
  '|項目|描画例|件数|\n|---|---|---:|\n|数式|\\(x^2\\)|12|\n|コード|`const x = 42`|128|\n|日本語|長い説明は列幅に合わせて折り返します。|3|',
  '~~~js\nconst x = 42\n~~~',
].join('\n\n')
try {
  const tall = await r.layout(
    Array.from(
      { length: 40 },
      (_, i) => '## Section ' + i + '\n\n' + 'Text '.repeat(i + 1),
    ).join('\n\n'),
    480,
    200,
    2,
    16,
  )
  const top = await r.shot(0, tall.anchors['section-15'], 600)
  const bottom = await r.shot(0, tall.anchors['section-30'], 600)
  assert.equal(top.readUInt32BE(20), 1200)
  assert.notDeepEqual(top, bottom)
  const first = { question: 'Q', answer: '[first](first.md)', base: '/tmp' }
  const second = { ...first, answer: '[second](second.md)' }
  const initial = await r.layout([first, second], 560, 320, 1, 16)
  assert.equal(initial.diagrams, 0)
  const changed = await r.layout(
    [second, { ...first, answer: '[third](third.md)' }],
    560,
    320,
    1,
    16,
    'dark',
    null,
    1,
  )
  assert.deepEqual(
    changed.links.map((l) => [l.href, l.turn]),
    [
      ['second.md', 1],
      ['third.md', 2],
    ],
  )
  const moved = await r.layout([second], 560, 320, 1, 16, 'light')
  assert.equal(moved.links[0].turn, 0)
  for (const theme of ['dark', 'light'] as const) {
    const narrow = await r.layout(
      '|項目|説明|値|\n|---|---|---:|\n|仕様|[非常に長い日本語の説明](docs.md)と `' +
        'long_name_'.repeat(8) +
        '`|12|',
      360,
      260,
      1,
      16,
      theme,
    )
    assert.equal(narrow.width, 360)
    assert.ok(narrow.links.some((link) => link.href === 'docs.md'))
    const stats = await r.layout(source, 560, 320, 1, 16, theme)
    assert.ok(stats.links.some((l) => l.href === 'https://example.org'))
    assert.ok(stats.links.some((l) => l.href === 'src/main.ts:21'))
    console.log(theme, stats.links.length, 'link regions')
    // Align the full-page sample to whole points on a 2x display.
    const sampleHeight = Math.ceil(stats.height / 2) * 2
    const png = await r.shot(0, 0, sampleHeight)
    assert.equal(png.readUInt32BE(16), 560)
    assert.equal(png.readUInt32BE(20), sampleHeight)
    writeFileSync(
      new URL(
        theme === 'dark' ? '../assets/sample.png' : '../assets/sample-light.png',
        import.meta.url,
      ),
      png,
    )
    assert.equal(stats.diagrams, 1)
    assert.equal(stats.math, 2)
    const history = await r.layout(
      [
        {
          question: '質問1',
          answer: '## Title\n[old](old.md)\n\n~~~js\nconst x = 1',
          base: '/a',
        },
        {
          question: '質問2',
          answer: '## Title\n[new](new.md) $a+b$',
          base: '/b',
        },
      ],
      560,
      320,
      1,
      16,
      theme,
      null,
      7,
    )
    assert.deepEqual(
      history.positions.map((p) => p.id),
      [7, 8],
    )
    assert.ok(history.anchors['7:title'] < history.positions[1].top)
    assert.ok(history.anchors['8:title'] > history.positions[1].top)
    assert.equal(history.links.find((l) => l.href === 'old.md')?.turn, 7)
    assert.equal(history.links.find((l) => l.href === 'new.md')?.turn, 8)
    assert.equal(history.math, 1)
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
