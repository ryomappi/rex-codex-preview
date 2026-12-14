import { StringDecoder } from 'node:string_decoder'
export const enable = '\x1b[?1003h\x1b[?1006h\x1b[?2031h'
export const disable = '\x1b]22;\x1b\\\x1b[?2031l\x1b[?1006l\x1b[?1003l'
export const query = '\x1b]11;?\x07'
export function inputParser(
  keys: (text: string) => void,
  mouse: (button: number, col: number, row: number) => void,
  theme: (color: 'light' | 'dark' | null) => void,
) {
  const decoder = new StringDecoder()
  let pending = ''
  return (chunk: string | Buffer) => {
    pending += typeof chunk === 'string' ? chunk : decoder.write(chunk)
    while (pending) {
      const match = pending.match(/^\x1b\[<(\d+);(\d+);(\d+)([Mm])/)
      if (match) {
        pending = pending.slice(match[0].length)
        if (match[4] === 'M') mouse(+match[1], +match[2], +match[3])
        continue
      }
      const color = pending.match(/^\x1b\]11;([^\x07\x1b]*)(?:\x07|\x1b\\)/)
      if (color) {
        const rgb = color[1].match(/^rgb:([\da-f]+)\/([\da-f]+)\/([\da-f]+)$/i)
        if (rgb) {
          const [r, g, b] = rgb
            .slice(1)
            .map((c) => parseInt(c, 16) / (16 ** c.length - 1))
          theme(0.213 * r + 0.715 * g + 0.072 * b > 0.5 ? 'light' : 'dark')
        }
        pending = pending.slice(color[0].length)
        continue
      }
      const change = pending.match(/^\x1b\[\?997;[12]n/)
      if (change) {
        pending = pending.slice(change[0].length)
        theme(null)
        continue
      }
      if (/^\x1b(?:\[<[\d;]*|\]11;[^\x07]{0,80}|\[\?997;?)$/.test(pending))
        break
      const next = pending.indexOf('\x1b', 1)
      keys(next < 0 ? pending : pending.slice(0, next))
      pending = next < 0 ? '' : pending.slice(next)
    }
  }
}
export function upload(png: Buffer, id: number) {
  const b64 = png.toString('base64')
  let cmd = ''
  for (let i = 0; i < b64.length; i += 4096) {
    const options = i ? '' : 'a=t,f=100,t=d,q=2,i=' + id + ','
    cmd +=
      '\x1b_G' +
      options +
      'm=' +
      (i + 4096 < b64.length ? 1 : 0) +
      ';' +
      b64.slice(i, i + 4096) +
      '\x1b\\'
  }
  return cmd
}
export function place(
  id: number,
  top: number,
  width: number,
  height: number,
  cols: number,
  rows: number,
  first = 2,
) {
  return (
    '\x1b[' +
    first +
    ';1H\x1b_Ga=p,q=2,C=1,i=' +
    id +
    ',p=1,x=0,y=' +
    top +
    ',w=' +
    width +
    ',h=' +
    height +
    ',c=' +
    cols +
    ',r=' +
    rows +
    ';\x1b\\'
  )
}
export function remove(id: number) {
  return '\x1b_Ga=d,d=I,i=' + id + ',q=2;\x1b\\'
}

// OSC 22 changes the mouse pointer independently of the terminal text cursor.
export function pointerTracker<T>(
  write: (text: string) => void,
  actionAt: (col: number, row: number) => T | undefined,
) {
  let col: number | undefined,
    row: number | undefined,
    pointing = false
  return function update(c = col, r = row) {
    col = c
    row = r
    if (col === undefined || row === undefined) return
    const action = actionAt(col, row)
    if (Boolean(action) !== pointing) {
      pointing = Boolean(action)
      write(pointing ? '\x1b]22;pointer\x1b\\' : '\x1b]22;default\x1b\\')
    }
    return action
  }
}
