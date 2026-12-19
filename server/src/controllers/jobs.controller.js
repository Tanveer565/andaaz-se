import { enqueueJob, findJob } from '../jobs/jobStore.js'
import { processJob } from '../services/pipeline.service.js'

export async function createJob(req, res) {
  const job = enqueueJob(req.jobInput)
  const { jobId, status } = job
  res.status(202).json({ jobId, status })
  const { transcription, recipe, videoStorage } = req.app.locals
  await processJob(job, req.file.path, req.uploadDirectory, { ...transcription, recipe, storage: videoStorage })
}

export function getRecipe(req, res) {
  const job = findJob(req.params.id)
  if (!job) return res.status(404).json({ error: 'Job not found' })
  if (job.status !== 'completed') return res.status(409).json({ error: 'Recipe unavailable' })
  res.set('Cache-Control', 'no-store').json(job.recipe)
}

export function getJob(req, res) {
  const job = findJob(req.params.id)
  if (!job) return res.status(404).json({ error: 'Job not found' })
  const { jobId, status, stage, error } = job
  res.json({ jobId, status, stage, error })
}
