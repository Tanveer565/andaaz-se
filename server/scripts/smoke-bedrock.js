import { execFileSync } from 'node:child_process'
import { BedrockRuntimeClient, ConverseCommand } from '@aws-sdk/client-bedrock-runtime'
import dotenv from 'dotenv'

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true })

function makeJpeg() {
  // Pipe the single frame directly into memory, without writing a file.
  return execFileSync('ffmpeg', [
    '-nostdin', '-loglevel', 'error', '-f', 'lavfi',
    '-i', 'color=blue:s=320x240,drawbox=x=100:y=60:w=120:h=120:color=yellow:t=fill',
    '-frames:v', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', 'pipe:1',
  ])
}

async function smokeBedrock() {
  const { AWS_PROFILE: profile, BEDROCK_REGION: region, BEDROCK_MODEL_ID: modelId } = process.env
  if (profile !== 'andaaz-se' || region !== 'ap-southeast-2' || modelId !== 'amazon.nova-lite-v1:0') {
    throw new Error('Check AWS_PROFILE, BEDROCK_REGION and BEDROCK_MODEL_ID against .env.example')
  }

  const client = new BedrockRuntimeClient({ profile, region, maxAttempts: 1 })

  async function ask(content, maxTokens) {
    const result = await client.send(new ConverseCommand({
      modelId,
      messages: [{ role: 'user', content }],
      inferenceConfig: { maxTokens, temperature: 0 },
    }))
    const reply = result.output?.message?.content?.[0]?.text?.trim()
    console.log('Response:', reply)
    console.log('Tokens:', result.usage?.totalTokens)
    if (!reply) throw new Error('No text returned by Bedrock')
    return reply
  }

  const text = await ask([{ text: 'Reply with only the word OK.' }], 8)
  if (!/^OK[.!]?$/i.test(text)) throw new Error('Unexpected text response')

  const description = await ask([
    { image: { format: 'jpeg', source: { bytes: makeJpeg() } } },
    { text: 'What is visible? Name the shape, its color and the background color in one sentence.' },
  ], 48)
  if (!/yellow square/i.test(description) || !/blue background/i.test(description)) {
    throw new Error('Could not verify the yellow square on a blue background')
  }
  console.log('Bedrock text and image checks passed')
}

smokeBedrock().catch((error) => {
  console.error(error.name, error.message)
  process.exitCode = 1
})
