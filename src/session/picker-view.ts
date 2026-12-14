import type { Row, SessionPicker } from './picker.ts'
import { fit, hints, type Action } from '../ui.ts'

type Line = {
  text: string
  style: 'bar' | 'normal' | 'muted' | 'accent'
}

type Target =
  | { label: string; command: 'view' | 'agents' | 'search'; index?: never }
  | { label: string; command: 'activate'; index: number }

export const pageSize = (rows: number) => Math.max(1, rows - 4)

function searchLine({ query, editing }: SessionPicker, width: number) {
  if (!editing) return query ? 'Search  ' + query : '/ Search sessions'
  const reversed = Array.from(query).reverse().join('')
  const tail = Array.from(fit(reversed, Math.max(1, width - 12)))
    .reverse()
    .join('')
  return 'Search  ' + (tail === query ? '' : '...') + tail + '|'
}

function emptyMessage(list: SessionPicker) {
  if (list.query) return 'No matches. Try another search.'
  if (list.agentCount) return 'No chats. Select All to show agents.'
  return 'No sessions found.'
}

function entryLine(item: Row, tree: boolean, width: number) {
  if (item.group)
    return (item.closed ? '+ ' : '- ') + '(' + item.count + ') ' + item.folder
  const kind =
    item.kind && item.kind !== item.title ? '[' + item.kind + '] ' : ''
  const project = !tree && width >= 60 ? fit(item.project, 14, 16) : ''
  return (tree ? '  |  ' : '') + item.stamp + '  ' + project + kind + item.title
}

function details(item: Row | undefined) {
  if (!item) return ''
  if (item.group) return item.folder
  return [item.id.slice(-6), item.branch, item.folder]
    .filter(Boolean)
    .join('  ')
}

export function pickerView(
  list: SessionPicker,
  columns: number,
  rows: number,
  mode: string,
) {
  const width = columns - 2,
    size = pageSize(rows)
  const view = list.tree ? '[ Folders ]' : '[ Recent ]'
  const filter = list.all ? '[ All ]' : '[ Chats ]'
  const header = view + '  ' + filter
  const total = list.items.length - (list.all ? 0 : list.agentCount)
  const count = list.count + '/' + total + (width >= 49 ? ' sessions' : '')
  const entries = list.visible(size)
  const start = list.start
  const lines: Line[] = [
    { text: header + '   ' + count, style: 'bar' },
    { text: searchLine(list, width), style: list.editing ? 'accent' : 'muted' },
  ]
  for (const item of entries) {
    const selected = item === list.row
    lines.push({
      text: (selected ? '> ' : '  ') + entryLine(item, list.tree, width),
      style: selected ? 'bar' : item.group ? 'accent' : 'normal',
    })
  }
  while (lines.length < size + 2)
    lines.push({
      text: lines.length === 2 ? emptyMessage(list) : '',
      style: 'muted',
    })
  const keys: Action[] = list.editing
    ? ['clear', 'cancel', 'enter', 'view']
    : ['search', 'view', 'agents', 'enter', 'reload', 'theme', 'quit']
  lines.push(
    { text: details(list.row), style: 'muted' },
    { text: hints(width, keys, mode), style: 'bar' },
  )

  function hit(col: number, row: number): Target | undefined {
    if (row === 1) {
      if (col >= 2 && col <= view.length + 1)
        return { label: hints(width, ['view']), command: 'view' }
      if (col >= view.length + 4 && col <= header.length + 1)
        return { label: hints(width, ['agents']), command: 'agents' }
    }
    if (row === 2) return { label: hints(width, ['search']), command: 'search' }
    const item = entries[row - 3]
    if (!item) return
    const label = item.group
      ? (item.closed ? 'Expand  ' : 'Collapse  ') + item.folder
      : 'Open  ' + item.title
    return { label, command: 'activate', index: start + row - 3 }
  }
  return { lines, hit }
}
