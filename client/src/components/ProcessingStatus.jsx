import { useEffect, useState } from 'react'
import { getJob } from '../api.js'

const stages = [
  ['awaiting_transcription', 'Queued'],
  ['transcribing', 'Transcribing speech'],
  ['analyzing_visuals', 'Analyzing visuals'],
  ['generating_recipe', 'Generating recipe'],
  ['saving_recipe', 'Saving recipe'],
]

function stageIndex({ status, stage }) {
  if (status === 'completed' && stage === 'done') return stages.length
  const index = stages.findIndex(([key]) => key === stage)
  if (index >= 0 && (status === 'failed' ||
    status === (index === 0 ? 'queued' : 'processing'))) return index
  throw new Error('Unexpected processing stage')
}

export default function ProcessingStatus({ jobId, onEnd }) {
  const [job, setJob] = useState({ status: 'queued', stage: 'awaiting_transcription' })
  const [retrying, setRetrying] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    let timer

    async function poll() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])
        const next = await getJob(jobId, signal)
        if (controller.signal.aborted) return
        if (next) stageIndex(next)
        setJob(next)
        setRetrying(false)
        if (!next || next.status === 'completed' || next.status === 'failed') {
          onEnd(next?.status ?? 'missing')
          return
        }
      } catch {
        if (controller.signal.aborted) return
        setRetrying(true)
      }
      timer = setTimeout(poll, 2000)
    }

    poll()
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [jobId, onEnd])

  if (!job) return <p role="alert" className="error">Job not found. Please select your video again.</p>

  const current = stageIndex(job)
  const failed = job.status === 'failed'
  const completed = job.status === 'completed'
  const message = {
    'Video has no audio stream': 'The video has no audio stream.',
    'Transcription failed': 'Could not transcribe the speech.',
    'Visual analysis failed': 'Could not analyze the video.',
    'Recipe storage failed': 'Could not save the recipe.',
    'Job cancelled': 'Request cancelled.',
  }[job.error] || 'Could not generate the recipe.'

  return (
    <section className="processing" aria-label="Processing status">
      <strong role="status">{completed ? 'Your recipe is ready.' :
        failed ? 'Processing stopped' : retrying ? 'Last known status' : stages[current][1]}</strong>
      <ol>
        {stages.map(([key, label], index) => {
          const state = index < current ? 'Completed' : index > current ? 'Pending' :
            failed ? 'Failed' : 'Active'
          return (
            <li key={key} data-state={state} aria-current={state === 'Active' ? 'step' : undefined}>
              {label}<span>{state}</span>
            </li>
          )
        })}
      </ol>
      {retrying && <p className="error" role="alert">Unable to refresh status. Retrying automatically…</p>}
      {failed && <p className="error" role="alert">{message} Please select a video again.</p>}
      <small>Job ID: <code>{jobId}</code></small>
    </section>
  )
}
