import { decorate } from './decorate.js'
import puppeteer from 'puppeteer-core'
import MarkdownIt from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import hljs from 'highlight.js/lib/common'
import { readFileSync } from 'node:fs'

const asset = (name) =>
  readFileSync(new URL('./node_modules/' + name, import.meta.url), 'utf8')
const styles =
  asset('katex/dist/katex.min.css').replace(
    /url\(fonts\/([^)]*)\)/g,
    (_, file) =>
      file.endsWith('.woff2')
        ? 'url(data:font/woff2;base64,' +
          readFileSync(
            new URL('./node_modules/katex/dist/fonts/' + file, import.meta.url),
          ).toString('base64') +
          ')'
        : 'url("")',
  ) +
  '@scope (html.dark) {' +
  asset('highlight.js/styles/github-dark.css') +
  '} @scope (html.light) {' +
  asset('highlight.js/styles/github.css') +
  '}' +
  readFileSync(new URL('./style.css', import.meta.url), 'utf8')
const md = new MarkdownIt({
  linkify: true,
  highlight(code, lang) {
    if (lang && hljs.getLanguage(lang))
      return hljs.highlight(code, { language: lang }).value
    return ''
  },
}).use(texmath, {
  engine: katex,
  delimiters: ['dollars', 'brackets', 'gitlab'],
  katexOptions: { trust: false, maxSize: 20 },
})
const fence = md.renderer.rules.fence
md.renderer.rules.fence = (tokens, i, ...rest) =>
  tokens[i].info.trim() === 'mermaid'
    ? '<figure><pre>' +
      md.utils.escapeHtml(tokens[i].content) +
      '</pre></figure>'
    : fence(tokens, i, ...rest)
decorate(md)

function documentHTML(source, doc) {
  const esc = md.utils.escapeHtml
  if (doc?.type === 'image')
    return '<img class="local" src="' + esc(doc.src) + '">'
  if (doc?.type === 'directory')
    return (
      '<h2>' +
      esc(doc.path) +
      '</h2>' +
      doc.entries
        .map(
          ({ label, href }) =>
            '<p class="entry"><a href="' +
            esc(href) +
            '">' +
            esc(label) +
            '</a></p>',
        )
        .join('') +
      (doc.truncated ? '<p>Showing the first 2,000 entries</p>' : '')
    )
  if (doc?.type === 'source') {
    const code =
      source.length < 200000 && doc.lang && hljs.getLanguage(doc.lang)
        ? hljs.highlight(source, { language: doc.lang }).value
        : esc(source)
    return (
      '<pre class="source"><code>' +
      code
        .split('\n')
        .map(
          (line, i) =>
            '<span class="ln" id="L' +
            (i + 1) +
            '">' +
            (i + 1) +
            '</span>' +
            line,
        )
        .join('\n') +
      '</code></pre>'
    )
  }
  return md.render(source)
}
export async function renderer() {
  const browser = await puppeteer.launch({
    executablePath:
      process.env.CHROME_PATH ||
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    pipe: true,
    args: ['--disable-background-networking', '--disable-sync'],
  })
  try {
    const page = await browser.newPage()
    await page.setOfflineMode(true)
    await page.setContent(`<!doctype html><meta charset=utf-8>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
      <style>${styles}</style><main></main>`)
    await page.evaluate(asset('mermaid/dist/mermaid.min.js') + '\n;void 0')
    return {
      close: () => browser.close(),
      async layout(
        source,
        width,
        height,
        scale,
        font,
        theme = 'dark',
        doc = null,
      ) {
        await page.setViewport({ width, height, deviceScaleFactor: scale })
        return page.evaluate(
          async (html, font, theme) => {
            document.documentElement.className = theme
            mermaid.initialize({
              startOnLoad: false,
              securityLevel: 'strict',
              theme: theme === 'dark' ? 'dark' : 'default',
              suppressErrorRendering: true,
              flowchart: { useMaxWidth: true },
              themeVariables: { fontFamily: 'sans-serif' },
            })

            const main = document.querySelector('main')
            main.style.transform = 'none'
            main.style.fontSize = font + 'px'
            main.innerHTML = html
            let i = 0
            for (const figure of main.querySelectorAll('figure')) {
              try {
                const { svg } = await mermaid.render(
                  'diagram' + ++i,
                  figure.textContent,
                )
                figure.innerHTML = svg
              } catch {
                figure.prepend('Check the Mermaid syntax')
              }
            }
            await Promise.all(
              [...main.querySelectorAll('img.local')].map((img) =>
                img.decode(),
              ),
            )
            await document.fonts.ready
            const links = []
            for (const a of main.querySelectorAll('a[href],[data-target]')) {
              if (
                a.closest('figure,svg') ||
                (!a.matches('a') && a.closest('a'))
              )
                continue
              const href = a.getAttribute('href') ?? a.dataset.target
              for (const { left, right, top, bottom } of a.getClientRects())
                links.push({ href, left, right, top, bottom })
            }
            const anchors = Object.create(null)
            for (const node of main.querySelectorAll('h1,h2,h3,h4,h5,h6,.ln')) {
              const slug =
                node.id ||
                node.textContent
                  .toLowerCase()
                  .trim()
                  .replace(/[^\p{L}\p{N} _-]/gu, '')
                  .replace(/ /g, '-')
              anchors[slug] ??= Math.max(
                0,
                Math.floor(node.getBoundingClientRect().top) - 12,
              )
            }
            return {
              links,
              anchors,
              width: main.scrollWidth,
              height: main.scrollHeight,
              diagrams: main.querySelectorAll('figure svg').length,
              math: main.querySelectorAll('.katex').length,
            }
          },
          documentHTML(source, doc),
          font,
          theme,
        )
      },
      async shot(x, y, height) {
        await page.evaluate(
          (x, y) =>
            (document.querySelector('main').style.transform =
              'translate(' + -x + 'px,' + -y + 'px)'),
          x,
          y,
        )
        return Buffer.from(
          await page.screenshot({
            type: 'png',
            fromSurface: true,
            ...(height
              ? {
                  clip: { x: 0, y: 0, width: page.viewport().width, height },
                  captureBeyondViewport: true,
                }
              : {}),
          }),
        )
      },
    }
  } catch (error) {
    await browser.close()
    throw error
  }
}
