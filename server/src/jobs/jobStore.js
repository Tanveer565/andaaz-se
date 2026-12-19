import { randomUUID } from 'node:crypto'

const jobs = new Map()
let activeId = null

const nextStage = {
  awaiting_transcription: 'transcribing',
  transcribing: 'analyzing_visuals',
  analyzing_visuals: 'generating_recipe',
  generating_recipe: 'saving_recipe',
}

// Reserve before the first await. Uploads aren't visible as jobs until S3 succeeds.
export function reserveUpload() {
  if (activeId !== null) return null
  activeId = randomUUID()
  return activeId
}

export function releaseUpload(id) {
  if (activeId === id && !jobs.has(id)) activeId = null
}

export function enqueueJob({ jobId, s3Key, videoMetadata }) {
  if (!jobId || jobId !== activeId || jobs.has(jobId)) throw new Error('Invalid upload reservation')
  const now = new Date().toISOString()
  const job = Object.freeze({
    jobId, s3Key, videoMetadata: Object.freeze({ ...videoMetadata }),
    status: 'queued', stage: 'awaiting_transcription', error: null,
    createdAt: now, updatedAt: now,
  })
  jobs.set(job.jobId, job)
  return job
}

export function findJob(id) {
  return jobs.get(id)
}

export function updateJob(id, { status, stage, reason, transcript, visualEvidence, recipe }) {
  const job = findJob(id)
  if (!job) throw new Error('Job not found')
  if (id !== activeId) throw new Error('Job is already finished')

  let error = null
  if (status === 'processing') {
    if (!stage || nextStage[job.stage] !== stage) throw new Error('Invalid processing stage')
    if (stage === 'analyzing_visuals' && (job.stage !== 'transcribing' || !transcript)) {
      throw new Error('Visual analysis requires a transcript')
    }
    if (stage === 'generating_recipe' && !Array.isArray(visualEvidence)) {
      throw new Error('Recipe generation requires visual analysis')
    }
  } else if (status === 'completed' && job.status === 'processing') {
    if (job.stage !== 'saving_recipe' || !recipe?.steps?.length || !recipe?.ingredients?.length) {
      throw new Error('A saved recipe is required')
    }
    stage = 'done'
  } else if (status === 'failed') {
    stage = job.stage
    error = reason === 'cancelled' ? 'Job cancelled' : 'Job failed'
    if (reason === 'transcription') error = 'Transcription failed'
    if (reason === 'visuals') error = 'Visual analysis failed'
    if (reason === 'recipe') error = 'Recipe generation failed'
    if (reason === 'storage') error = 'Recipe storage failed'
    if (reason === 'cleanup') error = 'Upload cleanup failed'
    if (reason === 'no_audio') error = 'Video has no audio stream'
  } else {
    throw new Error('Invalid job transition')
  }

  const updated = Object.freeze({
    ...job, status, stage, error, updatedAt: new Date().toISOString(),
    ...(status === 'processing' && stage === 'analyzing_visuals' ? { transcript } : {}),
    ...(status === 'processing' && stage === 'generating_recipe' ? { visualEvidence } : {}),
    ...(status === 'completed' ? { recipe } : {}),
  })
  jobs.set(id, updated)
  if (status === 'failed' || status === 'completed') activeId = null
  return updated
}

export function cancelQueuedJob(id) {
  if (findJob(id)?.status !== 'queued') throw new Error('Expected a queued job')
  return updateJob(id, { status: 'failed', reason: 'cancelled' })
}
