import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { homedir } from 'node:os'
import { basename, dirname, extname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { stat, readFile, readdir } from 'node:fs/promises'
const run = promisify(execFile)

type Destination =
  | { url: string; path?: never; anchor?: never }
  | { anchor: string; path?: string; url?: never }

export type LinkRegion = {
  turn?: number
  href: string
  left: number
  right: number
  top: number
  bottom: number
}

type Pagination = { page: number; pages: number }
type Unpaged = { page?: never; pages?: never }
type TextFile = { text: string; lang: string } & Unpaged

export type LocalDocument = {
  path: string
  title: string
  base: string
  x: number
  y: number
  last?: string
  anchor?: string
  highlight?: string
} & (
  | ({ type: 'source' } & TextFile)
  | ({ type: 'markdown' } & TextFile)
  | ({ type: 'image'; src: string; text?: never } & (Pagination | Unpaged))
  | ({
      type: 'directory'
      entries: { label: string; href: string }[]
      truncated: boolean
      text?: never
    } & Unpaged)
)

export function target(raw: string, base: string): Destination {
  if (!raw || /[\x00-\x1f]/.test(raw)) throw Error('Invalid link')
  if (/^https?:\/\//i.test(raw)) {
    const url = new URL(raw)
    if (url.username || url.password)
      throw Error('URLs with embedded credentials are not supported')
    return { url: url.href }
  }
  if (raw.startsWith('//')) return target('https:' + raw, base)
  if (raw.startsWith('#')) return { anchor: decodeURIComponent(raw.slice(1)) }
  if (
    /^[a-z][a-z+.-]*:/i.test(raw) &&
    !/^file:\/\//i.test(raw) &&
    !/^[^:]+\.[\w-]+:\d+(?::\d+)?$/.test(raw)
  )
    throw Error('Unsupported link type')
  const hash = raw.indexOf('#')
  let anchor = hash < 0 ? '' : decodeURIComponent(raw.slice(hash + 1))
  anchor = anchor.replace(/^L(\d+)(?:C\d+|-L?\d+)$/i, 'L$1')
  const part = raw.split(/[?#]/)[0]
  let path = /^file:/i.test(part)
    ? fileURLToPath(part)
    : decodeURIComponent(part)
  path = path.replace(/:(\d+)(?::\d+)?$/, (_, n) => {
    anchor = 'L' + n
    return ''
  })
  if (!path || path.includes('\0')) throw Error('Invalid path')
  if (path.startsWith('~/')) path = resolve(homedir(), path.slice(2))
  return { path: resolve(base, path), anchor }
}
export type Launch = (command: string, args: string[]) => unknown

export async function openWeb(url: string, launch: Launch = run) {
  const parsed = target(url, '.')
  if (!parsed.url) throw Error('Invalid URL')
  await launch('/usr/bin/open', [parsed.url])
}
export function hit(
  links: readonly LinkRegion[],
  col: number,
  row: number,
  x: number,
  y: number,
) {
  const px = x + (col - 0.5) * 8,
    py = y + (row - 1.5) * 16
  return links.find(
    ({ left, right, top, bottom }) =>
      px >= left && px < right && py >= top && py < bottom,
  )
}
export async function loadFile(path: string, page = 1): Promise<LocalDocument> {
  const info = await stat(path)
  const title = basename(path) || '/'
  const tab = { path, title, base: dirname(path), x: 0, y: 0 }
  if (info.isDirectory()) {
    const entries = await readdir(path, { withFileTypes: true })
    entries.sort(
      (a, b) =>
        Number(b.isDirectory()) - Number(a.isDirectory()) ||
        a.name.localeCompare(b.name),
    )
    return {
      ...tab,
      type: 'directory',
      base: path,
      entries: [
        { label: '../', href: pathToFileURL(dirname(path)).href },
        ...entries.slice(0, 2000).map((entry) => ({
          label: entry.name + (entry.isDirectory() ? '/' : ''),
          href: pathToFileURL(resolve(path, entry.name)).href,
        })),
      ],
      truncated: entries.length > 2000,
    }
  }
  if (!info.isFile()) throw Error('Only regular files can be opened')
  const ext = extname(path).toLowerCase().slice(1)
  if (ext === 'pdf') {
    const { stdout } = await run(
      '/usr/bin/osascript',
      [
        '-l',
        'JavaScript',
        fileURLToPath(new URL('pdf.jxa', import.meta.url)),
        path,
        String(page),
      ],
      { timeout: 15000, maxBuffer: 24 * 1024 * 1024 },
    )
    const result: unknown = JSON.parse(stdout)
    if (
      !result ||
      typeof result !== 'object' ||
      !('pages' in result) ||
      typeof result.pages !== 'number' ||
      !Number.isSafeInteger(result.pages) ||
      result.pages < page ||
      !('image' in result) ||
      typeof result.image !== 'string'
    )
      throw Error('Invalid PDF preview')
    const { pages, image } = result
    return {
      ...tab,
      type: 'image',
      src: 'data:image/png;base64,' + image,
      page,
      pages,
    }
  }
  const image = /^(png|jpe?g|gif|webp|avif|bmp|svg)$/.test(ext)
  if (info.size > (image ? 20 : 2) * 1024 * 1024)
    throw Error('Preview size limit exceeded (20 MB for images, 2 MB for text)')
  const data = await readFile(path)
  if (image)
    return {
      ...tab,
      type: 'image',
      src:
        'data:image/' +
        (ext === 'svg' ? 'svg+xml' : ext === 'jpg' ? 'jpeg' : ext) +
        ';base64,' +
        data.toString('base64'),
    }
  if (data.includes(0)) throw Error('Unsupported binary file')
  const text = new TextDecoder('utf-8', { fatal: true }).decode(data)
  return {
    ...tab,
    text,
    type: /^(md|markdown|mdown|mdx)$/.test(ext) ? 'markdown' : 'source',
    lang: ext,
  }
}
