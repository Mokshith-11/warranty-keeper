// Reads one picture with the app's own engine and data, outside the test browser.
import { resolve } from 'node:path'
import t from 'tesseract.js'
const w = await t.createWorker('eng', t.OEM.LSTM_ONLY, { langPath: resolve('public/ocr'), gzip: false, cacheMethod: 'none' })
await w.setParameters(JSON.parse(process.argv[3]))
process.stdout.write((await w.recognize(process.argv[2])).data.text)
await w.terminate()
