import { rm } from 'node:fs/promises'
import { updateJob } from '../jobs/jobStore.js'
import { geminiConfig, transcribe, validateTranscript } from './gemini.service.js'
import { transcribeWhisper } from './whisper.service.js'

async function transcribeVideo(path, metadata, options = {}) {
  const provider = options.provider ?? process.env.TRANSCRIPTION_PROVIDER?.trim() ?? 'gemini'
  if (provider === 'whisper') {
    const result = await transcribeWhisper(path)
    return validateTranscript(result, Math.round(metadata.duration * 1000), { requireDevanagari: false })
  }
  if (provider !== 'gemini') throw new Error('Unknown transcription provider')
  const { client, model } = options.gemini ?? geminiConfig()
  return transcribe(client, model, path, undefined, metadata)
}

export async function processJob(job, path, directory, options) {
  const { jobId, videoMetadata } = job
  let transcript
  try {
    try {
      updateJob(jobId, { status: 'processing', stage: 'transcribing' })
      if (!videoMetadata.hasAudio) throw new Error('Missing audio')
      transcript = await transcribeVideo(path, videoMetadata, options)
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  } catch {
    return updateJob(jobId, {
      status: 'failed', reason: videoMetadata.hasAudio ? 'transcription' : 'no_audio',
    })
  }
  return updateJob(jobId, { status: 'completed', transcript })
}
