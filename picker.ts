import { basename } from 'node:path'
import { homedir } from 'node:os'
import type { Key } from 'node:readline'
import type { Session } from './sessions.ts'

const normalize = (s: string) => s.normalize('NFKC').toLowerCase()
function shortPath(path = '') {
  const home = homedir()
  return path === home
    ? '~'
    : path.startsWith(home + '/')
      ? '~' + path.slice(home.length)
      : path || 'Unknown folder'
}
function describe(item: Session) {
  const date = new Date(item.time)
  const [month, day, hour, minute] = [
    date.getMonth() + 1,
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
  ].map((n) => String(n).padStart(2, '0'))
  const dateKey = date.getFullYear() + '-' + month + '-' + day
  const stamp = month + '/' + day + ' ' + hour + ':' + minute
  const folder = shortPath(item.cwd)
  const project = basename(folder) || folder
  const search = normalize(
    [
      item.title,
      item.id,
      item.cwd,
      folder,
      item.branch,
      item.kind,
      dateKey,
      stamp,
    ].join(' '),
  )
  return { ...item, folder, project, stamp, search }
}

type SessionRow = ReturnType<typeof describe> & { group?: false }
type FolderRow = {
  group: true
  id: string
  folder: string
  closed: boolean
  count: number
}
export type Row = SessionRow | FolderRow
export type PickerCommand =
  | 'view'
  | 'activate'
  | 'paint'
  | 'search'
  | 'typing'
  | 'agents'
  | 'ignore'

export class SessionPicker {
  items: SessionRow[] = []
  rows: Row[] = []
  count = 0
  agentCount = 0
  tree = false
  all = false
  editing = false
  query = ''
  collapsed = new Set<string>()
  selected = 0
  start = 0
  constructor(items: Session[]) {
    this.reload(items)
  }
  get row(): Row | undefined {
    return this.rows[this.selected]
  }
  reload(items: Session[], id = this.row?.id) {
    this.items = items.map(describe)
    this.agentCount = this.items.filter((i) => i.kind).length
    this.editing = false
    this.refresh(id)
  }
  refresh(id?: string) {
    const terms = normalize(this.query).split(/\s+/).filter(Boolean)
    const matches = this.items.filter(
      (i) => (this.all || !i.kind) && terms.every((t) => i.search.includes(t)),
    )
    this.count = matches.length
    this.rows = matches
    if (this.tree) {
      const groups = Map.groupBy(matches, (item) => item.folder)
      this.rows = []
      for (const [folder, children] of groups) {
        const closed = this.collapsed.has(folder)
        this.rows.push({
          group: true,
          id: 'folder:' + folder,
          folder,
          closed,
          count: children.length,
        })
        if (!closed) this.rows.push(...children)
      }
    }
    this.selected = this.rows.findIndex((i) => i.id === id)
    if (this.selected < 0) {
      this.selected = Math.max(
        0,
        this.rows.findIndex((i) => !i.group),
      )
      this.start = 0
    }
  }
  setQuery(query: string) {
    this.query = query
    this.collapsed.clear()
    this.refresh()
  }
  toggleView() {
    const id = this.row?.id
    this.tree = !this.tree
    this.collapsed.clear()
    this.refresh(id)
  }
  toggleAgents() {
    this.all = !this.all
    this.refresh(this.row?.id)
  }
  fold(close: boolean) {
    const row = this.row
    if (!this.tree || !row) return
    if (close) this.collapsed.add(row.folder)
    else this.collapsed.delete(row.folder)
    this.refresh('folder:' + row.folder)
  }
  activate(index = this.selected) {
    const row = this.rows[index]
    if (!row) return
    this.selected = index
    if (row.group) {
      this.fold(!row.closed)
      return
    }
    this.editing = false
    return row
  }
  key(
    str: string | undefined,
    { name, ctrl, meta }: Key,
    size = 1,
  ): PickerCommand | undefined {
    if (name === 'tab') return 'view'
    if (name === 'return') return 'activate'
    if (name === 'escape' && (this.editing || this.query)) {
      this.editing = false
      this.setQuery('')
      return 'paint'
    }
    if (ctrl && name === 'f') return 'search'
    if (this.editing) {
      let next
      if (ctrl && name === 'u') next = ''
      else if (name === 'backspace' || name === 'delete')
        next = Array.from(this.query).slice(0, -1).join('')
      else if (str && !ctrl && !meta && !/[\p{Cc}]/u.test(str))
        next = this.query + str
      if (next !== undefined) {
        this.setQuery(next)
        return 'typing'
      }
    } else {
      if (str === '/') return 'search'
      if (str === 'a') return 'agents'
    }
    if (name === 'left' || name === 'right') this.fold(name === 'left')
    else {
      const steps: Record<string, number> = {
        up: -1,
        down: 1,
        j: this.editing ? 0 : 1,
        k: this.editing ? 0 : -1,
        pageup: -size,
        pagedown: size,
        home: -Infinity,
        end: Infinity,
      }
      const step = name && steps[name]
      if (!step) return this.editing ? 'ignore' : undefined
      this.move(step)
    }
    return 'paint'
  }
  move(step: number) {
    this.selected = Math.max(
      0,
      Math.min(this.rows.length - 1, this.selected + step),
    )
  }
  visible(size: number) {
    this.start = Math.max(
      0,
      Math.min(this.start, this.selected, this.rows.length - size),
    )
    if (this.selected >= this.start + size)
      this.start = this.selected - size + 1
    return this.rows.slice(this.start, this.start + size)
  }
}
