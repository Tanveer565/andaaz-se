import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import dotenv from 'dotenv'
import { geminiConfig } from '../src/services/gemini.service.js'
import { analyzeVisuals } from '../src/services/visual.service.js'

const server = resolve(import.meta.dirname, '..')

async function main() {
  dotenv.config({ path: join(server, '.env'), quiet: true })
  const [input, flag, seconds] = process.argv.slice(2)
  if (!input || !(process.argv.length === 3 || (process.argv.length === 5 && flag === '--interval'))) {
    throw new Error('Usage: npm run smoke:visual -- "video.mp4" [--interval seconds]')
  }
  const result = await analyzeVisuals(resolve(input), geminiConfig(), {
    outputRoot: join(server, 'tmp', 'visual'),
    interval: seconds === undefined ? undefined : Number(seconds),
  })
  console.log(JSON.stringify(result, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const start = performance.now()
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  }).finally(() => console.error(`Elapsed ${((performance.now() - start) / 1000).toFixed(2)} s`))
}
