import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('configured and dedicated transcription commands select the expected provider without fallback', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'andaaz-provider-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const input = join(dir, 'sample.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x24',
    '-f', 'lavfi', '-i', 'anullsrc', '-t', '1', '-c:v', 'mpeg4', '-c:a', 'aac', input])

  // Disable both providers so a wrong selection or fallback produces a different error.
  function check(command, provider, expected) {
    const result = spawnSync(process.execPath, [join(import.meta.dirname, '../scripts', command), input], {
      env: { ...process.env, TRANSCRIPTION_PROVIDER: provider, GEMINI_API_KEY: '',
        WHISPER_CLI_PATH: join(dir, 'missing.exe') },
      encoding: 'utf8', timeout: 15000, windowsHide: true,
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, expected)
    assert.equal(result.stdout, '')
  }
  check('smoke-transcribe.js', 'gemini', /GEMINI_API_KEY/)
  check('smoke-transcribe.js', 'whisper', /WHISPER_CLI_PATH/)
  check('smoke-transcribe.js', 'invalid', /Unknown transcription provider/)
  check('smoke-whisper.js', 'gemini', /WHISPER_CLI_PATH/)
  check('smoke-gemini.js', 'whisper', /GEMINI_API_KEY/)
})
