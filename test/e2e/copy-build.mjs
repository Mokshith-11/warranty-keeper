import { cpSync } from 'node:fs'
cpSync('dist', 'dist-next', { recursive: true, force: true })
