// Fills in what the test browser (jsdom) lacks: pictures, canvas and dialogs.
import 'fake-indexeddb/auto'
import { createCanvas, loadImage, type Canvas } from '@napi-rs/canvas'

import { Blob as NodeBlob, File as NodeFile } from 'node:buffer'

// One kind of Blob everywhere, as in a real browser, so the test database can copy it.
Object.assign(globalThis, { Blob: NodeBlob, File: NodeFile, __APP_VERSION__: 'test' })

type AnyCanvas = Canvas & { toBlob?: unknown }
const real = document.createElement.bind(document)
document.createElement = ((tag: string, opts?: ElementCreationOptions) => {
  if (tag !== 'canvas') return real(tag, opts)
  const c = createCanvas(1, 1) as AnyCanvas
  c.toBlob = (done: (b: Blob) => void, type = 'image/png', q = 0.9) => {
    const bytes = type === 'image/jpeg' ? c.toBuffer('image/jpeg', Math.round(q * 100)) : c.toBuffer('image/png')
    done(new Blob([new Uint8Array(bytes)], { type }))
  }
  return c
}) as typeof document.createElement

Object.assign(globalThis, {
  createImageBitmap: async (blob: Blob) => {
    const img = await loadImage(Buffer.from(await blob.arrayBuffer()))
    return Object.assign(img, { close() {} })
  },
  scrollTo: () => {},
})
URL.createObjectURL = () => 'blob:test'
URL.revokeObjectURL = () => {}
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false
}
