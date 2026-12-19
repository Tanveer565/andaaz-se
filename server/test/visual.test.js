import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyzeVisuals, validateEvidence } from '../src/services/visual.service.js'

const item = {
  frameId: 'f1', category: 'gesture', observation: 'Synthetic test observation',
  estimatedQuantity: null, uncertainty: null,
}

async function fixture(t, reply) {
  const root = await mkdtemp(join(tmpdir(), 'visual-test-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const input = join(root, 'sample clip.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x48:r=3',
    '-t', '7', '-c:v', 'mpeg4', input], { windowsHide: true })
  const calls = []
  const client = { models: { async generateContent(request) {
    calls.push(request)
    return { text: reply(calls.length), candidates: [{ finishReason: 'STOP' }] }
  } } }
  const output = join(root, 'raw')
  return { calls, output, run: interval => analyzeVisuals(input, { client, model: 'mock' }, { outputRoot: output, interval }) }
}

test('default sampling, context, raw output and timestamped evidence', async t => {
  const raw = ' ' + JSON.stringify([item])
  const { calls, output, run } = await fixture(t, n => n === 1 ? raw : '[]')
  const { frameId, ...facts } = item
  assert.deepEqual(await run(), { frameCount: 4, evidence: [{ ...facts, timestampMs: 0 }] })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].contents[1].text, 'Context only, do not cite')
  assert.equal(calls[1].contents[3].text, 'frameId=f4')
  assert.deepEqual(calls[1].config.responseJsonSchema.items.properties.frameId.enum, ['f4'])
  assert.equal(calls[0].contents[2].inlineData.mimeType, 'image/jpeg')
  const dir = join(output, (await readdir(output))[0])
  assert.equal(await readFile(join(dir, 'batch-1.raw.json'), 'utf8'), raw)
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'frames.json'))).timestampsMs, [0, 2000, 4000, 6000])
})

test('custom interval keeps actual frame times at 3 fps', async t => {
  const { run } = await fixture(t, n => n === 1
    ? JSON.stringify(['f2', 'f3'].map(frameId => ({ ...item, frameId }))) : '[]')
  await assert.rejects(run(0), /Interval/)
  const result = await run(2.1)
  assert.equal(result.frameCount, 4)
  assert.deepEqual(result.evidence.map(entry => entry.timestampMs), [2333, 4333])
})

test('rejects a real frame from the preceding batch used only as context', async t => {
  const { run } = await fixture(t, n => n === 1 ? '[]' : JSON.stringify([{ ...item, frameId: 'f3' }]))
  await assert.rejects(run(), /ineligible evidence frame ID/)
})

test('maps exact source timestamps and rejects unknown IDs and model timestamps', () => {
  const frames = [{ frameId: 'f4', timestampMs: 15013 }]
  const valid = { ...item, frameId: 'f4' }
  assert.equal(validateEvidence([valid], frames, 70889)[0].timestampMs, 15013)
  for (const frameId of ['f999', 'f3', 4, null, undefined]) {
    assert.throws(() => validateEvidence([{ ...item, frameId }], frames, 70889), /frame ID/)
  }
  assert.throws(() => validateEvidence([{ ...valid, timestampMs: 15013 }], frames, 70889))
  for (const timestampMs of [-1, 1.5, 70889]) {
    assert.throws(() => validateEvidence([valid], [{ frameId: 'f4', timestampMs }], 70889), /timestamp/)
  }
})

test('rejects malformed Gemini output and timestamps outside the supplied frames', async t => {
  const { run } = await fixture(t, () => 'invalid')
  await assert.rejects(run(), /Invalid visual JSON/)
  const frames = [{ frameId: 'f1', timestampMs: 0 }]
  for (const change of [{ timestampMs: -1 }, { timestampMs: 1 }, { timestampMs: 7000 },
    { observation: '' }, { category: 'unknown' }, { estimatedQuantity: '1 cup' },
    { uncertainty: false }, { extra: true }]) {
    assert.throws(() => validateEvidence([{ ...item, ...change }], frames, 7000))
  }
  const estimate = { ...item, estimatedQuantity: '1 spoonful', uncertainty: 'Spoon size unclear' }
  const { frameId, ...facts } = estimate
  assert.deepEqual(validateEvidence([estimate], frames, 7000), [{ ...facts, timestampMs: 0 }])
})
