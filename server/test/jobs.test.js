import { after, afterEach, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readdir, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import app from '../src/app.js'
import { execFileSync } from 'node:child_process'
import { readFile, rm } from 'node:fs/promises'
import { inspectVideo } from '../src/services/frames.service.js'
import { PutObjectCommand } from '@aws-sdk/client-s3'
import { findJob } from '../src/jobs/jobStore.js'

const client = {
  async send({ input }) {
    if (input.ContentType === 'application/json') return {}
    input.Body.resume()
    await once(input.Body, 'end')
  },
}

// Only the external Gemini stream is simulated. Strands and validation run normally.
function recipeStream(draft) {
  const content = { role: 'model', parts: [{ text: JSON.stringify(draft) }] }
  const chunk = { candidates: [{ index: 0, finishReason: 'STOP', content }] }
  return new Response(`data: ${JSON.stringify(chunk)}\n\n`, {
    headers: { 'Content-Type': 'text/event-stream' },
  })
}

function draftFor(name, id) {
  return {
    title: 'Test segment',
    ingredients: [{ name, quantity: null, unit: null, evidenceIds: [id] }],
    steps: [{ instruction: 'Add water.', evidenceIds: [id], cueId: null }],
  }
}

const fixtures = await mkdtemp(join(tmpdir(), 'andaaz-media-'))
let silent

async function clip({ seconds = 1, audio = false, video = true, ext = 'mp4' } = {}) {
  const path = join(fixtures, 'sample.' + ext)
  execFileSync('ffmpeg', [
    '-v', 'error', '-y',
    ...(video ? ['-f', 'lavfi', '-i', 'color=s=32x24:r=1'] : []),
    ...(audio ? ['-f', 'lavfi', '-i', 'anullsrc'] : []),
    '-t', String(seconds), '-c:v', 'mpeg4', '-c:a', 'aac', path,
  ], { windowsHide: true })
  return readFile(path)
}

const root = await mkdtemp(join(tmpdir(), 'andaaz-test-'))
let server
let base

before(async () => {
  silent = await clip()
  app.locals.recipe = {
    apiKey: 'test-only', modelId: 'gemini-test',
    fetch: async () => recipeStream(draftFor('पानी', 't1')),
  }
  app.locals.transcription = {
    provider: 'gemini',
    visualInterval: 2,
    gemini: { model: 'mock', client: { models: {
      async generateContent({ config }) {
        const result = config.responseJsonSchema.type === 'array' ? [] : { language: 'hi', segments: [] }
        return { text: JSON.stringify(result), candidates: [{ finishReason: 'STOP' }] }
      },
    } } },
  }
  app.locals.uploadRoot = root
  app.locals.videoStorage = { bucket: 'test-bucket', client }
  server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = 'http://127.0.0.1:' + server.address().port + '/api'
})

async function finished(id) {
  for (let attempt = 0; attempt < 1500; attempt++) {
    const job = findJob(id)
    if (['completed', 'failed'].includes(job.status)) return job
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  assert.fail('Job did not finish')
}

let lastJobId
afterEach(async () => {
  if (lastJobId) await finished(lastJobId)
  assert.deepEqual(await readdir(root), [])
})
after(async () => {
  server.close()
  await rm(fixtures, { recursive: true, force: true })
  await rmdir(root)
})

function form(data = silent, type = 'video/mp4', field = 'video') {
  const body = new FormData()
  body.append(field, new Blob([new Uint8Array(data)], { type }), 'sample.mp4')
  return body
}

async function post(body, status, headers) {
  const response = await fetch(base + '/jobs', { method: 'POST', body, headers })
  const result = await response.json()
  assert.equal(response.status, status, JSON.stringify(result))
  if (status === 202) lastJobId = result.jobId
  if (status !== 202) assert.ok(result.error)
  return result
}

test('health still works', async () => {
  const response = await fetch(base + '/health')
  assert.deepEqual(await response.json(), { status: 'ok' })
})

test('unique queued receipts and status lookup', async () => {
  const first = await post(form(), 202)
  assert.match(first.jobId, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
  assert.deepEqual(first, { jobId: first.jobId, status: 'queued' })
  await finished(first.jobId)
  const response = await fetch(base + '/jobs/' + first.jobId)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { jobId: first.jobId, status: 'failed', stage: 'transcribing', error: 'Video has no audio stream' })
  const second = await post(form(), 202)
  assert.notEqual(first.jobId, second.jobId)
})

test('concurrent upload, queued and processing requests share one slot', async t => {
  const send = t.mock.method(client, 'send')
  const audio = await clip({ audio: true })
  const pending = Promise.withResolvers()
  const generate = t.mock.method(app.locals.transcription.gemini.client.models, 'generateContent', async () => {
    await pending.promise
    throw new Error('private API details')
  })
  const attempts = await Promise.all([form(audio), form(audio)].map(body =>
    fetch(base + '/jobs', { method: 'POST', body })))
  assert.deepEqual(attempts.map(r => r.status).sort(), [202, 429])
  const { jobId } = await attempts.find(r => r.status === 202).json()
  await post(form(), 429)
  assert.equal(findJob(jobId).stage, 'transcribing')
  await post(form(), 429)
  assert.equal(send.mock.callCount(), 1)
  pending.resolve()
  await finished(jobId)
  assert.equal(generate.mock.callCount(), 1)
  const response = await fetch(base + '/jobs/' + jobId)
  assert.deepEqual(await response.json(), {
    jobId, status: 'failed', stage: 'transcribing', error: 'Transcription failed',
  })
  await post(form(), 202)
})

test('Gemini stores timestamped Hindi after S3 without exposing it in status', async t => {
  const transcript = { language: 'hi', segments: [{ startMs: 20, endMs: 750, text: 'पानी डालें' }] }
  const models = app.locals.transcription.gemini.client.models
  const generate = t.mock.method(models, 'generateContent', async ({ config }) => ({
    text: JSON.stringify(config.responseJsonSchema.type === 'array' ? [] : transcript),
    candidates: [{ finishReason: 'STOP' }],
  }))
  const { jobId } = await post(form(await clip({ audio: true })), 202)
  const job = await finished(jobId)
  assert.equal(generate.mock.callCount(), 2)
  assert.deepEqual(job.visualEvidence, [])
  assert.equal(job.s3Key, `jobs/${jobId}/input.mp4`)
  assert.deepEqual(job.transcript, transcript)
  const response = await fetch(base + '/jobs/' + jobId)
  assert.deepEqual(await response.json(), { jobId, status: 'completed', stage: 'done', error: null })
})

const mockTranscript = { language: 'hi', segments: [] }
const mockObservation = {
  category: 'ingredient', observation: 'Synthetic test observation',
  estimatedQuantity: '1 piece', uncertainty: 'Exact size unknown',
}
const reply = data => ({ text: JSON.stringify(data), candidates: [{ finishReason: 'STOP' }] })

test('visual analysis follows transcription, retries 503 and retains estimates and uncertainty', async t => {
  t.mock.method(app.locals.recipe, 'fetch', async () => recipeStream(draftFor('Synthetic test observation', 'f1')))
  const models = app.locals.transcription.gemini.client.models
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  let attempts = 0
  t.mock.method(models, 'generateContent', async ({ config }) => {
    if (config.responseJsonSchema.type !== 'array') return reply(mockTranscript)
    started.resolve()
    await pending.promise
    if (++attempts === 1) throw Object.assign(new Error('unavailable'), { status: 503 })
    return reply([{ frameId: 'f2', ...mockObservation }])
  })
  const { jobId } = await post(form(await clip({ seconds: 3, audio: true })), 202)
  try {
    await Promise.race([started.promise, finished(jobId)])
    const response = await fetch(base + '/jobs/' + jobId)
    assert.deepEqual(await response.json(), { jobId, status: 'processing', stage: 'analyzing_visuals', error: null })
    assert.deepEqual(findJob(jobId).transcript, mockTranscript)
    assert.equal(findJob(jobId).visualEvidence, undefined)
    await post(form(), 429)
  } finally {
    pending.resolve()
  }
  const job = await finished(jobId)
  assert.equal(attempts, 2)
  assert.equal(job.status, 'completed')
  assert.deepEqual(job.visualEvidence, [{ timestampMs: 2000, ...mockObservation }])
})

test('invalid later batch fails without storing partial evidence or losing the transcript', async t => {
  const models = app.locals.transcription.gemini.client.models
  const generate = t.mock.method(models, 'generateContent', async ({ config }) => {
    if (config.responseJsonSchema.type !== 'array') return reply(mockTranscript)
    return reply([{ frameId: 'f1', ...mockObservation }])
  })
  const { jobId } = await post(form(await clip({ seconds: 7, audio: true })), 202)
  const job = await finished(jobId)
  assert.equal(generate.mock.callCount(), 3)
  assert.equal(job.status, 'failed')
  assert.equal(job.stage, 'analyzing_visuals')
  assert.equal(job.error, 'Visual analysis failed')
  assert.deepEqual(job.transcript, mockTranscript)
  assert.equal(job.visualEvidence, undefined)
  assert.deepEqual(await readdir(root), [])
  await post(form(), 202)
})

test('timeouts and malformed Gemini results fail safely and release the slot', async t => {
  const data = await clip({ audio: true })
  const models = app.locals.transcription.gemini.client.models
  for (const text of [null, 'invalid', '{"language":"hi","segments":[{}]}']) {
    const generate = t.mock.method(models, 'generateContent', async () => {
      if (text === null) throw new DOMException('private details', 'TimeoutError')
      return { text, candidates: [{ finishReason: 'STOP' }] }
    })
    const { jobId } = await post(form(data), 202)
    const job = await finished(jobId)
    assert.ok(generate.mock.calls[0].arguments[0].config.abortSignal instanceof AbortSignal)
    assert.equal(job.status, 'failed')
    assert.equal(job.error, 'Transcription failed')
    assert.equal(job.transcript, undefined)
    generate.mock.restore()
  }
})

test('unknown job', async () => {
  const response = await fetch(base + '/jobs/missing')
  assert.equal(response.status, 404)
  assert.ok((await response.json()).error)
  assert.equal((await fetch(base + '/jobs/missing/recipe')).status, 404)
})

function recipeInputs(t) {
  const transcript = { language: 'hi', segments: [
    { startMs: 50, endMs: 800, text: 'दो चम्मच पानी डालें' },
    { startMs: 1000, endMs: 2400, text: 'एक करछी बटर फैलाएं' },
  ] }
  const observations = [{ ...mockObservation, frameId: 'f2', observation: 'A ladle spreads batter' }]
  t.mock.method(app.locals.transcription.gemini.client.models, 'generateContent', async ({ config }) =>
    reply(config.responseJsonSchema.type === 'array' ? observations : transcript))
  const draft = draftFor('पानी', 't1')
  draft.steps.push({ instruction: 'Spread the mixture.', evidenceIds: ['t2', 'f1'], cueId: null })
  return { transcript, draft }
}

test('recipe is available only after validation and private S3 persistence', async t => {
  const { transcript, draft } = recipeInputs(t)
  const generating = Promise.withResolvers()
  const saving = Promise.withResolvers()
  const releaseAgent = Promise.withResolvers()
  const releaseStorage = Promise.withResolvers()
  t.mock.method(app.locals.recipe, 'fetch', async () => {
    generating.resolve()
    await releaseAgent.promise
    return recipeStream(draft)
  })
  const send = client.send
  let stored
  t.mock.method(client, 'send', async command => {
    if (command.input.ContentType !== 'application/json') return send(command)
    stored = command.input
    saving.resolve()
    await releaseStorage.promise
  })
  const { jobId } = await post(form(await clip({ seconds: 3, audio: true })), 202)
  const url = base + '/jobs/' + jobId
  const done = finished(jobId)
  try {
    await Promise.race([generating.promise, done])
    assert.deepEqual(await (await fetch(url)).json(), {
      jobId, status: 'processing', stage: 'generating_recipe', error: null,
    })
    assert.deepEqual(await readdir(root), [])
    assert.equal((await fetch(url + '/recipe')).status, 409)
    await post(form(), 429)
    releaseAgent.resolve()
    await Promise.race([saving.promise, done])
    assert.equal(findJob(jobId).stage, 'saving_recipe')
    assert.equal((await fetch(url + '/recipe')).status, 409)
    assert.equal(stored.Key, `jobs/${jobId}/recipe.json`)
    assert.equal(stored.ACL, undefined)
  } finally {
    releaseAgent.resolve()
    releaseStorage.resolve()
  }
  const job = await done
  assert.equal(job.status, 'completed')
  assert.deepEqual(job.transcript, transcript)
  assert.equal(job.visualEvidence[0].timestampMs, 2000)
  const response = await fetch(url + '/recipe')
  assert.equal(response.status, 200)
  const recipe = await response.json()
  assert.deepEqual(recipe, job.recipe)
  assert.deepEqual(recipe, JSON.parse(stored.Body))
  assert.equal(recipe.ingredients[0].measurements[0].quote, 'दो चम्मच पानी')
  assert.equal(recipe.steps[1].startSeconds, 1)
  assert.equal(recipe.steps[1].endSeconds, 2.4)
  assert.equal(recipe.steps[1].certainty, 'unknown')
  assert.equal(recipe.evidence.find(e => e.id === 'f1').uncertainty, mockObservation.uncertainty)
  assert.deepEqual(recipe.conflicts[0].frameIds, ['f1'])
  assert.ok(recipe.questions.some(q => q.question === recipe.conflicts[0].question))
  assert.deepEqual(await (await fetch(url)).json(), { jobId, status: 'completed', stage: 'done', error: null })
})

test('temporary Gemini 503 retries through Strands and saves once', async t => {
  const { draft } = recipeInputs(t)
  let attempts = 0
  t.mock.method(app.locals.recipe, 'fetch', async () => {
    if (++attempts === 1) {
      const error = { code: 503, status: 'UNAVAILABLE', message: 'Temporary service error' }
      return Response.json({ error }, { status: 503 })
    }
    return recipeStream(draft)
  })
  const send = t.mock.method(client, 'send')
  const { jobId } = await post(form(await clip({ seconds: 3, audio: true })), 202)
  const job = await finished(jobId)
  assert.equal(attempts, 2)
  assert.equal(job.status, 'completed')
  assert.equal(send.mock.callCount(), 2)
})

test('invalid citations exhaust one repair and never publish a recipe', async t => {
  const { draft } = recipeInputs(t)
  draft.steps[0].evidenceIds = ['t999']
  const invoke = t.mock.method(app.locals.recipe, 'fetch', async () => recipeStream(draft))
  const send = t.mock.method(client, 'send')
  const { jobId } = await post(form(await clip({ seconds: 3, audio: true })), 202)
  const job = await finished(jobId)
  assert.equal(invoke.mock.callCount(), 2)
  assert.equal(send.mock.callCount(), 1)
  assert.equal(job.status, 'failed')
  assert.equal(job.stage, 'generating_recipe')
  assert.equal(job.error, 'Recipe generation failed')
  assert.equal(job.recipe, undefined)
  assert.ok(job.transcript && job.visualEvidence)
  assert.equal((await fetch(base + '/jobs/' + jobId + '/recipe')).status, 409)
  await post(form(), 202)
})

test('recipe persistence failure retains inputs and releases the active slot', async t => {
  const { draft } = recipeInputs(t)
  t.mock.method(app.locals.recipe, 'fetch', async () => recipeStream(draft))
  const send = client.send
  t.mock.method(client, 'send', async command => {
    if (command.input.ContentType === 'application/json') throw new Error('private storage details')
    return send(command)
  })
  const { jobId } = await post(form(await clip({ seconds: 3, audio: true })), 202)
  const job = await finished(jobId)
  assert.equal(job.status, 'failed')
  assert.equal(job.stage, 'saving_recipe')
  assert.equal(job.error, 'Recipe storage failed')
  assert.equal(job.recipe, undefined)
  assert.ok(job.transcript && job.visualEvidence)
  assert.equal((await fetch(base + '/jobs/' + jobId + '/recipe')).status, 409)
  await post(form(), 202)
})

test('streams a private MP4 before accepting the job and cleaning up', async t => {
  let command
  let bytes = 0
  let filesDuringUpload
  let pendingJob
  t.mock.method(client, 'send', async request => {
    command = request
    pendingJob = findJob(request.input.Key.split('/')[1])
    for await (const chunk of request.input.Body) bytes += chunk.length
    const [directory] = await readdir(root)
    filesDuringUpload = await readdir(join(root, directory))
  })
  const { jobId } = await post(form(), 202)
  const key = `jobs/${jobId}/input.mp4`
  assert.ok(command instanceof PutObjectCommand)
  assert.equal(command.input.Bucket, 'test-bucket')
  assert.equal(command.input.Key, key)
  assert.equal(command.input.ContentType, 'video/mp4')
  assert.equal(command.input.ContentLength, silent.length)
  assert.equal(command.input.ACL, undefined)
  assert.equal(bytes, silent.length)
  assert.equal(filesDuringUpload.length, 1)
  assert.equal(pendingJob, undefined)
  assert.equal(findJob(jobId).s3Key, key)
  assert.deepEqual(findJob(jobId).videoMetadata, {
    duration: 1, width: 32, height: 24, hasAudio: false,
  })
})

test('S3 failure closes the stream, removes the file and leaves no job', async t => {
  let input
  t.mock.method(client, 'send', async command => {
    input = command.input
    throw new Error('AccessDenied: sensitive details')
  })
  assert.deepEqual(await post(form(), 503), { error: 'Could not store the video' })
  assert.ok(input.Body.destroyed)
  assert.equal(findJob(input.Key.split('/')[1]), undefined)
  assert.deepEqual(await readdir(root), [])
})

test('missing, empty and malformed uploads', async () => {
  await post(new FormData(), 400)
  await post(form(0), 400)
  await post('invalid', 400, { 'Content-Type': 'multipart/form-data' })
  await post('plain text', 400)
})

test('wrong MIME type despite .mp4 extension', () => post(form(10, 'text/plain'), 415))

test('wrong field and duplicate files', async () => {
  await post(form(10, 'video/mp4', 'other'), 400)
  const body = form()
  body.append('video', body.get('video'))
  await post(body, 400)
})

test('accepts exactly 50 MiB and rejects one byte more', async () => {
  const limit = 50 * 1024 * 1024
  const padded = Buffer.alloc(limit)
  silent.copy(padded)
  padded.writeUInt32BE(limit - silent.length, silent.length)
  padded.write('free', silent.length + 4)
  await finished((await post(form(padded), 202)).jobId)
  await post(form(limit + 1), 413)
})

test('reads resolution, duration and optional audio', async () => {
  for (const audio of [false, true]) {
    const data = await clip({ audio })
    assert.deepEqual(await inspectVideo(join(fixtures, 'sample.mp4')), {
      duration: 1, width: 32, height: 24, hasAudio: audio,
    })
    await finished((await post(form(data), 202)).jobId)
  }
})

test('rejects truncated and fake MP4 uploads before S3', async t => {
  const send = t.mock.method(client, 'send')
  await post(form(silent.subarray(0, 64)), 400)
  await post(form(Buffer.from('not a video')), 400)
  await post(form(await clip({ ext: 'mov' })), 415)
  assert.equal(send.mock.callCount(), 0)
})

test('rejects audio-only MP4', async () => {
  await post(form(await clip({ audio: true, video: false })), 415)
})

test('duration limit includes 120 seconds', async () => {
  await finished((await post(form(await clip({ seconds: 120 })), 202)).jobId)
  await post(form(await clip({ seconds: 121 })), 400)
})

test('rejects invalid durations and cover art posing as video', async () => {
  const format = { format_name: 'mp4', tags: { major_brand: 'isom' } }
  const stream = { codec_type: 'video', codec_name: 'mjpeg', width: 32, height: 24, nb_read_packets: '1' }
  const probe = async () => ({ stdout: JSON.stringify({ format, streams: [stream] }), stderr: '' })
  for (const duration of [undefined, 'N/A', 'Infinity', '0', '-1', '120.001']) {
    format.duration = duration
    await assert.rejects(inspectVideo('sample.mp4', { probe }), { status: 400 })
  }
  format.duration = '1'
  stream.disposition = { attached_pic: 1 }
  await assert.rejects(inspectVideo('sample.mp4', { probe }), { status: 415 })
})

test('probe failure and timeout produce safe service errors', async () => {
  for (const error of [{ code: 'ENOENT' }, { killed: true, signal: 'SIGTERM' }]) {
    const probe = async () => { throw Object.assign(new Error(root), error) }
    await assert.rejects(inspectVideo('sample.mp4', { probe }), {
      status: 503, message: error.killed ? 'Video inspection timed out' : 'Video inspection unavailable',
    })
  }
})

test('storage failure returns a safe JSON error', async () => {
  app.locals.uploadRoot = join(root, 'missing')
  try {
    const result = await post(form(), 500)
    assert.equal(result.error.includes(root), false)
  } finally {
    app.locals.uploadRoot = root
  }
})
