import { alignEvidence } from '../../scripts/recipe/evidence.js'
import { createAgent, generateRecipe } from '../../scripts/recipe/agent.js'

export async function generateJobRecipe(job, config) {
  const input = alignEvidence(job.transcript, job.visualEvidence, Math.ceil(job.videoMetadata.duration * 1000))
  // Each job gets a fresh conversation, including any single validation repair.
  const agent = createAgent(config ?? {
    apiKey: process.env.GEMINI_API_KEY?.trim(),
    modelId: process.env.GEMINI_MODEL?.trim(),
  })
  return generateRecipe(agent, input)
}
