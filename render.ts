import { decorate } from './decorate.ts'
import puppeteer from 'puppeteer-core'
import MarkdownIt, { type RendererRule } from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import type { LinkRegion, LocalDocument } from './links.ts'
import { codeBlock, type Theme } from './code.ts'
import { readFileSync } from 'node:fs'

declare const mermaid: typeof import('mermaid').default
declare module 'markdown-it' {
  interface Env {
    blocks?: Promise<string>[]
    theme?: Theme
  }
}

export type Renderer = Awaited<ReturnType<typeof renderer>>
export type Layout = Awaited<ReturnType<Renderer['layout']>>

const asset = (name: string) =>
  readFileSync(new URL('./node_modules/' + name, import.meta.url), 'utf8')
const styles =
  asset('katex/dist/katex.min.css').replace(
    /url\(fonts\/([^)]*)\)/g,
    (_, file: string) =>
      file.endsWith('.woff2')
        ? 'url(data:font/woff2;base64,' +
          readFileSync(
            new URL('./node_modules/katex/dist/fonts/' + file, import.meta.url),
          ).toString('base64') +
          ')'
        : 'url("")',
  ) + readFileSync(new URL('./style.css', import.meta.url), 'utf8')
const md = new MarkdownIt({
  linkify: true,
}).use(texmath, {
  engine: katex,
  delimiters: ['dollars', 'brackets', 'gitlab'],
  katexOptions: { trust: false, maxSize: 20 },
})
const block: RendererRule = (tokens, i, _opts, env) => {
  const { content, info } = tokens[i]
  const lang = info.trim().split(/\s/)[0]
  if (lang === 'mermaid')
    return '<figure><pre>' + md.utils.escapeHtml(content) + '</pre></figure>'
  if (!env?.blocks || !env.theme) throw Error('Missing code block context')
  const id = env.blocks.push(codeBlock(content, lang, env.theme)) - 1
  return '<code-slot data-id="' + id + '"></code-slot>'
}
md.renderer.rules.fence = block
md.renderer.rules.code_block = block
decorate(md)

async function documentHTML(
  source: string,
  doc: LocalDocument | null,
  theme: Theme,
) {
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
  if (doc?.type === 'source') return codeBlock(source, doc.lang, theme, true)
  const pending: Promise<string>[] = []
  const html = md.render(source, { blocks: pending, theme })
  const blocks = await Promise.all(pending)
  return html.replace(
    /<code-slot data-id="(\d+)"><\/code-slot>/g,
    (_, id: string) => blocks[Number(id)],
  )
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
        source: string,
        width: number,
        height: number,
        scale: number,
        font: number,
        theme: Theme = 'dark',
        doc: LocalDocument | null = null,
      ) {
        await page.setViewport({ width, height, deviceScaleFactor: scale })
        return page.evaluate(
          async (html, font, theme, highlight) => {
            document.documentElement.className = theme
            mermaid.initialize({
              startOnLoad: false,
              securityLevel: 'strict',
              theme: theme === 'dark' ? 'dark' : 'default',
              suppressErrorRendering: true,
              flowchart: { useMaxWidth: true },
              themeVariables: { fontFamily: 'sans-serif' },
            })

            const main = document.getElementsByTagName('main')[0]
            main.style.transform = 'none'
            main.style.fontSize = font + 'px'
            main.innerHTML = html
            if (highlight)
              document
                .getElementById(highlight)
                ?.closest('.code-row')
                ?.classList.add('focus-line')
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
              [...main.querySelectorAll<HTMLImageElement>('img.local')].map(
                (img) => img.decode(),
              ),
            )
            await document.fonts.ready
            const links: LinkRegion[] = []
            for (const a of main.querySelectorAll('a[href],[data-target]')) {
              if (
                a.closest('figure,svg') ||
                (!a.matches('a') && a.closest('a'))
              )
                continue
              const href =
                a.getAttribute('href') ?? a.getAttribute('data-target')
              if (href === null) continue
              for (const { left, right, top, bottom } of a.getClientRects())
                links.push({ href, left, right, top, bottom })
            }
            const anchors: Record<string, number> = Object.create(null)
            for (const node of main.querySelectorAll(
              'h1,h2,h3,h4,h5,h6,.ln[id]',
            )) {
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
          await documentHTML(source, doc, theme),
          font,
          theme,
          doc?.highlight,
        )
      },
      async shot(x: number, y: number, height?: number) {
        await page.evaluate(
          (x, y) =>
            (document.getElementsByTagName('main')[0].style.transform =
              'translate(' + -x + 'px,' + -y + 'px)'),
          x,
          y,
        )
        const viewport = page.viewport()
        if (!viewport) throw Error('Missing preview viewport')
        return Buffer.from(
          await page.screenshot({
            type: 'png',
            fromSurface: true,
            ...(height
              ? {
                  clip: { x: 0, y: 0, width: viewport.width, height },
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
