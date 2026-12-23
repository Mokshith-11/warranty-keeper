import { isTrialCopy } from './saveFile'
import type { BillFile } from './types'
import { newId } from './store'

/** Long side of the stored picture. Small print stays readable and a bill takes well under 1 MB. */
const MAX_SIDE = 2200
const MAX_FILE_MB = 25

export interface Opened {
  bill: BillFile
  /** Text already inside a PDF. Empty for photos and scanned PDFs. */
  text: string
}

export async function openBillFile(file: File): Promise<Opened> {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`That file is over ${MAX_FILE_MB} MB. Choose a smaller one.`)
  const head = new Uint8Array(await file.slice(0, 5).arrayBuffer())
  if (String.fromCharCode(...head) === '%PDF-') return openPdf(file)
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('This file can’t be opened as a picture. Use a JPG, PNG or PDF.')
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return { bill: { id: newId(), name: file.name || 'bill.jpg', image: await toJpeg(canvas) }, text: '' }
}

const toJpeg = (canvas: HTMLCanvasElement) =>
  new Promise<Blob>((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(new Error('The picture couldn’t be saved.'))), 'image/jpeg', 0.86),
  )

async function openPdf(file: File): Promise<Opened> {
  // Loaded only when someone adds a PDF, so the app itself opens fast.
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).catch(() => {
    throw new Error('The PDF reader isn’t on this phone yet. Go online once and try again, or add a photo instead.')
  })
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(worker.default, document.baseURI).href
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  try {
    const pdf = await task.promise
    const texts: string[] = []
    for (let n = 1; n <= Math.min(pdf.numPages, 4); n++) {
      const content = await (await pdf.getPage(n)).getTextContent()
      texts.push(linesFrom(content.items as PdfText[]))
    }
    const page = await pdf.getPage(1)
    const size = page.getViewport({ scale: 1 })
    const viewport = page.getViewport({ scale: Math.min(4, MAX_SIDE / Math.max(size.width, size.height)) })
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(viewport.width)
    canvas.height = Math.round(viewport.height)
    await page.render({ canvas, viewport }).promise
    return {
      bill: {
        id: newId(),
        name: file.name || 'bill.pdf',
        image: await toJpeg(canvas),
        original: new Blob([file], { type: 'application/pdf' }),
      },
      text: texts.join('\n').trim(),
    }
  } catch (e) {
    if ((e as Error)?.name === 'PasswordException') throw new Error('This PDF has a password. Save a copy without one, then add that.')
    throw new Error('This PDF can’t be opened. Take a screenshot of it and add that instead.')
  } finally {
    void task.destroy()
  }
}

interface PdfText { str?: string; transform?: number[]; width?: number; height?: number }

/** A PDF stores scattered words. This puts words at the same height back on one line. */
export function linesFrom(items: PdfText[]): string {
  const words = items
    .filter((i): i is Required<PdfText> => !!i.str?.trim() && !!i.transform)
    .map((i) => ({ text: i.str, x: i.transform[4]!, y: i.transform[5]!, end: i.transform[4]! + i.width, size: i.height || 10 }))
    .sort((a, b) => b.y - a.y || a.x - b.x)
  const rows: (typeof words)[] = []
  for (const word of words) {
    const row = rows.at(-1)
    if (row && Math.abs(row[0]!.y - word.y) < Math.max(2, word.size * 0.4)) row.push(word)
    else rows.push([word])
  }
  return rows
    .map((row) => {
      row.sort((a, b) => a.x - b.x)
      return row.reduce((line, w, i) => {
        const gap = i ? w.x - row[i - 1]!.end : 0
        // Three spaces mark a new column, as the photo reader does.
        return line + (gap > w.size * 2 ? '   ' : gap > w.size * 0.12 ? ' ' : '') + w.text
      }, '')
    })
    .join('\n')
}

/**
 * Reads a photo on the device. The engine and its English data are part of the app,
 * so the picture is never uploaded anywhere.
 */
export async function readPhoto(image: Blob, onProgress: (share: number) => void): Promise<string> {
  const at = (path: string) => new URL(`ocr/${path}`, document.baseURI).href
  const { createWorker, OEM, PSM } = await import('tesseract.js')
  onProgress(0.05)
  let fail: (e: Error) => void = () => {}
  const failed = new Promise<never>((_, reject) => (fail = reject))
  const starting = createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: at('worker.min.js'),
    corePath: at('core-simd-lstm.wasm.js'),
    langPath: at('').replace(/\/$/, ''),
    gzip: false,
    workerBlobURL: isTrialCopy, // the hosted app's rules allow workers only from its own files
    cacheMethod: 'none', // the service worker already keeps these files
    logger: (m) => {
      if (m.status === 'recognizing text') onProgress(0.2 + m.progress * 0.8)
    },
    errorHandler: (e) => fail(new Error(String(e))),
  })
  // The engine stays silent if its worker is blocked, so give up instead of waiting forever.
  const timer = setTimeout(() => fail(new Error('Reading took too long.')), 90_000)
  try {
    const worker = await Promise.race([starting, failed])
    await worker.setParameters({ tessedit_pageseg_mode: PSM.AUTO, preserve_interword_spaces: '1' })
    const { data: result } = await Promise.race([worker.recognize(await forReading(image)), failed])
    return result.text
  } finally {
    clearTimeout(timer)
    void starting.then((w) => w.terminate()).catch(() => {})
  }
}

/** Grey with the shadows evened out: each pixel is compared with the paper around it. */
async function forReading(image: Blob): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(image)
  // Small print needs about 30 pixels of height, so small pictures are enlarged first.
  const scale = Math.min(2.5, Math.max(1, 1600 / Math.min(bitmap.width, bitmap.height)))
  const w = Math.round(bitmap.width * scale)
  const h = Math.round(bitmap.height * scale)
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()

  const px = ctx.getImageData(0, 0, w, h)
  const p = px.data
  const grey = new Uint8ClampedArray(w * h)
  for (let i = 0, j = 0; j < grey.length; i += 4, j++) grey[j] = p[i]! * 0.299 + p[i + 1]! * 0.587 + p[i + 2]! * 0.114

  // The lighting: the average of each 48 pixel tile, where the print has vanished. Worked out here
  // and not by the canvas, because every browser shrinks a picture its own way.
  const across = Math.max(2, Math.round(w / 48))
  const down = Math.max(2, Math.round(h / 48))
  const sum = new Float64Array(across * down)
  const n = new Float64Array(across * down)
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y * down) / h) * across
    for (let x = 0; x < w; x++) {
      const tile = row + Math.floor((x * across) / w)
      sum[tile]! += grey[y * w + x]!
      n[tile]! += 1
    }
  }
  const light = sum.map((v, i) => v / n[i]!)
  /** Where a pixel falls between the middles of two tiles: the first tile, and the share of the second. */
  const between = (at: number, size: number, tiles: number): [number, number] => {
    const t = Math.min(tiles - 1, Math.max(0, ((at + 0.5) * tiles) / size - 0.5))
    const first = Math.min(tiles - 2, Math.floor(t))
    return [first, t - first]
  }
  const columns = Array.from({ length: w }, (_, x) => between(x, w, across))
  for (let y = 0; y < h; y++) {
    const [ty, fy] = between(y, h, down)
    const top = ty * across
    for (let x = 0; x < w; x++) {
      const [tx, fx] = columns[x]!
      const a = light[top + tx]! * (1 - fx) + light[top + tx + 1]! * fx
      const b = light[top + across + tx]! * (1 - fx) + light[top + across + tx + 1]! * fx
      const at = y * w + x
      const out = (grey[at]! / Math.max(a * (1 - fy) + b * fy, 24)) * 235
      p[at * 4] = p[at * 4 + 1] = p[at * 4 + 2] = out // the array itself keeps it within 0 to 255
    }
  }
  ctx.putImageData(px, 0, 0)
  return canvas
}
