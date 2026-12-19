import dotenv from 'dotenv'
import { transcribeWhisper } from '../src/services/whisper.service.js'

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true })

async function main() {
  const usePrompt = process.argv[3] === '--hindi-prompt'
  if (process.argv.length !== (usePrompt ? 4 : 3)) {
    throw new Error('Usage: npm run smoke:transcribe -- "video.mp4" [--hindi-prompt]')
  }
  return transcribeWhisper(process.argv[2], usePrompt)
}

main().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
