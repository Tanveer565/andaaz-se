import { useEffect, useRef, useState } from 'react'
import { uploadVideo } from '../api.js'
import ProcessingStatus from './ProcessingStatus.jsx'
import Recipe from './Recipe.jsx'
import { Corrections } from './Confirmation.jsx'

const MiB = 1024 * 1024

function fileError(files) {
  if (files.length !== 1) return 'Choose one video at a time.'
  const file = files[0]
  if (file.type !== 'video/mp4') return 'Choose an MP4 video.'
  if (!file.size) return 'This file is empty. Choose another video.'
  if (file.size > 50 * MiB) return 'Choose a video no larger than 50 MiB.'
  return ''
}

export default function UploadForm() {
  const picker = useRef(null)
  const drop = useRef(null)
  const player = useRef(null)
  const [returnTarget, setReturnTarget] = useState(null)
  const [seekError, setSeekError] = useState('')
  const submitting = useRef(false)
  const [selection, setSelection] = useState(null)
  const [duration, setDuration] = useState(null)
  const [consent, setConsent] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [jobId, setJobId] = useState('')
  const [outcome, setOutcome] = useState(null)
  const [changes, setChanges] = useState({})
  const busy = uploading || (Boolean(jobId) && !outcome)

  useEffect(() => {
    if (selection) return () => URL.revokeObjectURL(selection.url)
  }, [selection])

  function reset(message = '') {
    if (Object.keys(changes).length &&
        !window.confirm('Discard your corrections, answers and drafts? You can save a PDF first to keep confirmed changes.')) {
      return false
    }
    setChanges({})
    setReturnTarget(null)
    setSeekError('')
    setSelection(null)
    setDuration(null)
    setConsent(false)
    setError(message)
    setJobId('')
    setOutcome(null)
    return true
  }

  function seek(seconds, trigger) {
    const video = player.current
    setReturnTarget(trigger)
    try {
      if (!video || video.error || !Number.isFinite(video.duration) ||
          !Number.isFinite(seconds) || seconds < 0 || seconds >= video.duration) {
        throw new Error('Unavailable timestamp')
      }
      video.currentTime = seconds
      setSeekError('')
    } catch {
      setSeekError('This video moment is unavailable.')
    }
    video?.focus({ preventScroll: true })
    video?.scrollIntoView({ block: 'center' })
  }

  function select(files) {
    if (busy || submitting.current || !files.length) return
    const message = fileError(files)
    if (message) return reset(message)
    if (!reset()) return
    setSelection({ file: files[0], url: URL.createObjectURL(files[0]) })
  }

  function readMetadata({ currentTarget: video }) {
    if (busy || jobId) return
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) {
      return reset('This file has no playable video. Choose another MP4.')
    }
    if (video.duration > 120) return reset('Choose a video no longer than 120 seconds.')
    setDuration(video.duration)
  }

  async function submit(event) {
    event.preventDefault()
    if (submitting.current || jobId || !selection || !duration || !consent) return
    submitting.current = true
    setUploading(true)
    setError('')
    try {
      setJobId(await uploadVideo(selection.file))
    } catch (err) {
      setError(err.message)
    } finally {
      submitting.current = false
      setUploading(false)
    }
  }

  return (
    <>
    <form onSubmit={submit} aria-labelledby="upload-title"
      onDragOver={event => {
        event.preventDefault()
        if (!busy) setDragging(true)
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false)
      }}
      onDrop={event => {
        event.preventDefault()
        setDragging(false)
        select(event.dataTransfer.files)
      }}>
      <h2 id="upload-title">{outcome === 'completed' ? 'Your video' : 'Upload a cooking video'}</h2>
      <p className="limits">MP4 only · Up to 50 MiB · 2 minutes max</p>
      <input ref={picker} hidden type="file" accept="video/mp4,.mp4" disabled={busy}
        onChange={event => {
          select(event.target.files)
          event.target.value = ''
        }} />
      <div className={dragging ? 'media dragging' : 'media'}>
        {selection ? (
          <>
            <video ref={player} key={selection.url} controls playsInline preload="metadata"
              src={selection.url} aria-label="Selected video preview" onLoadedMetadata={readMetadata}
              onError={() => {
                if (!busy && !jobId) reset('Cannot preview this video. Choose a playable MP4.')
              }} />
            {seekError && <p className="error" role="alert">{seekError}</p>}
            {returnTarget && <button className="back-to-recipe" type="button" onClick={() => {
              returnTarget.focus({ preventScroll: true })
              returnTarget.scrollIntoView({ block: 'center' })
            }}>Back to recipe ↓</button>}
            <strong className="filename">{selection.file.name}</strong>
            <div className="details">
              <span>{(selection.file.size / MiB).toFixed(2)} MiB · {duration ? `${duration.toFixed(1)} s` : 'Reading duration…'}</span>
              <button type="button" disabled={busy} onClick={() => picker.current.click()}>Replace</button>
              <button type="button" disabled={busy} onClick={() => reset()}>Remove</button>
            </div>
          </>
        ) : (
          <button ref={drop} className="drop" type="button" onClick={() => picker.current.click()}>
            <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 16V3m-5 5 5-5 5 5M4 14v5q0 2 2 2h12q2 0 2-2v-5"/>
            </svg>
            <strong>{dragging ? 'Drop your video here' : 'Drag & drop your video here'}</strong>
            <span>or <u>choose a file</u></span>
          </button>
        )}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {jobId ? (
        <ProcessingStatus jobId={jobId} onEnd={setOutcome} />
      ) : (
        <>
          <label>
            <input type="checkbox" required checked={consent} disabled={busy || !selection}
              onChange={event => setConsent(event.target.checked)} />
            I have permission from everyone recorded to upload this video for recipe generation.
          </label>
          <button className="submit" disabled={busy || !duration || !consent} type="submit">
            {busy ? 'Uploading…' : 'Upload video'} <span aria-hidden="true">→</span>
          </button>
        </>
      )}
    </form>
    {outcome === 'completed' &&
      <Corrections.Provider value={{ changes, setChanges }}>
        <Recipe key={jobId} jobId={jobId} duration={duration} videoUrl={selection.url} onSeek={seek}
          onRestart={() => {
            if (reset()) requestAnimationFrame(() => drop.current?.focus())
          }} />
      </Corrections.Provider>}
    </>
  )
}
