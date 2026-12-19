import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import dotenv from 'dotenv'
import { geminiConfig, transcribe } from '../src/services/gemini.service.js'

const server = resolve(import.meta.dirname, '..')

async function main() {
  dotenv.config({ path: join(server, '.env'), quiet: true })
  if (process.argv.length !== 3) throw new Error('Usage: npm run smoke:gemini -- "video.mp4"')
  const { client, model } = geminiConfig()
  const result = await transcribe(client, model, resolve(process.argv[2]), join(server, 'tmp', 'gemini'))
  console.log(JSON.stringify(result, null, 2))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const start = performance.now()
  main().catch(error => {
    console.error(error.message)
    process.exitCode = 1
  }).finally(() => console.error(`Elapsed ${((performance.now() - start) / 1000).toFixed(2)} s`))
}
