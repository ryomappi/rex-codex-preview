export type Turn = Readonly<{
  question: string
  answer: string
  base: string
  pending?: boolean
}>

type Position = { id: number; top: number }
const batch = 12

export class HistoryView {
  start = 0
  selected = 0
  live = true
  jump: 'turn' | 'bottom' | null = 'turn'
  private latest?: Turn

  go(id: number, count: number, live = false, bottom = false) {
    this.live = live
    this.selected = Math.max(0, Math.min(id, count - 1))
    this.start = Math.max(0, Math.min(this.selected - batch / 2, count - batch))
    this.jump = bottom ? 'bottom' : 'turn'
  }

  window(turns: Turn[]) {
    const latest = turns.at(-1)
    if ((this.live && this.latest !== latest) || this.selected >= turns.length)
      this.go(turns.length - 1, turns.length, true)
    this.latest = latest
    return turns.slice(this.start, this.start + batch)
  }

  position(positions: Position[], y: number, height: number, viewport: number) {
    if (!this.jump) return y
    const top = positions.find((p) => p.id === this.selected)?.top ?? 0
    const next = this.jump === 'bottom' ? height - viewport : top
    this.jump = null
    return Math.max(0, next)
  }

  scroll(
    positions: Position[],
    y: number,
    height: number,
    viewport: number,
    count: number,
    dy: number,
  ) {
    if (this.jump || !positions.length) return
    const bottom = y + viewport >= height
    const current = positions.findLast((p) => p.top <= y + 12) ?? positions[0]
    this.selected = bottom ? positions[positions.length - 1].id : current.id
    if (this.start !== positions[0].id) return
    if (dy < 0 && y < viewport && this.start > 0)
      this.start = Math.max(0, this.start - batch / 2)
    else if (dy > 0 && y + viewport * 2 >= height && this.start + batch < count)
      this.start = Math.min(count - batch, this.start + batch / 2)
  }
}
