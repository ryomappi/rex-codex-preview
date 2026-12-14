import fs from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
const home = process.env.CODEX_HOME || join(homedir(), '.codex')
const root = join(home, 'sessions')
// Read only the first record. A rollout can contain hundreds of MB of tool output.
export function metadata(file) {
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
    const row = JSON.parse(buffer.toString('utf8', 0, end < 0 ? used : end))
    if (row.type !== 'session_meta') return {}
    const { cwd, git, thread_source } = row.payload
    const kind =
      thread_source === 'guardian_review'
        ? 'Review'
        : thread_source === 'subagent'
          ? 'Agent'
          : ''
    return { cwd, branch: git?.branch, kind }
  } catch {
    return {}
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}
export function sessions() {
  const titles = new Map()
  if (fs.existsSync(join(home, 'session_index.jsonl'))) {
    for (const line of fs
      .readFileSync(join(home, 'session_index.jsonl'), 'utf8')
      .split('\n')) {
      try {
        const { id, thread_name } = JSON.parse(line)
        titles.set(id, thread_name)
      } catch {}
    }
  }
  const result = []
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
  constructor(file) {
    this.file = file
    this.reset()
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
    if (ino !== this.ino || size < this.offset) this.reset()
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
        this.pending = lines.pop()
        for (const line of lines) {
          let row
          try {
            row = JSON.parse(line)
          } catch {
            continue
          }
          const p = row.payload
          if (
            (row.type === 'session_meta' || row.type === 'turn_context') &&
            p?.cwd
          )
            this.cwd = p.cwd
          if (
            row.type !== 'response_item' ||
            p?.type !== 'message' ||
            p.role !== 'assistant'
          )
            continue
          const text = p.content
            .filter((c) => c.type === 'output_text')
            .map((c) => c.text)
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
