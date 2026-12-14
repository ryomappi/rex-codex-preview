import { readFileSync } from 'node:fs'
import type { MarkdownIt, Token } from 'markdown-it'

type InlineToken = Token & { badge?: string; prose?: boolean }
const icons = new Map<string, string>()
function icon(name: string) {
  const cached = icons.get(name)
  if (cached !== undefined) return cached
  const path = new URL(
    '../../node_modules/lucide-static/icons/' + name + '.svg',
    import.meta.url,
  )
  const svg = readFileSync(path, 'utf8')
  icons.set(name, svg)
  return svg
}
const extensions = {
  'file-code':
    'js jsx ts tsx mjs cjs vue svelte html css scss py rb rs c cc cpp cxx h hpp go java kt swift php lua sql r jl scala dart cs sh bash zsh fish pl ex exs zig wasm ipynb',
  'file-text': 'md mdx rst txt pdf tex doc docx ppt pptx log bib rtf',
  'file-json': 'json jsonc jsonl xml graphql',
  'file-cog': 'ini yml yaml toml conf env lock cfg properties',
  'file-image': 'jpg jpeg webp gif png svg heic avif ico bmp tiff',
  'file-archive': 'zip tar gz tgz bz2 rar xz 7z',
  'file-spreadsheet': 'csv tsv xls xlsx ods parquet',
  'file-video': 'mp4 mov webm avi mkv',
  'file-audio': 'mp3 wav flac ogg m4a',
  database: 'db sqlite sqlite3',
}
const types = new Map(
  Object.entries(extensions).flatMap(([k, v]) =>
    v.split(' ').map((ext): [string, string] => [ext, k]),
  ),
)
export function kind(value: string, linked: true): string
export function kind(value: string, linked?: boolean): string | null
export function kind(value: string, linked = false) {
  if (/^mailto:|^[^\s@]+@[^\s@]+\.[a-z]+$/i.test(value)) return 'mail'
  if (/^https?:\/\//i.test(value)) {
    if (/^https?:\/\/github\.com\//i.test(value))
      return /\/pull\//.test(value)
        ? 'git-pull-request'
        : /\/issues\//.test(value)
          ? 'circle-alert'
          : 'git-branch'
    return 'external-link'
  }
  if (/^(?:README|LICENSE)$/i.test(value)) return 'book-open'
  if (/^#\d+$/.test(value)) return 'hash'
  if (
    /^(?:git|npm|pnpm|yarn|cargo|pip|uv|brew|docker|kubectl|node|python3?|make|cd|ls|curl|rex|codex|sudo|npx)\s+/.test(
      value,
    )
  )
    return 'terminal'
  if (/^(?:[⌘⌥⇧⌃]|(?:cmd|ctrl|alt|shift|option|command)\s*\+)/i.test(value))
    return 'keyboard'
  const path = value.replace(/[?#].*$/, '').replace(/:\d+(?::\d+)?$/, '')
  const name = path.split(/[\\/]/).pop() ?? ''
  const ext = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  if (
    /^(?:\.env(?:\..*)?|\.gitignore|\.npmrc|Dockerfile|Makefile|Gemfile|CMakeLists.txt|LICENSE|README)$/i.test(
      name,
    )
  )
    return 'file-cog'
  const fileType = types.get(ext)
  if (name.includes('.') && fileType) return fileType
  if (
    /^(?:~?\/|\.\.?\/|[a-z]:\\|file:\/\/)/i.test(path) ||
    /^[\w.-]+\/[\w./-]+$/.test(path)
  )
    return !name || !name.includes('.') ? 'folder' : 'file'
  return linked ? 'link' : null
}
export function decorate(md: MarkdownIt) {
  const validate = md.validateLink
  md.validateLink = (url) => /^file:\/\//i.test(url) || validate(url)
  md.linkify.set({ fuzzyLink: false })
  const rules = md.renderer.rules
  const { code_inline: inline, fence, text } = rules
  rules.code_inline = (tokens, i, ...rest) => {
    const k = kind(tokens[i].content)
    const active =
      k &&
      /^(file|folder|database|book-open|git-|external-link|circle-alert)/.test(
        k,
      )
    const attr = active
      ? ' data-target="' + md.utils.escapeHtml(tokens[i].content) + '"'
      : ''
    return inline(tokens, i, ...rest).replace(
      /^<code>/,
      () =>
        (k === 'keyboard' ? '<code class="shortcut">' : '<code' + attr + '>') +
        (k ? icon(k) : ''),
    )
  }
  rules.link_open = (tokens, i, opts, env, self) =>
    self.renderToken(tokens, i, opts) +
    icon(kind(String(tokens[i].attrGet('href') || ''), true))
  rules.image = (tokens, i) =>
    '<code data-target="' +
    md.utils.escapeHtml(String(tokens[i].attrGet('src') || '')) +
    '">' +
    icon('image') +
    md.utils.escapeHtml(tokens[i].content || 'Image') +
    '</code>'
  rules.fence = (tokens, i, ...rest) => {
    const lang = tokens[i].info.trim().split(/\s/)[0]
    const source = fence(tokens, i, ...rest)
    if (!lang || lang === 'mermaid') return source
    const k = /^(bash|sh|shell|console|zsh|powershell)$/.test(lang)
      ? 'terminal'
      : 'code-xml'
    return (
      '<div class="snippet"><header>' +
      icon(k) +
      md.utils.escapeHtml(lang) +
      '</header>' +
      source +
      '</div>'
    )
  }
  const alerts: Record<string, string> = {
    NOTE: 'info',
    TIP: 'lightbulb',
    IMPORTANT: 'circle-alert',
    WARNING: 'triangle-alert',
    CAUTION: 'octagon-alert',
  }
  rules.text = (tokens, i, ...rest) => {
    const t: InlineToken = tokens[i]
    if (t.badge) return icon(t.badge) + md.utils.escapeHtml(t.content)
    // Only decorate standalone paths in prose, never code blocks, URLs or link labels.
    if (t.prose)
      return md.utils
        .escapeHtml(t.content)
        .replace(
          /(^|[\s（「(])((?:~?\/|\.\.?\/|[\w.-]+\/)[\w./@-]+|[\w.-]+\.[a-zA-Z0-9]+)(?=$|[\s,、。）」)])/g,
          (all, space, path) => {
            const k = kind(path)
            return k
              ? space +
                  '<span class="path" data-target="' +
                  path +
                  '">' +
                  icon(k) +
                  path +
                  '</span>'
              : all
          },
        )
    return text(tokens, i, ...rest)
  }
  md.core.ruler.after('inline', 'badges', (state) => {
    const ts = state.tokens
    for (const [i, t] of ts.entries()) {
      if (t.type !== 'inline' || !t.children) continue
      const children: InlineToken[] = t.children
      let linked = false
      for (const child of children) {
        if (child.type === 'link_open') linked = true
        if (child.type === 'link_close') linked = false
        if (child.type === 'text') child.prose = !linked
      }
      const first = children[0],
        parent = ts[i - 2]
      if (first?.type !== 'text') continue
      const alert = first.content.match(
        /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/,
      )
      if (parent?.type === 'blockquote_open' && alert) {
        parent.attrSet('class', 'alert ' + alert[1])
        first.badge = alerts[alert[1]]
        first.content = first.content.replace(alert[0], alert[1] + '  ')
        if (children[1]?.type === 'softbreak') children[1].type = 'hardbreak'
      }
      const task = first.content.match(/^\[([ xX])\]\s+/)
      if (parent?.type === 'list_item_open' && task) {
        parent.attrSet('class', task[1] === ' ' ? 'task' : 'task done')
        first.badge = task[1] === ' ' ? 'square' : 'square-check'
        first.content = first.content.slice(task[0].length)
      }
    }
  })
}
