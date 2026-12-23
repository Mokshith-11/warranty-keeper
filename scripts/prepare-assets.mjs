// Copies the text-reading engine into public/ocr so the app never calls a CDN.
// Runs before dev and build. The files come from npm packages, so they stay out of git.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { createCanvas, loadImage } from '@napi-rs/canvas'

mkdirSync('public/ocr', { recursive: true })
copyFileSync('node_modules/tesseract.js/dist/worker.min.js', 'public/ocr/worker.min.js')
copyFileSync(
  'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
  'public/ocr/core-simd-lstm.wasm.js',
)
const packed = readFileSync('node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz')
writeFileSync('public/ocr/eng.traineddata', gunzipSync(packed))

// The home screen icons, drawn from icon.svg.
const mark = await loadImage('public/icon.svg')
for (const side of [192, 512]) {
  const canvas = createCanvas(side, side)
  canvas.getContext('2d').drawImage(mark, 0, 0, side, side)
  writeFileSync(`public/icon-${side}.png`, canvas.toBuffer('image/png'))
}
console.log('Text-reading files and icons ready in public')
