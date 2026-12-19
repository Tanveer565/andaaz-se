import { enqueueJob, findJob } from '../jobs/jobStore.js'
import { processJob } from '../services/pipeline.service.js'

export async function createJob(req, res) {
  const job = enqueueJob(req.jobInput)
  const { jobId, status } = job
  res.status(202).json({ jobId, status })
  await processJob(job, req.file.path, req.uploadDirectory, req.app.locals.transcription)
}

export function getJob(req, res) {
  const job = findJob(req.params.id)
  if (!job) return res.status(404).json({ error: 'Job not found' })
  const { jobId, status, stage, error } = job
  res.json({ jobId, status, stage, error })
}
