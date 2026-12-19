import test from 'node:test'
import assert from 'node:assert/strict'
import {
  reserveUpload, releaseUpload, enqueueJob, findJob, updateJob, cancelQueuedJob,
} from '../src/jobs/jobStore.js'

function create() {
  const jobId = reserveUpload()
  return enqueueJob({ jobId, s3Key: `jobs/${jobId}/input.mp4`, videoMetadata: { duration: 2 } })
}

test('reservation ownership and queued cancellation', () => {
  const stale = reserveUpload()
  assert.equal(reserveUpload(), null)
  releaseUpload(stale)
  const job = create()
  releaseUpload(stale)
  releaseUpload(job.jobId)
  assert.equal(reserveUpload(), null)
  assert.throws(() => enqueueJob(job))
  assert.equal(job.createdAt, job.updatedAt)
  assert.ok(Number.isFinite(Date.parse(job.createdAt)))
  assert.equal(cancelQueuedJob(job.jobId).error, 'Job cancelled')
  assert.equal(findJob(job.jobId).status, 'failed')
  assert.throws(() => cancelQueuedJob(job.jobId))
  assert.throws(() => updateJob(job.jobId, { status: 'processing', stage: 'transcribing' }))
})

test('only processing jobs can complete and terminal jobs cannot restart', () => {
  const job = create()
  const id = job.jobId
  assert.throws(() => updateJob('unknown', { status: 'failed' }))
  for (const status of ['completed', 'queued', 'other', 'processing']) {
    assert.throws(() => updateJob(id, { status, stage: 'invalid' }))
  }
  assert.equal(findJob(id), job)
  updateJob(id, { status: 'processing', stage: 'transcribing' })
  assert.throws(() => cancelQueuedJob(id))
  assert.throws(() => updateJob(id, { status: 'queued' }))
  assert.throws(() => updateJob(id, { status: 'completed' }))
  updateJob(id, { status: 'processing', stage: 'analyzing_visuals', transcript: { language: 'hi', segments: [] } })
  assert.throws(() => updateJob(id, { status: 'completed' }))
  assert.throws(() => updateJob(id, { status: 'completed', visualEvidence: [] }))
  assert.throws(() => updateJob(id, { status: 'processing', stage: 'saving_recipe' }))
  updateJob(id, { status: 'processing', stage: 'generating_recipe', visualEvidence: [] })
  assert.throws(() => updateJob(id, { status: 'completed' }))
  updateJob(id, { status: 'processing', stage: 'saving_recipe' })
  assert.throws(() => updateJob(id, { status: 'completed' }))
  const recipe = { ingredients: [{ name: 'test' }], steps: [{ instruction: 'Mix well.' }] }
  const done = updateJob(id, { status: 'completed', recipe })
  assert.equal(done.recipe, recipe)
  assert.equal(done.stage, 'done')
  assert.equal(done.createdAt, job.createdAt)
  assert.ok(done.updatedAt >= job.createdAt)
  assert.equal(done.s3Key, job.s3Key)
  assert.deepEqual(done.videoMetadata, job.videoMetadata)
  assert.throws(() => updateJob(id, { status: 'failed' }))
  const next = reserveUpload()
  assert.ok(next)
  releaseUpload(next)
})
