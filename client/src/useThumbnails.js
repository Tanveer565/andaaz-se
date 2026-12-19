import { useEffect, useMemo, useState } from 'react'

export function startTime(item) {
  const ms = item?.timestampMs ?? item?.startMs
  return item?.startSeconds ?? (Number.isFinite(ms) ? ms / 1000 : null)
}

function chooseFrame(step, evidence, duration) {
  const priority = { condition_change: 4, action: 3, ingredient: 2, gesture: 1 }
  const frames = (step.evidenceIds ?? []).map(id => evidence.get(id)).filter(ref => {
    const time = startTime(ref)
    return ref?.type === 'frame' && Number.isFinite(time) && time >= 0 && time < duration
  })
  const score = ref => step.visualCue && ref.description === step.visualCue
    ? 5 : priority[ref.category] ?? 0
  return frames.sort((a, b) => score(b) - score(a))[0]
}

// One detached decoder per recipe. Each seek starts only after the previous draw.
export default function useThumbnails(recipe, url, duration) {
  const frames = useMemo(() => {
    const evidence = new Map(recipe.evidence?.map(ref => [ref.id, ref]))
    return recipe.steps.map(step => chooseFrame(step, evidence, duration))
  }, [recipe, duration])
  const [images, setImages] = useState(new Map())

  useEffect(() => {
    const queue = [...new Set(frames.filter(Boolean).map(startTime))]
    if (!queue.length || !url) return

    const video = document.createElement('video')
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d')
    if (!context) return
    let timer
    let stopped = false

    function release() {
      if (stopped) return
      stopped = true
      clearTimeout(timer)
      video.onloadedmetadata = video.onseeked = video.onerror = null
      video.removeAttribute('src')
      video.load()
      canvas.width = canvas.height = 0
    }

    function next() {
      clearTimeout(timer)
      if (!queue.length) return release()
      timer = setTimeout(release, 10000)
      try {
        video.currentTime = queue[0]
      } catch {
        release()
      }
    }

    video.onseeked = () => {
      const time = queue.shift()
      if (video.readyState >= 2 && Math.abs(video.currentTime - time) < 0.001) {
        try {
          context.drawImage(video, 0, 0, canvas.width, canvas.height)
          const image = canvas.toDataURL('image/jpeg', 0.87)
          setImages(previous => new Map(previous).set(time, image))
        } catch {
          // Keep the instruction and video link if this frame cannot be drawn.
        }
      }
      next()
    }
    video.onloadedmetadata = () => {
      const scale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight))
      canvas.width = Math.round(video.videoWidth * scale)
      canvas.height = Math.round(video.videoHeight * scale)
      next()
    }
    video.onerror = release
    video.muted = true
    video.playsInline = true
    video.preload = 'auto'
    timer = setTimeout(release, 10000)
    video.src = url
    return release
  }, [frames, url])

  return frames.map(frame => ({ frame, src: images.get(startTime(frame)) }))
}
