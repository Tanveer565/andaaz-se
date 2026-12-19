import { createContext, useContext, useEffect, useState } from 'react'
import { getRecipe } from '../api.js'
import Confirmation, { Corrections } from './Confirmation.jsx'
import useThumbnails, { startTime } from '../useThumbnails.js'

const Playback = createContext(null)

function secondsFromMs(ms) {
  return Number.isFinite(ms) ? ms / 1000 : null
}

function timestamp(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return ''
  const ms = Math.round(seconds * 1000)
  const fraction = String(ms % 1000).padStart(3, '0').replace(/0+$/, '')
  return Math.floor(ms / 60000) + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0') +
    (fraction ? '.' + fraction : '')
}

function TimeRange({ item, watch = false }) {
  const { duration, onSeek } = useContext(Playback)
  const seconds = startTime(item)
  const until = item?.endSeconds ?? secondsFromMs(item?.endMs)
  const start = timestamp(seconds)
  if (!start || !Number.isFinite(duration) || seconds >= duration) return null
  const end = until > seconds && until <= duration ? timestamp(until) : ''
  const label = start + (end && end !== start ? '–' + end : '')
  return (
    <button className="time" type="button" aria-label={(watch ? 'Watch moment at ' : 'Jump to video at ') + label}
      onClick={event => onSeek(seconds, event.currentTarget)}>
      <span aria-hidden="true">▶</span> {watch ? 'Watch moment' : label}
    </button>
  )
}

function Sources({ ids, evidence, measurements = [], cue }) {
  const refs = (ids ?? []).map(id => evidence.get(id)).filter(Boolean)
  const originals = measurements?.filter(value => value.quote || value.quantity != null) ?? []
  if (!refs.length && !originals.length && !cue) return null
  return (
    <details>
      <summary>View sources</summary>
      {cue && !refs.some(ref => ref.description === cue) && <p>{cue}</p>}
      {originals.map((value, i) => (
        <div className="source" key={i}>
          {value.quote && <q lang="hi">{value.quote}</q>}
          {value.quantity != null && <span> {value.quantity} {value.unit}</span>}
        </div>
      ))}
      {refs.map(ref => (
        <div className="source" key={ref.id}>
          <TimeRange item={ref} /> {ref.id} · {ref.type === 'speech' ?
            <q lang="hi">{ref.description}</q> : ref.description}
        </div>
      ))}
    </details>
  )
}

function measurementTarget(item, value, addition) {
  const evidenceId = value.evidenceId ?? (value === item ? item.evidenceIds?.[0] : undefined)
  return { type: 'measurement', ingredient: item.name, addition, evidenceId }
}

// A shared speech segment can cover multiple actions. Only a direct step link is sufficient.
function StepAmounts({ step, ingredients }) {
  const { changes } = useContext(Corrections)
  const amounts = []
  for (const item of ingredients) {
    const values = item.measurements?.length ? item.measurements : [item]
    values.forEach((value, index) => {
      const linked = value.stepId != null ? value.stepId === step.id :
        Number.isInteger(value.stepNumber) && value.stepNumber === step.number
      if (!linked || (value.kind ?? value.certainty) === 'conflicting') return
      const target = measurementTarget(item, value, index + 1)
      const saved = changes[JSON.stringify(target)]?.saved
      const exact = ['explicit', 'stated'].includes(value.kind ?? value.certainty)
      const amount = saved ?? (exact ? value : null)
      if (amount?.quantity) amounts.push([item.name, amount.quantity, amount.unit].filter(Boolean).join(' '))
    })
  }
  return amounts.length ? <p className="step-amounts">{amounts.join(' · ')}</p> : null
}

function usefulCue(step, evidence) {
  return step.visualCue && step.evidenceIds?.some(id => {
    const ref = evidence.get(id)
    return ref?.type === 'frame' && ref.description === step.visualCue &&
      ['condition_change', 'action'].includes(ref.category) && !ref.uncertainty
  })
}

function Amount({ value, addition, item }) {
  const kind = value.kind ?? value.certainty
  const label = kind === 'conflicting' ? 'Conflicting' : kind === 'approximate' ? 'Approximate' :
    value.quantity != null && kind !== 'unknown' ? 'Explicit' : 'Unknown'
  return (
    <div className="measurement">
      {addition && <small>Addition {addition}</small>}
      <div className="amount">
        {label !== 'Explicit' && <span data-kind={label}>{label === 'Conflicting' ? 'Check amount' : label}</span>}
        {value.quantity != null && (label === 'Explicit' || label === 'Approximate') &&
          <b>{value.quantity} {value.unit}</b>}
        {label === 'Approximate' && value.quantity == null && value.quote && <span lang="hi">{value.quote}</span>}
      </div>
      <Confirmation measurement={value} target={measurementTarget(item, value, addition ?? 1)}
        action={label === 'Unknown' ? 'Add amount' : 'Correct amount'} />
    </div>
  )
}

function downloadRecipe(recipe, entries) {
  const userConfirmations = entries.flatMap(({ saved }) => {
    if (!saved) return []
    const { mode, quantity, unit, text, ...target } = saved
    const value = mode === 'numeric' ? { quantity, unit } :
      mode === 'description' ? { description: text } : { answer: text }
    return [{ ...target, ...value, certainty: 'user_confirmed' }]
  })
  const json = JSON.stringify({ ...recipe, userConfirmations }, null, 2)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
  link.download = 'andaaz-se-recipe.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function questionsByStep(recipe) {
  const byStep = new Map()
  const prompts = [
    ...(recipe.conflicts ?? []).map(c => ({ ...c, type: 'conflict' })),
    ...(recipe.questions ?? []).map(q => ({ ...q, type: 'clarification' })),
  ]
  for (const prompt of prompts) {
    const { question, ingredient, stepId, stepNumber, speechId, frameIds } = prompt
    if (typeof question !== 'string' || !question.trim()) continue
    if (ingredient && question === `How much ${ingredient} did you use?` &&
        recipe.ingredients.some(item => item.name === ingredient)) continue

    const ids = [speechId, ...(frameIds ?? []), ...(prompt.evidenceIds ?? [])].filter(Boolean)
    const matches = recipe.steps.filter(step => {
      if (stepId != null) return step.id === stepId
      if (Number.isInteger(stepNumber)) return step.number === stepNumber
      if (step.uncertainties?.includes(question)) return true
      if (speechId && !step.evidenceIds?.includes(speechId)) return false
      return ids.some(id => step.evidenceIds?.includes(id))
    })
    if (matches.length !== 1) continue
    const [step] = matches
    if (!byStep.has(step)) byStep.set(step, [])
    const questions = byStep.get(step)
    if (!questions.some(item => item.question === question)) questions.push(prompt)
  }
  return byStep
}

function RecipeContent({ recipe, onRestart, videoUrl }) {
  const { changes } = useContext(Corrections)
  const { duration, onSeek } = useContext(Playback)
  const thumbnails = useThumbnails(recipe, videoUrl, duration)
  const [prepared, setPrepared] = useState(new Set())
  useEffect(() => {
    if (!import.meta.env.DEV) return
    window.downloadRecipeJSON = () => downloadRecipe(recipe, Object.values(changes))
    return () => { delete window.downloadRecipeJSON }
  }, [recipe, changes])
  const entries = Object.values(changes)
  const evidence = new Map(recipe.evidence?.map(ref => [ref.id, ref]))
  const questions = questionsByStep(recipe)
  return (
    <>
      <h2>{recipe.title}</h2>
      <div className="recipe-actions" lang="en">
        <button type="button" onClick={() => window.print()} title="Choose Save as PDF in the print dialog">Save as PDF</button>
        <button type="button" onClick={onRestart}>Start another recipe</button>
      </div>
      {entries.some(entry => entry.editing) && <p className="note screen-only" role="status">
        Confirm edits to include them in your PDF.
      </p>}
      {recipe.coverage === 'segment' && <p className="note">This recipe covers only the part shown in the video.</p>}
      <nav className="recipe-nav screen-only" lang="en" aria-label="Recipe sections">
        <a href="#ingredients">Ingredients</a>
        <a href="#steps">Cooking Steps</a>
      </nav>
      <div className="recipe-columns">
        <section>
          <h3 id="ingredients" tabIndex={-1}>Ingredients <small className="screen-only" role="status">{prepared.size} of {recipe.ingredients.length} ready</small></h3>
          <ul>
            {recipe.ingredients.map(item => (
              <li key={item.name}>
                <label className="prep">
                  <input type="checkbox" checked={prepared.has(item.name)} onChange={event => {
                    const next = new Set(prepared)
                    if (event.target.checked) next.add(item.name)
                    else next.delete(item.name)
                    setPrepared(next)
                  }} />
                  <strong>{item.name}</strong>
                </label>
                {(item.measurements?.length ? item.measurements : [item]).map((value, i) =>
                  <Amount key={i} value={value} item={item}
                    addition={item.measurements?.length > 1 ? i + 1 : null} />)}
                <Sources ids={item.evidenceIds} evidence={evidence}
                  measurements={item.measurements?.length ? item.measurements : [item]} />
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3 id="steps" tabIndex={-1}>Cooking Steps</h3>
          <ol>
            {recipe.steps.map((step, i) => (
              <li key={i}>
                {thumbnails[i].src && <button type="button" className="thumbnail"
                  aria-label={'Watch frame from step ' + (i + 1) + ' at ' + timestamp(startTime(thumbnails[i].frame))}
                  onClick={event => onSeek(startTime(thumbnails[i].frame), event.currentTarget)}>
                  <img src={thumbnails[i].src} alt="" />
                </button>}
                <p className="instruction">{step.instruction}</p>
                <StepAmounts step={step} ingredients={recipe.ingredients} />
                {usefulCue(step, evidence) && <p className="cue"><b>Visual Cue</b> · {step.visualCue}</p>}
                <TimeRange item={step} watch />
                {questions.get(step)?.map(({ type, question, ingredient, speechId, frameIds }) => (
                  <div className="clarify" key={question}>
                    <p>{question}</p>
                    <Confirmation target={type === 'conflict'
                      ? { type, question, speechId, frameIds }
                      : { type, question, ingredient }} />
                  </div>
                ))}
                <Sources ids={step.evidenceIds} evidence={evidence} cue={step.visualCue} />
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  )
}

export default function Recipe({ jobId, duration, onSeek, onRestart, videoUrl }) {
  const [recipe, setRecipe] = useState(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
    getRecipe(jobId, signal).then(data => {
      if (!controller.signal.aborted) setRecipe(data)
    }).catch(() => {
      if (!controller.signal.aborted) setFailed(true)
    })
    return () => controller.abort()
  }, [jobId, attempt])

  return (
    <article className="recipe" aria-label="Recipe">
      {failed ? (
        <div role="alert">
          Could not load the recipe.{' '}
          <button type="button" onClick={() => {
            setFailed(false)
            setAttempt(attempt + 1)
          }}>Try again</button>
        </div>
      ) : recipe ? (
        <Playback.Provider value={{ duration, onSeek }}>
          <RecipeContent recipe={recipe} onRestart={onRestart} videoUrl={videoUrl} />
        </Playback.Provider>
      ) : <p role="status">Loading recipe…</p>}
    </article>
  )
}
