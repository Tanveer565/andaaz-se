import dotenv from 'dotenv'
import { resolve } from 'node:path'
import { inspectVideo } from '../src/services/frames.service.js'
import { transcribeVideo } from '../src/services/transcribe.service.js'

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true })

async function main() {
  if (process.argv.length !== 3) throw new Error('Usage: npm run smoke:transcribe -- "video.mp4"')
  const input = resolve(process.argv[2])
  return transcribeVideo(input, await inspectVideo(input))
}

main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
