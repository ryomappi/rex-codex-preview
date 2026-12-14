import fs from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'

type Metadata = {
  cwd?: string
  branch?: string
  kind?: 'Agent' | 'Review' | ''
}

export type Session = Metadata & {
  id: string
  file: string
  time: number
  title: string
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readRow(line: string) {
  try {
    const row: unknown = JSON.parse(line)
    if (record(row)) return row
  } catch {}
}

const home = process.env.CODEX_HOME || join(homedir(), '.codex')
const root = join(home, 'sessions')
// Read only the first record. A rollout can contain hundreds of MB of tool output.
export function metadata(file: string): Metadata {
  let fd
  try {
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.allocUnsafe(65536)
    let used = 0
    while (used < buffer.length) {
      const n = fs.readSync(fd, buffer, used, buffer.length - used, null)
      if (!n) break
      used += n
      if (buffer.subarray(0, used).includes(10)) break
    }
    const end = buffer.subarray(0, used).indexOf(10)
    const row = readRow(buffer.toString('utf8', 0, end < 0 ? used : end))
    if (row?.type !== 'session_meta' || !record(row.payload)) return {}
    const { cwd, git, thread_source } = row.payload
    const kind =
      thread_source === 'guardian_review'
        ? 'Review'
        : thread_source === 'subagent'
          ? 'Agent'
          : ''
    return {
      cwd: typeof cwd === 'string' ? cwd : undefined,
      branch:
        record(git) && typeof git.branch === 'string' ? git.branch : undefined,
      kind,
    }
  } catch {
    return {}
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}
export function sessions() {
  const titles = new Map<string, string>()
  if (fs.existsSync(join(home, 'session_index.jsonl'))) {
    for (const line of fs
      .readFileSync(join(home, 'session_index.jsonl'), 'utf8')
      .split('\n')) {
      const row = readRow(line)
      if (typeof row?.id === 'string' && typeof row.thread_name === 'string')
        titles.set(row.id, row.thread_name)
    }
  }
  const result: Session[] = []
  for (const path of fs.globSync('*/*/*/rollout-*.jsonl', { cwd: root })) {
    const id = path.slice(-42, -6)
    const file = join(root, path)
    const stat = fs.statSync(file, { throwIfNoEntry: false })
    if (stat && /^[\da-f-]{36}$/i.test(id)) {
      const meta = metadata(file)
      result.push({
        file,
        id,
        ...meta,
        title: titles.get(id) || meta.kind || 'Untitled session',
        time: stat.mtimeMs,
      })
    }
  }
  return result.sort((a, b) => b.time - a.time)
}

// Follow complete JSONL records only. Never render tool output or reasoning.
export class Thread {
  readonly file: string
  private ino?: number
  private offset = 0
  private pending = ''
  private decoder = new StringDecoder()
  answers: string[] = []
  cwd = process.cwd()
  bases: string[] = []
  note = ''

  constructor(file: string) {
    this.file = file
  }

  reset() {
    this.offset = 0
    this.pending = ''
    this.decoder = new StringDecoder()
    this.answers = []
    this.cwd = process.cwd()
    this.bases = []
    this.note = ''
  }

  update() {
    const { ino, size } = fs.statSync(this.file)
    if (this.ino !== undefined && (ino !== this.ino || size < this.offset))
      this.reset()
    this.ino = ino
    if (size === this.offset) return
    const fd = fs.openSync(this.file, 'r')
    const buf = Buffer.alloc(256 * 1024)
    try {
      while (this.offset < size) {
        const n = fs.readSync(
          fd,
          buf,
          0,
          Math.min(size - this.offset, buf.length),
          this.offset,
        )
        if (!n) break
        this.offset += n
        const lines = (
          this.pending + this.decoder.write(buf.subarray(0, n))
        ).split('\n')
        this.pending = lines.pop() ?? ''
        for (const line of lines) {
          const row = readRow(line)
          if (!record(row?.payload)) continue
          const p = row.payload
          if (
            (row.type === 'session_meta' || row.type === 'turn_context') &&
            typeof p.cwd === 'string' &&
            p.cwd
          )
            this.cwd = p.cwd
          if (
            row.type !== 'response_item' ||
            p.type !== 'message' ||
            p.role !== 'assistant' ||
            !Array.isArray(p.content)
          )
            continue
          const text = p.content
            .flatMap((c: unknown) =>
              record(c) && c.type === 'output_text' && typeof c.text === 'string'
                ? [c.text]
                : [],
            )
            .join('\n')
            .replace(/<oai-mem-citation>[\s\S]*?<\/oai-mem-citation>/g, '')
            .trim()
          if (!text) continue
          if (p.phase === 'commentary') this.note = text
          else if (!p.phase || p.phase === 'final_answer') {
            this.answers.push(text)
            this.bases.push(this.cwd)
            this.note = ''
          }
        }
      }
    } finally {
      fs.closeSync(fd)
    }
  }
}
