// The pages on the hero's desk, drawn here: none is a real document.

export const PAPER = { width: 512, height: 704 } as const
const { width: W, height: H } = PAPER
const INK = '#1c2430'
const GRAY = '#5b6472'
const BLUE = '#2440c8'

interface Pen {
  context: CanvasRenderingContext2D
  /** A number from 0 to 1, the same ones each time for one page. */
  random: () => number
}
const bar = ({ context }: Pen, x: number, y: number, width: number, height = 7, color = INK) => {
  context.fillStyle = color
  context.fillRect(x, y, width, height)
}
const text = ({ context }: Pen, words: string, x: number, y: number, font: string, color = INK) => {
  context.fillStyle = color
  context.font = `${font} Helvetica, Arial, sans-serif`
  context.fillText(words, x, y)
}
const box = ({ context }: Pen, x: number, y: number, width: number, height: number, line = 3) => {
  context.strokeStyle = INK
  context.lineWidth = line
  context.strokeRect(x, y, width, height)
}
const stroke = ({ context }: Pen, color: string, width: number, draw: () => void) => {
  context.strokeStyle = color
  context.lineWidth = width
  context.lineCap = 'round'
  context.beginPath()
  draw()
  context.stroke()
}

function letter(pen: Pen) {
  const { context, random } = pen
  text(pen, 'Dear reader,', 52, 104, '600 34px')
  let y = 150
  for (let paragraph = 0; paragraph < 4; paragraph++) {
    for (let line = 0; line < 5; line++, y += 22) {
      bar(pen, 52, y, line === 4 ? 180 + random() * 120 : 380 + random() * 28, 6, GRAY)
    }
    y += 22
  }
  stroke(pen, BLUE, 5, () => {
    context.moveTo(60, 650)
    context.bezierCurveTo(90, 580, 120, 690, 150, 630)
    context.bezierCurveTo(170, 590, 180, 670, 230, 625)
  })
}
function receipt(pen: Pen) {
  const { context, random } = pen
  text(pen, 'RECEIPT', 164, 96, '800 42px')
  const items = { Coffee: '2.50', Toast: '3.00', Juice: '2.75', Soup: '5.50', Water: '1.00' }
  for (const [i, [name, price]] of Object.entries(items).entries()) {
    text(pen, name, 52, 200 + i * 44, '500 27px')
    text(pen, price, 400, 200 + i * 44, '500 27px')
  }
  context.setLineDash([10, 8])
  stroke(pen, INK, 3, () => {
    context.moveTo(52, 420)
    context.lineTo(460, 420)
  })
  context.setLineDash([])
  text(pen, 'TOTAL', 52, 480, '800 44px')
  text(pen, '14.75', 342, 480, '800 44px')
  // Something like a bar code.
  for (let x = 70; x < 440;) {
    const width = 3 + random() * 9
    bar(pen, x, 540, width, 100)
    x += width + 3 + random() * 8
  }
}
function form(pen: Pen) {
  const { context, random } = pen
  bar(pen, 0, 0, W, 92, '#e2462f')
  text(pen, 'FORM 12-B', 52, 62, '800 42px', '#fff')
  for (let i = 0; i < 4; i++) {
    const y = 136 + i * 92
    bar(pen, 52, y, 90 + random() * 60, 7, GRAY)
    box(pen, 52, y + 20, i % 2 ? 190 : 408, 44)
    if (i % 2) box(pen, 270, y + 20, 190, 44)
  }
  for (let i = 0; i < 3; i++) {
    const y = 520 + i * 50
    box(pen, 54, y, 28, 28, 4)
    bar(pen, 104, y + 11, 200 + random() * 130, 7, GRAY)
    if (i === 2) break
    stroke(pen, BLUE, 6, () => {
      context.moveTo(58, y + 14)
      context.lineTo(68, y + 24)
      context.lineTo(90, y - 6)
    })
  }
}
function notes(pen: Pen) {
  const { context, random } = pen
  bar(pen, 0, 0, W, H, '#ffe98a')
  for (let y = 110; y < H; y += 42) bar(pen, 0, y, W, 2, '#8fb7d8')
  bar(pen, 84, 0, 3, H, '#e58a7c')
  for (let row = 0; row < 12; row++) {
    const y = 102 + row * 42
    const end = 220 + random() * 240
    stroke(pen, '#1f2f9c', 5, () => {
      let x = 108
      context.moveTo(x, y)
      while (x < end) {
        const step = 12 + random() * 12
        context.quadraticCurveTo(x + step / 2, y - 14 - random() * 16, x + step, y - random() * 4)
        x += step
        if (random() < 0.18) context.moveTo((x += 14), y)
      }
    })
  }
}
function invoice(pen: Pen) {
  const { random } = pen
  text(pen, 'Invoice', 52, 102, '800 54px')
  text(pen, 'no. 0042', 350, 96, '500 24px', GRAY)
  bar(pen, 52, 136, 408, 5)
  for (let i = 0; i < 7; i++) {
    const y = 172 + i * 46
    bar(pen, 52, y, 130 + random() * 100, 8, GRAY)
    bar(pen, 330, y, 40, 8, GRAY)
    bar(pen, 410, y, 50, 8, GRAY)
    bar(pen, 52, y + 24, 408, 1.5, '#c8ccd2')
  }
  bar(pen, 270, 520, 190, 66)
  text(pen, '310.00', 300, 566, '800 40px', '#fff')
  bar(pen, 52, 630, 300, 6, GRAY)
  bar(pen, 52, 652, 220, 6, GRAY)
}
function plan(pen: Pen) {
  const { context } = pen
  const color = '#1b3fae'
  bar(pen, 0, 0, W, H, '#eef4ff')
  for (let x = 0; x < W; x += 24) bar(pen, x, 0, 1, H, '#b9cdf0')
  for (let y = 0; y < H; y += 32) bar(pen, 0, y, W, 1, '#b9cdf0')
  stroke(pen, color, 9, () => {
    context.rect(72, 110, 368, 420)
    context.moveTo(72, 320)
    context.lineTo(250, 320)
    context.moveTo(300, 320)
    context.lineTo(440, 320)
    context.moveTo(250, 320)
    context.lineTo(250, 110)
  })
  stroke(pen, color, 3, () => context.arc(250, 320, 62, -Math.PI / 2, 0))
  text(pen, 'plan, 1:50', 72, 600, '500 30px', color)
  text(pen, 'room 3', 300, 440, '500 24px', color)
}

/** The six pages, each in a canvas of `PAPER` pixels. */
export const drawPapers = () =>
  [letter, receipt, form, notes, invoice, plan].map((draw, i) => {
    const canvas = document.createElement('canvas')
    Object.assign(canvas, PAPER)
    const context = canvas.getContext('2d')!
    context.fillStyle = '#fbfaf6'
    context.fillRect(0, 0, W, H)
    // Park and Miller's generator.
    let seed = i * 77 + 5
    const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    draw({ context, random })
    return canvas
  })
