import { geminiConfig, transcribe, validateTranscript } from './gemini.service.js'
import { transcribeWhisper } from './whisper.service.js'

export async function transcribeVideo(path, metadata, options = {}) {
  const provider = options.provider ?? process.env.TRANSCRIPTION_PROVIDER?.trim() ?? 'gemini'
  if (!metadata.hasAudio) throw new Error('The video has no audio stream')
  if (provider === 'whisper') {
    const result = await transcribeWhisper(path)
    return validateTranscript(result, Math.round(metadata.duration * 1000), { requireDevanagari: false })
  }
  if (provider !== 'gemini') throw new Error('Unknown transcription provider')
  const { client, model } = options.gemini ?? geminiConfig()
  return transcribe(client, model, path, undefined, metadata)
}
