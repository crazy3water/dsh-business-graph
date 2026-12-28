#!/usr/bin/env node
/**
 * Draw the plugin icon.
 *
 * Run with: node scripts/render-icon.mjs [size] [out]
 *
 * The icon is the shape of the plugin: one entry on the left, a chain that
 * branches to the right, and one node that carries a rule.
 *
 * It is drawn here rather than checked in as an opaque binary so that the
 * icon can be changed by editing numbers, and so that the repository carries
 * no image tooling.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync } from 'node:zlib'

const size = Number(process.argv[2] ?? 180)
const out = process.argv[3] ?? join(import.meta.dirname, '..', 'assets', 'icon-180.png')

/** Supersampling factor; the drawing is done at this size and then averaged. */
const SS = 4

const W = size * SS
const H = size * SS

/** The palette, in the colours the harness uses for the shell. */
const BACKGROUND = { r: 16, g: 20, b: 28 }
const EDGE = { r: 96, g: 116, b: 148 }
const SPINE = { r: 122, g: 162, b: 224 }
const NODE = { r: 186, g: 202, b: 226 }
const HIGHLIGHT = { r: 232, g: 176, b: 96 }

/**
 * A pixel buffer with simple shape tests.
 *
 * @param {{r:number,g:number,b:number}} color
 */
function createCanvas(color) {
  const data = Buffer.alloc(W * H * 3)
  for (let i = 0; i < W * H; i++) {
    data[i * 3] = color.r
    data[i * 3 + 1] = color.g
    data[i * 3 + 2] = color.b
  }
  return {
    data,
    /** Blend one pixel. */
    blend(x, y, color, alpha) {
      if (x < 0 || y < 0 || x >= W || y >= H) return
      const i = (y * W + x) * 3
      data[i] = Math.round(data[i] * (1 - alpha) + color.r * alpha)
      data[i + 1] = Math.round(data[i + 1] * (1 - alpha) + color.g * alpha)
      data[i + 2] = Math.round(data[i + 2] * (1 - alpha) + color.b * alpha)
    },
    /** Fill a rounded rectangle. */
    roundedRect(x0, y0, x1, y1, radius, color, alpha = 1) {
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
        for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          const cx = Math.min(Math.max(x, x0 + radius), x1 - radius)
          const cy = Math.min(Math.max(y, y0 + radius), y1 - radius)
          const distance = Math.hypot(x - cx, y - cy)
          if (distance <= radius) this.blend(x, y, color, alpha)
        }
      }
    },
    /** Draw a thick line. */
    line(x0, y0, x1, y1, width, color, alpha = 1) {
      const steps = Math.ceil(Math.hypot(x1 - x0, y1 - y0)) * 2
      for (let i = 0; i <= steps; i++) {
        const t = steps === 0 ? 0 : i / steps
        const x = x0 + (x1 - x0) * t
        const y = y0 + (y1 - y0) * t
        this.roundedRect(x - width / 2, y - width / 2, x + width / 2, y + width / 2, width / 2, color, alpha)
      }
    },
    /** Draw a filled circle. */
    circle(cx, cy, radius, color, alpha = 1) {
      for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
        for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
          const distance = Math.hypot(x - cx, y - cy)
          if (distance <= radius) this.blend(x, y, color, alpha)
        }
      }
    },
  }
}

/** The drawing, at supersampled size. */
function draw() {
  const canvas = createCanvas(BACKGROUND)

  // The plate.
  canvas.roundedRect(0, 0, W, H, W * 0.22, BACKGROUND)

  const pad = W * 0.2
  const spineX = pad + W * 0.06
  const rightX = W - pad - W * 0.02
  const stroke = W * 0.035

  // The entry: one node on the left, the spine running down from it.
  const entryY = H * 0.3
  canvas.circle(spineX, entryY, stroke * 1.5, SPINE)
  canvas.line(spineX, entryY, spineX, H * 0.72, stroke, SPINE)

  // The chain: three branches off the spine.
  const branches = [
    { y: H * 0.44, color: EDGE, node: true },
    { y: H * 0.58, color: EDGE, node: true },
    { y: H * 0.72, color: EDGE, node: true },
  ]
  for (const branch of branches) {
    canvas.line(spineX, branch.y, rightX, branch.y, stroke * 0.8, branch.color)
    canvas.circle(rightX, branch.y, stroke * 1.2, branch.color)
  }

  // The rule: the branch that carries a decision.
  canvas.line(spineX, H * 0.3, rightX, H * 0.3, stroke * 0.8, SPINE)
  canvas.circle(rightX, H * 0.3, stroke * 1.6, HIGHLIGHT)

  return canvas.data
}

/** Average the supersampled pixels down to the final size. */
function downsample(data) {
  const out = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const i = ((y * SS + sy) * W + (x * SS + sx)) * 3
          r += data[i]
          g += data[i + 1]
          b += data[i + 2]
        }
      }
      const count = SS * SS
      const o = (y * size + x) * 4
      out[o] = Math.round(r / count)
      out[o + 1] = Math.round(g / count)
      out[o + 2] = Math.round(b / count)
      out[o + 3] = 255
    }
  }
  return out
}

/** CRC-32, as PNG wants it. */
const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c
  }
  return table
})()

function crc32(buffer) {
  let c = 0xffffffff
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, crc])
}

/** Encode an RGBA buffer as a PNG. */
function encodePng(rgba, width, height) {
  const stride = width * 4
  const raw = Buffer.alloc((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // colour type: RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const png = encodePng(downsample(draw()), size, size)
writeFileSync(out, png)
console.log(`wrote ${out} (${size}x${size}, ${png.length} bytes)`)
