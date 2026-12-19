import test from 'node:test'
import assert from 'node:assert/strict'
import { alignEvidence, buildRecipe } from '../scripts/recipe/evidence.js'
import { createAgent, generateRecipe } from '../scripts/recipe/agent.js'

// Synthetic contract fixtures only.
const speech = { language: 'hi', segments: [{ startMs: 0, endMs: 1400, text: '2 कप पानी डालें' }] }
const frame = {
  timestampMs: 2000, category: 'ingredient', observation: 'Water in a pot',
  estimatedQuantity: 'one cup', uncertainty: 'Container size unclear',
}
const input = alignEvidence(speech, { frameCount: 1, evidence: [frame] }, 9000)
const ingredient = { name: 'पानी', quantity: '2', unit: 'कप', evidenceIds: ['t1'] }
const step = { instruction: 'Add water.', evidenceIds: ['t1', 'f1'], cueId: 'f1' }
const draft = { title: 'Test segment', ingredients: [ingredient], steps: [step] }

test('aligns within five seconds, retains original quotes, estimates and uncertainty', () => {
  const aligned = alignEvidence(speech, [frame, { ...frame, timestampMs: 6401 }], 9000)
  assert.deepEqual(aligned.alignment[0].nearbyFrameIds, ['f1'])
  const recipe = buildRecipe(draft, aligned)
  assert.equal(recipe.evidence[0].description, speech.segments[0].text)
  assert.equal(recipe.evidence[1].estimatedQuantity, frame.estimatedQuantity)
  assert.deepEqual(recipe.steps[0].uncertainties, [frame.uncertainty])
  assert.equal(recipe.steps[0].visualCue, frame.observation)
  assert.equal(recipe.steps[0].endSeconds, 2)
  assert.equal(recipe.ingredients[0].certainty, 'stated')
  assert.throws(() => alignEvidence(speech, [frame], 2000))
  assert.throws(() => alignEvidence(speech, [{ ...frame, uncertainty: null }], 9000))
  assert.throws(() => alignEvidence({ language: 'hi', segments: [] }, [], 9000))
})

test('rejects unsupported ingredients and quantities, asks about missing measurements', () => {
  for (const change of [{ name: 'salt' }, { quantity: '3' }, { evidenceIds: ['t99'] },
    { name: 'Water', evidenceIds: ['f1'], quantity: '1', unit: 'cup' }]) {
    assert.throws(() => buildRecipe({ ...draft, ingredients: [{ ...ingredient, ...change }] }, input))
  }
  const unknown = { ...ingredient, quantity: null, unit: null }
  const missing = alignEvidence({ ...speech, segments: [{ ...speech.segments[0], text: 'पानी डालें' }] }, [frame], 9000)
  const recipe = buildRecipe({ ...draft, ingredients: [unknown] }, missing)
  assert.equal(recipe.ingredients[0].quantity, null)
  assert.equal(recipe.questions.length, 1)
})

test('rejects invented evidence, timestamps, unknown citations and incorrect chronology', () => {
  assert.throws(() => buildRecipe({ ...draft, evidence: [] }, input))
  for (const change of [{ startSeconds: 1 }, { cueId: 't1' }, { evidenceIds: ['f9'] },
    { instruction: 'Add 3 cups.' }, { evidenceIds: ['t1'] }]) {
    assert.throws(() => buildRecipe({ ...draft, steps: [{ ...step, ...change }] }, input))
  }
  assert.throws(() => buildRecipe({ ...draft, steps: [{ ...step, evidenceIds: ['f1'] }, step] }, input))
})

test('real Strands Google adapter consumes simulated Gemini stream and repairs one bad citation', async () => {
  let calls = 0
  const agent = createAgent({
    apiKey: 'test-only', modelId: 'gemini-test',
    async fetch() {
      calls++
      const text = JSON.stringify(calls === 1 ? { ...draft, steps: [{ ...step, cueId: 'f99' }] } : draft)
      const chunk = { candidates: [{ index: 0, finishReason: 'STOP', content: { role: 'model', parts: [{ text }] } }] }
      return new Response(`data: ${JSON.stringify(chunk)}\n\n`, { headers: { 'Content-Type': 'text/event-stream' } })
    },
  })
  const result = await generateRecipe(agent, input)
  assert.equal(result.title, draft.title)
  assert.equal(calls, 2)
})

test('bounded repair, safe failures and cancellation', async () => {
  let calls = 0
  const agent = { async invoke() { calls++; return { stopReason: 'endTurn', toString: () => 'bad' } } }
  await assert.rejects(generateRecipe(agent, input), /validation failed/)
  assert.equal(calls, 2)
  await assert.rejects(generateRecipe(agent, input, AbortSignal.abort()), /timed out/)
  await assert.rejects(generateRecipe({ async invoke() { throw new Error('private') } }, input),
    { message: 'Strands Gemini request failed' })
})

function fromSpeech(lines, names, frames = []) {
  const segments = lines.map((text, i) => ({ startMs: i * 2000, endMs: i * 2000 + 1800, text }))
  const aligned = alignEvidence({ language: 'hi', segments }, frames, 30000)
  const ingredients = names.map(name => ({
    name, quantity: null, unit: null,
    evidenceIds: ['t' + (1 + lines.findIndex(line => line.includes(name)))],
  }))
  const steps = lines.map((_, i) => ({
    instruction: 'Mix the preparation.', evidenceIds: ['t' + (i + 1)], cueId: null,
  }))
  return { aligned, raw: { title: 'Test', ingredients, steps } }
}

test('Hindi quantities stay bound to their ingredients, original words and separate additions', () => {
  const { raw, aligned } = fromSpeech([
    'आधा छोटी चम्मच जीरा, एक कप पानी, दो चम्मच दही, चार उबले हुए आलू',
    'तीन चम्मच पानी डालें', 'एक बारीक कटा हुआ प्याज',
  ], ['जीरा', 'पानी', 'दही', 'आलू', 'प्याज'])
  const { ingredients, questions } = buildRecipe(raw, aligned)
  assert.deepEqual(ingredients.map(i => i.quantity), ['0.5', null, '2', '4', '1'])
  assert.deepEqual(ingredients[1].measurements.map(m => [m.evidenceId, m.quote, m.unit]),
    [['t1', 'एक कप पानी', 'कप'], ['t2', 'तीन चम्मच पानी', 'चम्मच']])
  assert.equal(ingredients[0].unit, 'छोटी चम्मच')
  assert.equal(questions.length, 1)
  Object.assign(raw.ingredients[2], { quantity: 'दो', unit: 'चम्मच' })
  assert.doesNotThrow(() => buildRecipe(raw, aligned))
  raw.ingredients[2].unit = 'ग्राम'
  assert.throws(() => buildRecipe(raw, aligned), /Unsupported/)
  Object.assign(raw.ingredients[2], { quantity: 'एक', unit: 'कप' })
  assert.throws(() => buildRecipe(raw, aligned), /Unsupported/)
})

test('approximate and missing measures stay distinct and preparations do not trigger redundant questions', () => {
  const { raw, aligned } = fromSpeech([
    'थोड़ी सी हल्दी, स्वादानुसार नमक, लगभग दो कप पानी, हरी मिर्च, दो गाजर',
    'गाजर का मिश्रण',
  ], ['हल्दी', 'नमक', 'पानी', 'हरी मिर्च', 'गाजर', 'गाजर का मिश्रण'])
  const recipe = buildRecipe(raw, aligned)
  assert.deepEqual(recipe.ingredients.map(i => i.certainty),
    ['approximate', 'approximate', 'approximate', 'unknown', 'stated'])
  assert.deepEqual(recipe.questions.map(q => q.ingredient), ['हरी मिर्च'])
  Object.assign(raw.ingredients[2], { quantity: '2', unit: 'कप' })
  assert.throws(() => buildRecipe(raw, aligned), /Unsupported/)
})

test('flags ladle conflict without resolving it or suppressing a later butter addition', () => {
  const { raw, aligned } = fromSpeech(['एक करछी बटर फैलाएं', 'थोड़ा सा बटर डालें'], ['बटर'], [
    { ...frame, observation: 'A ladle spreads batter' },
    { ...frame, timestampMs: 3000, observation: 'Butter applied by hand' },
  ])
  raw.steps[1].instruction = 'Add butter.'
  assert.throws(() => buildRecipe(raw, aligned), /Cite the disputed/)
  raw.steps[0].evidenceIds.push('f1')
  assert.throws(() => buildRecipe({ ...raw, ingredients: [
    { ...raw.ingredients[0], name: 'batter', evidenceIds: ['f1'] },
  ] }, aligned), /separately stated/)
  const recipe = buildRecipe(raw, aligned)
  assert.deepEqual(recipe.conflicts[0].frameIds, ['f1'])
  assert.equal(recipe.conflicts[0].speechId, 't1')
  assert.equal(recipe.steps[0].certainty, 'unknown')
  assert.equal(recipe.ingredients[0].measurements[0].quantity, null)
  assert.equal(recipe.ingredients[0].measurements[1].kind, 'approximate')
  assert.equal(recipe.questions.length, 1)
  for (const instruction of ['Spread the butter.', 'Pour the batter.']) {
    raw.steps[0].instruction = instruction
    assert.throws(() => buildRecipe(raw, aligned), /neutral/)
  }
})

test('rejects mixed scripts, Hindi, romanized Hindi and measurements in instructions', () => {
  for (const instruction of ['Mix करेंge', 'Mix کریںge', 'पानी डालें', 'Pani daalein', 'Pour two cups.']) {
    assert.throws(() => buildRecipe({ ...draft, steps: [{ ...step, instruction }] }, input), /English/)
  }
  assert.equal(buildRecipe(draft, input).evidence[0].description, speech.segments[0].text)
})

test('distinguishes gram flour from a weight measurement', () => {
  const { raw, aligned } = fromSpeech(['एक चम्मच बेसन'], ['बेसन'])
  raw.steps[0].instruction = 'Add gram flour.'
  assert.doesNotThrow(() => buildRecipe(raw, aligned))
  raw.steps[0].instruction = 'Add two grams of gram flour.'
  assert.throws(() => buildRecipe(raw, aligned), /measurement/)
})
