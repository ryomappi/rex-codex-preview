// Keep action names and key notation identical in the footer and CLI help.
const actions = {
  search: '/ Search',
  view: 'Tab View',
  agents: 'a Agents',
  clear: 'Ctrl+U Clear',
  cancel: 'Esc Cancel',
  click: 'Click Open',
  enter: 'Enter Open',
  sessions: 's Sessions',
  scroll: 'Wheel Scroll',
  zoom: 'Cmd+/- Zoom',
  reset: 'Cmd+0 Reset zoom',
  theme: 't Theme',
  answers: '[ / ] Answers',
  pages: '[ / ] Pages',
  live: 'f Go live',
  progress: 'c Progress',
  tabs: 'Tab Switch tab',
  editor: 'n Neovim',
  close: 'w Close tab',
  reload: 'r Reload',
  quit: 'q Quit',
}

export function hints(width, names, mode) {
  const parts = []
  for (const name of names) {
    const label =
      actions[name] +
      (name === 'theme' && mode
        ? ' (' + mode[0].toUpperCase() + mode.slice(1) + ')'
        : '')
    if ([...parts, label].join('  ').length <= width) parts.push(label)
  }
  return parts.join('  ')
}

export const help = [
  'rex-preview [--pick | THREAD_ID]',
  ...[
    ['search', 'view', 'agents', 'clear', 'cancel'],
    ['click', 'enter', 'sessions', 'reload', 'quit'],
    ['scroll', 'zoom', 'reset', 'theme'],
    ['answers', 'live', 'progress'],
    ['tabs', 'close', 'pages', 'editor'],
  ].map((group) => hints(Infinity, group)),
].join('\n')

export function fit(text, limit, pad = 0) {
  let result = '',
    used = 0
  for (const c of text.replace(/[\p{Cc}\p{Cf}]/gu, ' ')) {
    const cells = c.codePointAt(0) > 127 ? 2 : 1
    if (used + cells > limit) break
    used += cells
    result += c
  }
  return result + ' '.repeat(Math.max(0, pad - used))
}
