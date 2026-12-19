import { rm } from 'node:fs/promises'
import { updateJob } from '../jobs/jobStore.js'
import { geminiConfig } from './gemini.service.js'
import { transcribeVideo } from './transcribe.service.js'
import { analyzeVisuals } from './visual.service.js'
import { generateJobRecipe } from './recipe.service.js'
import { saveRecipe } from './s3.service.js'

export async function processJob(job, path, directory, options = {}) {
  const { jobId, videoMetadata } = job
  let visualEvidence
  let reason = videoMetadata.hasAudio ? 'transcription' : 'no_audio'
  try {
    try {
      updateJob(jobId, { status: 'processing', stage: 'transcribing' })
      const transcript = await transcribeVideo(path, videoMetadata, options)
      updateJob(jobId, { status: 'processing', stage: 'analyzing_visuals', transcript })
      reason = 'visuals'
      const visuals = await analyzeVisuals(path, options?.gemini ?? geminiConfig(), {
        metadata: videoMetadata, tempRoot: directory, interval: options?.visualInterval,
      })
      visualEvidence = visuals.evidence
      reason = 'cleanup'
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 3 })
    }
    reason = 'recipe'
    const prepared = updateJob(jobId, { status: 'processing', stage: 'generating_recipe', visualEvidence })
    const recipe = await generateJobRecipe(prepared, options.recipe)
    reason = 'storage'
    updateJob(jobId, { status: 'processing', stage: 'saving_recipe' })
    await saveRecipe(jobId, recipe, options.storage)
    return updateJob(jobId, { status: 'completed', recipe })
  } catch {
    return updateJob(jobId, { status: 'failed', reason })
  }
}
