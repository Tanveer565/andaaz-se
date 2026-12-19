import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { generateWithRetry, transcribe, validateTranscript } from '../src/services/gemini.service.js'

test('Gemini backoff is bounded and skips permanent errors', async () => {
  for (const status of [503, 429, 403]) {
    const delays = []
    let calls = 0
    const client = { models: { async generateContent() {
      calls++
      throw Object.assign(new Error('API failure'), { status })
    } } }
    const config = { abortSignal: AbortSignal.timeout(5000) }
    await assert.rejects(generateWithRetry(client, { config }, ms => delays.push(ms)), { status })
    assert.deepEqual(delays, status === 403 ? [] : [1000, 2000, 4000])
    assert.equal(calls, delays.length + 1)
  }
})

test('validates script, structure and ordered timestamps without rewriting text', () => {
  const segment = { startMs: 0, endMs: 500, text: 'नमस्ते।' }
  const valid = { language: 'hi', segments: [segment] }
  assert.equal(validateTranscript(valid, 500), valid)
  for (const change of [{ startMs: -1 }, { startMs: 0.1 }, { endMs: 0 }, { endMs: 501 },
    { text: ' ' }, { text: 'hello' }, { text: 'سلام' }, { extra: true }]) {
    assert.throws(() => validateTranscript({ language: 'hi', segments: [{ ...segment, ...change }] }, 500))
  }
  assert.throws(() => validateTranscript({ language: 'hi', segments: [segment, segment] }, 500))
  assert.throws(() => validateTranscript({ language: 'en', segments: [] }, 500))
  assert.throws(() => validateTranscript(null, 500))
})

test('extracts audio locally and saves raw Gemini text before validation', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'gemini-test-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const input = join(dir, 'test clip.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x24',
    '-f', 'lavfi', '-i', 'anullsrc', '-t', '1', '-c:v', 'mpeg4', '-c:a', 'aac', input])
  for (const raw of [' { "language": "hi", "segments": [] }', 'invalid']) {
    const out = join(dir, raw === 'invalid' ? 'bad' : 'good')
    let request
    const client = { models: { async generateContent(data) {
      request = data
      return { text: raw, candidates: [{ finishReason: 'STOP' }] }
    } } }
    const result = transcribe(client, 'test-model', input, out)
    if (raw === 'invalid') await assert.rejects(result, /Invalid Gemini JSON/)
    else assert.deepEqual(await result, { language: 'hi', segments: [] })
    assert.equal(request.model, 'test-model')
    const wav = Buffer.from(request.contents[0].inlineData.data, 'base64')
    assert.equal(wav.readUInt32LE(24), 16000)
    assert.equal(wav.readUInt16LE(22), 1)
    const [file] = await readdir(out)
    assert.equal(await readFile(join(out, file), 'utf8'), raw)
  }
})
