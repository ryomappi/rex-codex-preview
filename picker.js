import { basename } from 'node:path'
import { homedir } from 'node:os'

const normalize = (s) => s.normalize('NFKC').toLowerCase()
function shortPath(path) {
  const home = homedir()
  return path === home
    ? '~'
    : path.startsWith(home + '/')
      ? '~' + path.slice(home.length)
      : path || 'Unknown folder'
}
function describe(item) {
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

export class SessionPicker {
  rows = []
  tree = false
  all = false
  editing = false
  query = ''
  collapsed = new Set()
  selected = 0
  start = 0
  constructor(items) {
    this.reload(items)
  }
  get row() {
    return this.rows[this.selected]
  }
  reload(items, id = this.row?.id) {
    this.items = items.map(describe)
    this.agentCount = this.items.filter((i) => i.kind).length
    this.editing = false
    this.refresh(id)
  }
  refresh(id) {
    const terms = normalize(this.query).split(/\s+/).filter(Boolean)
    const matches = this.items.filter(
      (i) => (this.all || !i.kind) && terms.every((t) => i.search.includes(t)),
    )
    this.count = matches.length
    this.rows = matches
    if (this.tree) {
      const groups = new Map()
      for (const item of matches) {
        if (!groups.has(item.folder)) groups.set(item.folder, [])
        groups.get(item.folder).push(item)
      }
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
  setQuery(query) {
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
  fold(close) {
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
    if (row.group) return this.fold(!row.closed)
    this.editing = false
    return row
  }
  key(str, { name, ctrl, meta }, size) {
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
      const step = {
        up: -1,
        down: 1,
        j: !this.editing && 1,
        k: !this.editing && -1,
        pageup: -size,
        pagedown: size,
        home: -Infinity,
        end: Infinity,
      }[name]
      if (!step) return this.editing ? 'ignore' : undefined
      this.move(step)
    }
    return 'paint'
  }
  move(step) {
    this.selected = Math.max(
      0,
      Math.min(this.rows.length - 1, this.selected + step),
    )
  }
  visible(size) {
    this.start = Math.max(
      0,
      Math.min(this.start, this.selected, this.rows.length - size),
    )
    if (this.selected >= this.start + size)
      this.start = this.selected - size + 1
    return this.rows.slice(this.start, this.start + size)
  }
}
