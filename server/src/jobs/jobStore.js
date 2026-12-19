import { randomUUID } from 'node:crypto'

const jobs = new Map()
let activeId = null

const processingStages = [
  'transcribing', 'extracting_frames', 'analyzing_frames', 'generating_recipe', 'saving_recipe',
]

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

export function updateJob(id, { status, stage, reason, transcript }) {
  const job = findJob(id)
  if (!job) throw new Error('Job not found')
  if (id !== activeId) throw new Error('Job is already finished')

  let error = null
  if (status === 'processing') {
    if (!processingStages.includes(stage)) throw new Error('Invalid processing stage')
  } else if (status === 'completed' && job.status === 'processing') {
    stage = 'done'
  } else if (status === 'failed') {
    stage = job.stage
    error = reason === 'cancelled' ? 'Job cancelled' : 'Job failed'
    if (reason === 'transcription') error = 'Transcription failed'
    if (reason === 'no_audio') error = 'Video has no audio stream'
  } else {
    throw new Error('Invalid job transition')
  }

  const updated = Object.freeze({
    ...job, status, stage, error, updatedAt: new Date().toISOString(),
    ...(status === 'completed' && transcript ? { transcript } : {}),
  })
  jobs.set(id, updated)
  if (status === 'failed' || status === 'completed') activeId = null
  return updated
}

export function cancelQueuedJob(id) {
  if (findJob(id)?.status !== 'queued') throw new Error('Expected a queued job')
  return updateJob(id, { status: 'failed', reason: 'cancelled' })
}
