// Keep action names and key notation identical in the footer and CLI help.
const actions = {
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
    ['click', 'enter', 'sessions', 'reload', 'quit'],
    ['scroll', 'zoom', 'reset', 'theme'],
    ['answers', 'live', 'progress'],
    ['tabs', 'close', 'pages'],
  ].map((group) => hints(Infinity, group)),
].join('\n')
