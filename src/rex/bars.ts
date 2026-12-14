import type { Theme } from '../render/code.ts'
import { bodyFrame, fit } from '../ui.ts'

export type TabButton = { id: number; from: number; to: number }
type Header = {
  columns: number
  rows: number
  theme: Theme
  tabs: readonly { title: string }[]
  active: number
  pct: number
  status: string
  title: string
}

const barColor = (theme: Theme) =>
  theme === 'light'
    ? '\x1b[48;2;225;237;247m\x1b[38;2;12;84;98m'
    : '\x1b[48;2;28;44;60m\x1b[38;2;146;224;219m'

export function barLine(row: number, s: string, columns: number, theme: Theme) {
  return (
    '\x1b[' +
    row +
    ';1H' +
    barColor(theme) +
    '\x1b[K ' +
    fit(s, columns - 2) +
    '\x1b[0m'
  )
}

// Derive click targets and terminal text from the same layout.
export function tabBar({
  columns,
  rows,
  theme,
  tabs,
  active,
  pct,
  status,
  title,
}: Header) {
  const buttons: TabButton[] = []
  let text = ''
  function write(value: string) {
    text += value
  }
  function finish(label: string) {
    return { text: text + barLine(1, label, columns, theme), buttons }
  }
  if (bodyFrame(rows).inset === 2) {
    const surface = theme === 'light' ? '253;253;255' : '16;21;30'
    write(
      '\x1b[48;2;' +
        surface +
        'm\x1b[2;1H\x1b[K\x1b[' +
        (rows - 1) +
        ';1H\x1b[K\x1b[0m',
    )
  }
  if (tabs.length <= 1) {
    const header = columns >= 48 ? 'Codex   |   ' + status : status
    return finish(
      columns > header.length + 12 ? header + '   |   ' + title : header,
    )
  }
  if (columns < 20) return finish(tabs[active].title)
  const slots = Math.max(
    2,
    Math.min(tabs.length, Math.floor((columns - 6) / 17)),
  )
  const width = Math.min(26, Math.floor((columns - 6) / slots))
  const start = Math.max(
    1,
    Math.min(active - (slots > 2 ? 1 : 0), tabs.length - slots + 1),
  )
  const ids = [0, ...Array.from({ length: slots - 1 }, (_, i) => start + i)]
  write(barLine(1, '', columns, theme))
  ids.forEach((id, i) => {
    const from = 2 + i * width
    const suffix = id ? ' x ' : '   '
    const selected =
      theme === 'dark'
        ? '\x1b[48;2;37;112;112m\x1b[97m'
        : '\x1b[48;2;16;94;132m\x1b[97m'
    const normal =
      theme === 'dark'
        ? '\x1b[48;2;28;44;60m\x1b[37m'
        : '\x1b[48;2;225;237;247m\x1b[30m'
    write(
      '\x1b[1;' +
        from +
        'H' +
        (id === active ? selected : normal) +
        ' ' +
        fit(tabs[id].title, width - 6, width - 5) +
        suffix +
        '\x1b[0m',
    )
    buttons.push({ id, from, to: from + width - 2 })
  })
  const progress = (pct + '%').padStart(4)
  write(
    '\x1b[1;' + (columns - 4) + 'H' + barColor(theme) + progress + '\x1b[0m',
  )
  return { text, buttons }
}
