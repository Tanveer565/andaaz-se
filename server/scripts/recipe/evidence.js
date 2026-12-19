import { z } from 'zod'
import { validateTranscript } from '../../src/services/gemini.service.js'
import { findConflicts, ingredientDetails } from './measurements.js'

const text = z.string().min(1).refine(value => value.trim().length > 0)
const observation = z.strictObject({
  timestampMs: z.int().nonnegative(),
  category: z.enum(['ingredient', 'gesture', 'action', 'utensil_measurement', 'condition_change']),
  observation: text, estimatedQuantity: text.nullable(), uncertainty: text.nullable(),
}).refine(row => row.estimatedQuantity === null || row.uncertainty !== null)

export function alignEvidence(transcript, visuals, durationMs) {
  z.int().positive().max(120000).parse(durationMs)
  validateTranscript(transcript, durationMs, { requireDevanagari: false })
  const rows = z.array(observation).parse(Array.isArray(visuals) ? visuals : visuals?.evidence)
  const speech = transcript.segments.map(({ startMs, endMs, text }, i) => ({
    id: 't' + (i + 1), type: 'speech', startSeconds: startMs / 1000,
    endSeconds: endMs / 1000, description: text,
  }))
  const frames = rows.map(({ timestampMs, observation, ...details }, i) => {
    if (timestampMs >= durationMs) throw new Error('Frame outside video')
    return {
      id: 'f' + (i + 1), type: 'frame', startSeconds: timestampMs / 1000,
      endSeconds: timestampMs / 1000, description: observation, ...details,
    }
  })
  const evidence = [...speech, ...frames].sort((a, b) => a.startSeconds - b.startSeconds)
  if (!evidence.length) throw new Error('No evidence')
  const alignment = speech.map(s => ({
    speechId: s.id,
    nearbyFrameIds: frames.filter(f => f.startSeconds >= s.startSeconds - 5 &&
      f.startSeconds <= s.endSeconds + 5).map(f => f.id),
  }))
  return { durationMs, evidence, alignment, conflicts: findConflicts(speech, frames) }
}

export const verbs = ('add apply blend boil bring brush chop clean combine cook cool cover cut drain dry ' +
  'finish fold fry garnish grind heat keep let lower mash mix place pour prepare reduce remove rest ' +
  'roast saute sauté season serve set simmer slice spread sprinkle stir take transfer turn use wait ' +
  'wash whisk wipe confirm check ladle grease adjust temper allow stir-fry toss flip arrange fill ' +
  'preheat melt peel strain roll knead beat').split(' ')
const starts = verbs.map(word => '[' + word[0].toUpperCase() + word[0] + ']' + word.slice(1))
const instructionPattern = new RegExp("^(" + starts.join('|') + ")[ ][A-Za-zéÉ ,.:;’'()-]+$")
const references = z.array(text).min(1)
export const draftSchema = z.strictObject({
  title: text,
  ingredients: z.array(z.strictObject({
    name: text, quantity: text.nullable(), unit: text.nullable(), evidenceIds: references,
  })).min(1),
  steps: z.array(z.strictObject({
    instruction: text.regex(instructionPattern, 'Expected an English cooking instruction'),
    evidenceIds: references, cueId: text.nullable(),
  })).min(1),
})

// Match whole words, including combining marks in Devanagari (e.g. तेल).
function containsPhrase(source, phrase) {
  const needle = phrase.toLowerCase()
  const haystack = source.toLowerCase()
  if (!/\p{L}/u.test(needle) || phrase !== phrase.trim()) return false
  const word = /[\p{L}\p{M}\p{N}]/u
  let index = haystack.indexOf(needle)
  while (index !== -1) {
    const before = haystack.slice(0, index)
    if (!word.test(before.slice(-1)) && !/\p{N}[.,/]$/u.test(before) &&
        !word.test(haystack.charAt(index + needle.length))) return true
    index = haystack.indexOf(needle, index + 1)
  }
  return false
}

export function buildRecipe(raw, { evidence, conflicts = [] }) {
  const draft = draftSchema.parse(raw)
  const sources = new Map(evidence.map(e => [e.id, e]))
  const resolve = ids => ids.map(id => {
    if (!sources.has(id)) throw new Error('Unknown evidence ID')
    return sources.get(id)
  })
  const questions = conflicts.map(c => ({ ingredient: c.spokenTerm, question: c.question }))
  const speech = evidence.filter(e => e.type === 'speech')
  const seen = new Set()
  const ingredients = draft.ingredients.map(item => {
    const { name, evidenceIds } = item
    if (seen.has(name)) throw new Error('Group repeated additions under one ingredient name')
    seen.add(name)
    const refs = resolve(evidenceIds)
    const supporting = refs.filter(e => containsPhrase(e.description, name))
    if (!supporting.length) throw new Error('Ingredient missing from cited evidence')
    return ingredientDetails(item, speech, conflicts)
  }).filter(item => {
    // An unmeasured preparation of an earlier ingredient belongs in steps.
    const base = item.name.match(/^(.+?) (?:का|की|के) (?:मसाला|घोल|बैटर|मिश्रण|पेस्ट|भरावन)$/u)?.[1]
    return !base || item.measurements.length || !draft.ingredients.some(other =>
      other.name === base && other.evidenceIds.some(id => sources.get(id).startSeconds <
        Math.min(...item.evidenceIds.map(ref => sources.get(ref).startSeconds))))
  })
  for (const { name, certainty } of ingredients) {
    if (certainty === 'unknown' && !questions.some(q => q.ingredient === name)) {
      questions.push({ ingredient: name, question: `How much ${name} did you use?` })
    }
  }
  for (const conflict of conflicts) {
    const separate = speech.filter(s => containsPhrase(s.description, conflict.spokenTerm) &&
      !conflicts.some(c => c.speechId === s.id && c.spokenTerm === conflict.spokenTerm))
    if (separate.length && !seen.has(conflict.spokenTerm)) {
      throw new Error('Include the separately stated ingredient from ' +
        separate.map(s => s.id).join(', ') + ' even though another use is disputed.')
    }
    if (!draft.steps.some(s => s.evidenceIds.includes(conflict.speechId) &&
        conflict.frameIds.some(id => s.evidenceIds.includes(id)))) {
      throw new Error('Cite the disputed speech and matching frame together in a neutral step.')
    }
  }
  if (ingredients.some(item => item.measurements.some(m => m.unit === 'चम्मच'))) {
    questions.push({ ingredient: null, question: 'What size spoon did you use for the unspecified spoonfuls?' })
  }
  let previous = -1
  const steps = draft.steps.map(({ instruction, evidenceIds, cueId }, i) => {
    const refs = resolve(evidenceIds)
    const startSeconds = Math.min(...refs.map(e => e.startSeconds))
    const endSeconds = Math.max(...refs.map(e => e.endSeconds))
    if (startSeconds < previous) throw new Error('Steps out of order')
    previous = startSeconds
    const cue = refs.find(e => e.id === cueId && e.type === 'frame')
    if (cueId !== null && !cue) throw new Error('Cue must reference a cited frame')
    const withoutIngredientNames = instruction.replace(/\bgram flour\b/gi, 'flour')
    if (/\b(one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|teaspoons?|tablespoons?|grams?|minutes?|seconds?)\b/i.test(withoutIngredientNames)) {
      throw new Error(`Step ${i + 1}: use English without numbers, fractions or measurement words.`)
    }
    const disputed = conflicts.filter(c => evidenceIds.includes(c.speechId) ||
      c.frameIds.some(id => evidenceIds.includes(id)))
    if (disputed.length && /\b(batter|butter)\b/i.test(instruction)) {
      throw new Error('Use neutral wording for disputed steps. Say mixture, without naming either disputed ingredient.')
    }
    const uncertainties = [...refs.map(e => e.uncertainty).filter(Boolean), ...disputed.map(c => c.question)]
    return {
      number: i + 1, instruction, startSeconds, endSeconds, evidenceIds,
      visualCue: disputed.length ? null : cue?.description ?? null,
      certainty: disputed.length ? 'unknown' : uncertainties.length ? 'inferred' :
        refs.some(e => e.type === 'speech') ? 'stated' : 'observed',
      uncertainties,
    }
  })
  return {
    title: draft.title, coverage: 'segment', ingredients, steps, evidence, conflicts, questions,
    limitations: ['Only supplied evidence is covered. Missing steps and quantities require confirmation.'],
  }
}
