import {
  codeToTokens,
  bundledLanguages,
  type BundledLanguage,
  type ThemedToken,
} from 'shiki'
import MarkdownIt from 'markdown-it'
const { escapeHtml } = new MarkdownIt().utils
export type Theme = 'dark' | 'light'

function isBundledLanguage(lang: string): lang is BundledLanguage {
  return Object.hasOwn(bundledLanguages, lang)
}

function ink(color?: string) {
  return color === '#6A737D' ? '#929EAD' : color
}

const aliases = new Map(
  Object.entries({
    h: 'cpp',
    hpp: 'cpp',
    cc: 'cpp',
    cxx: 'cpp',
    'c++': 'cpp',
    mjs: 'javascript',
    cjs: 'javascript',
    py: 'python',
    rs: 'rust',
    rb: 'ruby',
    kt: 'kotlin',
    tex: 'latex',
    md: 'markdown',
    lua: 'lua',
    yml: 'yaml',
    zsh: 'shellscript',
    console: 'shellscript',
    shell: 'shellscript',
    sh: 'shellscript',
    jsx: 'jsx',
    tsx: 'tsx',
    m: 'objective-c',
    vue: 'vue',
    cs: 'csharp',
    patch: 'diff',
  }),
)

// Tokenize the entire file to preserve multiline scopes, then build independent
// rows. The gutter never inherits token colors and wrapped lines keep one number.
export async function codeBlock(
  text: string,
  language: string,
  theme: Theme,
  source = false,
) {
  const key = language.toLowerCase()
  const lang = aliases.get(key) ?? key
  const value = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  let lines: ThemedToken[][] | undefined
  if (value.length <= 250000 && isBundledLanguage(lang)) {
    try {
      lines = (await codeToTokens(value, { lang, theme: `github-${theme}` }))
        .tokens
    } catch {
      /* Preserve plain text if a grammar cannot be loaded. */
    }
  }
  const raw = value.split('\n')
  const gutter = source || Boolean(language && raw.length > 2)
  const digits = String(raw.length).length
  const html = raw
    .map((line, i) => {
      const tokens = lines?.[i]
      const body =
        tokens && tokens.map((t) => t.content).join('') === line
          ? tokens
              .map(
                (t) =>
                  '<span style="color:' +
                  (theme === 'dark' ? ink(t.color) : t.color) +
                  '">' +
                  escapeHtml(t.content) +
                  '</span>',
              )
              .join('')
          : escapeHtml(line)
      const number = gutter
        ? '<span class="ln"' +
          (source ? ' id="L' + (i + 1) + '"' : '') +
          '>' +
          (i + 1) +
          '</span>'
        : ''
      const indent = Math.min(
        12,
        (line.match(/^\s*/)?.[0] ?? '').replace(/\t/g, '    ').length + 2,
      )
      const change =
        lang === 'diff' && /^[+-]/.test(line)
          ? line[0] === '+'
            ? ' added'
            : ' removed'
          : ''
      return (
        '<span class="code-row' +
        change +
        '">' +
        number +
        '<span class="code-body" style="--indent:' +
        indent +
        'ch">' +
        body +
        '</span></span>'
      )
    })
    .join('')
  return (
    '<pre class="listing' +
    (source ? ' source' : '') +
    '" style="--digits:' +
    digits +
    'ch"><code>' +
    html +
    '</code></pre>'
  )
}
