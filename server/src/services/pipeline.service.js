import { rm } from 'node:fs/promises'
import { updateJob } from '../jobs/jobStore.js'
import { geminiConfig, transcribe, validateTranscript } from './gemini.service.js'
import { transcribeWhisper } from './whisper.service.js'
import { analyzeVisuals } from './visual.service.js'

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
  let visualEvidence
  let reason = videoMetadata.hasAudio ? 'transcription' : 'no_audio'
  try {
    try {
      updateJob(jobId, { status: 'processing', stage: 'transcribing' })
      if (!videoMetadata.hasAudio) throw new Error('Missing audio')
      const transcript = await transcribeVideo(path, videoMetadata, options)
      updateJob(jobId, { status: 'processing', stage: 'analyzing_visuals', transcript })
      reason = 'visuals'
      const visuals = await analyzeVisuals(path, options?.gemini ?? geminiConfig(), {
        metadata: videoMetadata, tempRoot: directory, interval: options?.visualInterval,
      })
      visualEvidence = visuals.evidence
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  } catch {
    return updateJob(jobId, { status: 'failed', reason })
  }
  return updateJob(jobId, { status: 'completed', visualEvidence })
}
