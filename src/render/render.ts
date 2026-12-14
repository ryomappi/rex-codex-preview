import type { Turn } from '../session/history.ts'
import { decorate } from './decorate.ts'
import { installInteraction, type NativeEvent } from '../rex/pane.ts'
import { webkit } from '../rex/webkit.ts'
import MarkdownIt, { type RendererRule } from 'markdown-it'
import texmath from 'markdown-it-texmath'
import katex from 'katex'
import type { LinkRegion, LocalDocument } from '../links.ts'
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
  readFileSync(new URL('../../node_modules/' + name, import.meta.url), 'utf8')
const styles =
  asset('katex/dist/katex.min.css').replace(
    /url\(fonts\/([^)]*)\)/g,
    (_, file: string) =>
      file.endsWith('.woff2')
        ? 'url(data:font/woff2;base64,' +
          readFileSync(
            new URL('../../node_modules/katex/dist/fonts/' + file, import.meta.url),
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
async function turnHTML(turn: Turn, id: number, theme: Theme) {
  const question = turn.question
    ? '<div class="question"><b>You</b>' +
      (await documentHTML(turn.question, null, theme)) +
      '</div>'
    : ''
  const answer = await documentHTML(
    turn.answer || 'Waiting for an answer...',
    null,
    theme,
  )
  return `<section data-turn="${id}">${question}<div class="author">Codex <span>· ${id + 1}</span></div>${answer}</section>`
}

export async function renderer(onEvent?: (event: NativeEvent) => void) {
  const page = await webkit(onEvent)
  try {
    await page.setContent(`<!doctype html><meta charset=utf-8>
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:">
      <style>${styles}</style><main></main>`)
    await page.load('(' + installInteraction.toString() + ')()')
    let mermaidLoaded = false
    let previous = new Map<Turn, { theme: Theme; html: string; id: number }>()
    return {
      close: page.close,
      attach: page.attach,
      show: page.show,
      async layout(
        source: string | Turn[],
        width: number,
        height: number,
        scale: number,
        font: number,
        theme: Theme = 'dark',
        doc: LocalDocument | null = null,
        start = 0,
        native = false,
      ) {
        page.setViewport(width, height, scale)
        let body: string
        if (typeof source === 'string')
          body = await documentHTML(source, doc, theme)
        else {
          const next: typeof previous = new Map()
          const sections = await Promise.all(
            source.map(async (turn, i) => {
              const id = start + i
              const cached = previous.get(turn)
              const html =
                cached?.theme === theme && cached.id === id
                  ? cached.html
                  : await turnHTML(turn, id, theme)
              next.set(turn, { theme, html, id })
              return html
            }),
          )
          previous = next
          body = sections.join('')
        }
        if (!mermaidLoaded && body.includes('<figure>')) {
          await page.load(asset('mermaid/dist/mermaid.min.js'))
          mermaidLoaded = true
        }
        return page.evaluate(
          async (html, font, theme, highlight, native) => {
            Object.assign(window, { rexNative: false })
            window.scrollTo(0, 0)
            document.documentElement.style.overflow = native ? 'auto' : 'hidden'
            document.documentElement.className =
              theme + (native ? ' native' : '')
            if (html.includes('<figure>'))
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
              const section = a.closest('section[data-turn]')
              const turn = section
                ? Number(section.getAttribute('data-turn'))
                : undefined
              for (const { left, right, top, bottom } of a.getClientRects())
                links.push({ href, turn, left, right, top, bottom })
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
              const turn = node
                .closest('section[data-turn]')
                ?.getAttribute('data-turn')
              const key = turn == null ? slug : turn + ':' + slug
              anchors[key] ??= Math.max(
                0,
                Math.floor(node.getBoundingClientRect().top) - 12,
              )
            }
            Object.assign(window, { rexNative: native })
            return {
              positions: [
                ...main.querySelectorAll('main > section[data-turn]'),
              ].map((section) => ({
                id: Number(section.getAttribute('data-turn')),
                top: Math.max(
                  0,
                  Math.floor(section.getBoundingClientRect().top) - 12,
                ),
              })),
              links,
              anchors,
              width: main.scrollWidth,
              height: main.scrollHeight,
              diagrams: main.querySelectorAll('figure svg').length,
              math: main.querySelectorAll('.katex').length,
            }
          },
          body,
          font,
          theme,
          doc?.highlight,
          native,
        )
      },
      shot: page.shot,
    }
  } catch (error) {
    await page.close()
    throw error
  }
}
