import { Readable } from 'node:stream'
import { nativeEvent, type Pane, type NativeEvent } from './pane.ts'
import { spawn, execFile } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'

export async function executable() {
  const source = fileURLToPath(new URL('WebKitPreview.swift', import.meta.url))
  const cache = fileURLToPath(
    new URL('../../node_modules/.cache/rex-preview/', import.meta.url),
  )
  const hash = createHash('sha256')
    .update(readFileSync(source))
    .digest('hex')
    .slice(0, 16)
  const path = join(cache, 'WebKitPreview-' + process.arch + '-' + hash)
  if (!existsSync(path)) {
    await mkdir(cache, { recursive: true })
    const temporary = path + '.' + process.pid
    await promisify(execFile)('/usr/bin/swiftc', [source, '-o', temporary])
    await rename(temporary, path)
  }
  return path
}

export async function webkit(onEvent?: (event: NativeEvent) => void) {
  const child = spawn(await executable(), [], {
    stdio: ['pipe', 'pipe', 'inherit', 'pipe'],
  })

  const { stdin: input, stdout } = child
  if (!input || !stdout || !(child.stdio[3] instanceof Readable))
    throw Error('WebKit pipes unavailable')
  const stdin = input
  createInterface({ input: child.stdio[3] }).on('line', (line) => {
    const event = nativeEvent(JSON.parse(line))
    if (event) onEvent?.(event)
  })
  const closed = new Promise<void>((resolve) =>
    child.once('close', () => resolve()),
  )
  const lines = createInterface({ input: stdout })[Symbol.asyncIterator]()
  let failure: Error | undefined
  child.on('error', (error) => {
    failure = error
  })
  stdin.on('error', (error) => {
    failure = error
  })
  async function send<T>(request: object): Promise<T> {
    if (failure) throw failure
    const data = JSON.stringify(request)
    stdin.write(data + '\n')
    const timeout = setTimeout(() => {
      failure = Error('WebKit did not respond')
      child.kill()
    }, 30000)
    const line = await lines.next().finally(() => clearTimeout(timeout))
    if (line.done) throw failure ?? Error('WebKit exited')
    const reply = JSON.parse(line.value)
    if (reply.error) throw Error(reply.error)
    return reply.result
  }
  let size = { width: 640, height: 480, scale: 1 }
  return {
    close() {
      stdin.end()
      return closed
    },
    attach(pane?: Pane) {
      return send<boolean>({ attach: true, pane })
    },
    show(x: number, y: number) {
      return send<void>({ show: true, x, y })
    },
    setContent(html: string) {
      return send<void>({ html })
    },
    setViewport(width: number, height: number, scale: number) {
      size = { width, height, scale }
    },
    evaluate<T extends unknown[], R>(
      fn: (...args: T) => Promise<R>,
      ...args: T
    ) {
      return send<R>({
        ...size,
        script: '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')',
      })
    },
    load(script: string) {
      return send<void>({ library: script })
    },
    async shot(x: number, y: number, height = size.height) {
      return Buffer.from(
        await send<string>({ ...size, x, y, height }),
        'base64',
      )
    },
  }
}
