// Copies of the build that tests may change while the app is open.
import { cpSync, existsSync } from 'node:fs'
const copy = (from, to) => cpSync(from, to, { recursive: true, force: true })
copy('dist', 'dist-next')
// The first public version, when GitHub's check has built it in the folder "old".
copy(existsSync('old/dist') ? 'old/dist' : 'dist', 'dist-upgrade')
