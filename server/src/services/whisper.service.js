import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'

const server = resolve(import.meta.dirname, '../..')
const run = promisify(execFile)

async function requireFile(path, label) {
  if (!path || !(await stat(path).catch(() => null))?.isFile()) {
    throw new Error(`Missing or inaccessible file for ${label}`)
  }
  return path
}

async function execute(name, executable, args, timeout) {
  try {
    await run(executable, args, { timeout, windowsHide: true })
  } catch (error) {
    if (error.killed) throw new Error(`${name} timed out`)
    if (error.code === 'ENOENT') throw new Error(`${name} executable not found`)
    if (name === 'FFmpeg' && /matches no streams|matches no stream/i.test(error.stderr)) {
      throw new Error('The video has no audio stream')
    }
    throw new Error(`${name} failed (exit code ${error.code ?? 'unknown'})`)
  }
}

async function hindiPrompt(cli) {
  const text = 'यह हिंदी में बातचीत है।'
  if (process.platform !== 'win32') return text

  // Some Windows builds read narrow argv. Verify the UTF-8 bytes via CLI help.
  const encoded = new TextDecoder('windows-1252').decode(Buffer.from(text))
  for (const candidate of [text, encoded]) {
    const { stderr, stdout } = await run(cli, ['--prompt', candidate, '-h'], {
      timeout: 5000, windowsHide: true,
    })
    if ((stderr + stdout).includes(text)) return candidate
  }
  throw new Error('Whisper CLI could not receive the Hindi prompt as UTF-8')
}

async function transcribeWithWhisper(wav, directory, usePrompt) {
  const { WHISPER_CLI_PATH, WHISPER_MODEL_PATH } = process.env
  const cli = await requireFile(resolve(server, WHISPER_CLI_PATH || ''), 'WHISPER_CLI_PATH')
  const model = await requireFile(resolve(server, WHISPER_MODEL_PATH || ''), 'WHISPER_MODEL_PATH')
  const output = join(directory, 'transcript')
  await execute('Whisper', cli, [
    '-m', model, '-f', wav, '-l', 'hi', '-ng', '-t', '4', '-oj', '-of', output,
    ...(usePrompt ? ['--prompt', await hindiPrompt(cli)] : []),
  ], 300_000)

  try {
    const { transcription } = JSON.parse(await readFile(output + '.json', 'utf8'))
    if (!Array.isArray(transcription)) throw new Error()
    const segments = transcription.map(({ offsets, text }) => {
      const { from, to } = offsets
      if (!Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to < from ||
          typeof text !== 'string') throw new Error()
      return { startMs: from, endMs: to, text: text.trim() }
    })
    return { language: 'hi', segments }
  } catch {
    throw new Error('Whisper did not produce valid timestamped JSON')
  }
}

export async function transcribeWhisper(path, usePrompt = false) {
  const input = await requireFile(resolve(path), 'input video')
  const directory = await mkdtemp(join(tmpdir(), 'andaaz-transcribe-'))
  try {
    const wav = join(directory, 'audio.wav')
    await execute('FFmpeg', 'ffmpeg', [
      '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', 'file',
      '-f', 'mov', '-i', input, '-map', '0:a:0', '-vn', '-ac', '1',
      '-ar', '16000', '-c:a', 'pcm_s16le', wav,
    ], 60_000)
    return await transcribeWithWhisper(wav, directory, usePrompt)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 3 })
  }
}
