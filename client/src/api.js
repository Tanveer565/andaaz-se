export async function uploadVideo(file) {
  const body = new FormData()
  body.append('video', file)
  let response
  try {
    response = await fetch('/api/jobs', { method: 'POST', body })
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.')
  }
  const data = await response.json().catch(() => null)
  if (response.status !== 202) {
    const messages = {
      413: 'Choose a video no larger than 50 MiB.',
      415: 'Choose a valid MP4 video.',
      429: 'Another video is being processed. Please try again later.',
    }
    throw new Error(messages[response.status] ||
      (response.status === 400 && 'Choose a valid MP4 video up to two minutes long.') ||
      'Upload failed. Please try again.')
  }
  if (typeof data?.jobId !== 'string' || !data.jobId.trim()) {
    throw new Error('The upload was accepted but no job ID was returned.')
  }
  return data.jobId
}

export async function getJob(jobId, signal) {
  const response = await fetch('/api/jobs/' + encodeURIComponent(jobId), {
    signal, cache: 'no-store',
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Status unavailable')
  const job = await response.json()
  if (job?.jobId !== jobId) throw new Error('Unexpected job ID')
  return job
}

export async function getRecipe(jobId, signal) {
  const response = await fetch('/api/jobs/' + encodeURIComponent(jobId) + '/recipe', {
    signal, cache: 'no-store',
  })
  if (!response.ok) throw new Error('Recipe unavailable')
  const recipe = await response.json()
  if (typeof recipe?.title !== 'string' || !recipe.title.trim() ||
      !Array.isArray(recipe.ingredients) || !recipe.ingredients.length ||
      !recipe.ingredients.every(item => typeof item?.name === 'string') ||
      !Array.isArray(recipe.steps) || !recipe.steps.length ||
      !recipe.steps.every(step => typeof step?.instruction === 'string')) {
    throw new Error('Invalid recipe')
  }
  return recipe
}
