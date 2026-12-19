import { readFile } from 'node:fs/promises'
import dotenv from 'dotenv'
import { alignEvidence } from './evidence.js'
import { createAgent, generateRecipe } from './agent.js'

dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true })

async function main() {
  const [speech, visuals, duration] = process.argv.slice(2)
  if (process.argv.length !== 5) {
    throw new Error('Usage: npm run smoke:recipe -- transcript.json visual.json durationMs')
  }
  let input
  try {
    const files = await Promise.all([speech, visuals].map(path => readFile(path, 'utf8')))
    const [transcript, observations] = files.map(data => JSON.parse(data.replace(/^\uFEFF/, '')))
    input = alignEvidence(transcript, observations, Number(duration))
  } catch {
    throw new Error('Check the two UTF-8 evidence files and video duration in milliseconds')
  }
  const agent = createAgent({
    apiKey: process.env.GEMINI_API_KEY?.trim(), modelId: process.env.GEMINI_MODEL?.trim(),
  })
  console.log(JSON.stringify(await generateRecipe(agent, input), null, 2))
}

const start = performance.now()
main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
}).finally(() => console.error(`Elapsed ${((performance.now() - start) / 1000).toFixed(2)} s`))
