// Copies the text-reading engine into public/ocr so the app never calls a CDN.
// Runs before dev and build. The files come from npm packages, so they stay out of git.
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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

// The licences of everything that ships inside the app, for the About section.
const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const shipped = Object.entries(packages).filter(([path, p]) => path && !p.dev && !p.optional && !p.devOptional).map(([path]) => path)
const texts = [...shipped, 'node_modules/@tesseract.js-data/eng'].sort().map((path) => {
  const { name, version, license } = JSON.parse(readFileSync(`${path}/package.json`, 'utf8'))
  const files = readdirSync(path).filter((f) => /^(licen[cs]e|notice|copying)/i.test(f))
  const words = files.map((f) => readFileSync(`${path}/${f}`, 'utf8').trim()).join('\n\n')
  return `${name} ${version} (${license})\n\n${words || 'The full text of this licence is at https://spdx.org/licenses/'}`
})
writeFileSync('public/licenses.txt', texts.join(`\n\n${'='.repeat(72)}\n\n`))
console.log('Text-reading files, icons and licences ready in public')
