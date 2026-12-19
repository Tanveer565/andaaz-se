# M3 recipe generation and job API

Run from the repository root in PowerShell with Node.js 22 or later.
The [Strands Google provider](https://strandsagents.com/docs/user-guide/sdk/model-providers/google/)
in SDK 1.29 uses Google GenAI 2.x. Install its isolated dependencies alongside the
existing server dependencies before starting Express or running any tests.
The transcription and visual pipeline keeps Google GenAI 3.x.

```powershell
cd server
npm.cmd ci
npm.cmd --prefix scripts/recipe ci
npm.cmd test
```

Set `GEMINI_API_KEY` and `GEMINI_MODEL` in `server/.env`. Use a model supporting
streaming JSON schemas. Only use consented recordings. The recipe command sends
the supplied speech and visual observations to Gemini via a tool-free Strands agent.
Live requests can incur charges.

## Hindi transcription

Set `TRANSCRIPTION_PROVIDER=gemini` in `server/.env` for both background jobs
and the standard transcription check. Select `whisper` for local transcription
with `WHISPER_CLI_PATH` and `WHISPER_MODEL_PATH`. Shell variables take precedence.
Restart Express after changing the setting. Gemini failures never switch to Whisper.

From `server`, run one of these checks on a consented video. The first command
uses the configured provider. The other two select a provider explicitly.

```powershell
npm.cmd run smoke:transcribe -- ../test-cooking.mp4
npm.cmd run smoke:gemini -- ../test-cooking.mp4
npm.cmd run smoke:whisper -- ../test-cooking.mp4 --hindi-prompt
```

The standard check validates the MP4 and returns Hindi JSON with `language`
and timestamped `segments` (`startMs`, `endMs`, `text`). Gemini sends extracted
audio to Google and requires Devanagari. Whisper runs locally and can return
other scripts. Its dedicated check accepts the optional `--hindi-prompt` flag.
The dedicated Gemini check also saves raw results under `server/tmp/gemini`.

## Background jobs

Set the existing private bucket and AWS settings in `server/.env`. The profile
needs write access to both `jobs/<id>/input.mp4` and `jobs/<id>/recipe.json`.
Install FFmpeg and FFprobe on PATH. Run `npm.cmd start` in `server`.
Whisper is still optional for speech. Visual analysis and recipe generation use
Gemini with either transcription provider.

- `POST /api/jobs` accepts the multipart field `video`. After S3 upload it returns
  HTTP 202 with `{"jobId":"<uuid>","status":"queued"}`.
- `GET /api/jobs/:id` returns only `jobId`, `status`, `stage` and `error`.
  The stages are `awaiting_transcription`, `transcribing`, `analyzing_visuals`,
  `generating_recipe`, `saving_recipe` and `done`. A failed job keeps its stage
  and a safe error message. Poll every 3–5 seconds until completed or failed.
- `GET /api/jobs/:id/recipe` returns the validated recipe directly on HTTP 200.
  Fields include `title`, `coverage`, `ingredients`, `steps`, `evidence`, `conflicts`,
  `questions` and `limitations`. Evidence includes original speech, so treat
  this response as private. No authentication is provided in this local MVP.
  Known unfinished or failed jobs return 409. Unknown IDs return 404.

Uploads and extracted frames are removed before recipe generation. The job
retains its transcript and observations if generation or saving fails. The API
publishes the recipe only after validation and a successful private S3 write
with a 30-second deadline. The in-memory job index is lost on restart. The API
does not reload previously saved S3 recipes.

## Live run with existing inputs

From `server`, put the validated JSON from the **same clip** in the two paths below.
Use the clip duration in milliseconds, rounded up. This example uses the
70.888333-second `test-cooking.mp4`.

```powershell
npm.cmd run --silent smoke:recipe -- tmp/recipe/transcript.json tmp/recipe/visual.json 70889
```

The first file contains `language: "hi"` and `segments` with `startMs`, `endMs` and
`text`. The second accepts the visual smoke command's `{frameCount, evidence}`
or the job's `visualEvidence` array. Use observations with resolved `timestampMs`.
Raw Gemini frame-ID batches require the visual service's mapping and validation first.
The inputs do not contain a recording ID, so verify their provenance before use.

## Generate matching inputs if needed

These commands also call Gemini. Run them from `server` with FFmpeg and FFprobe
on PATH. Output stays under the ignored `tmp` directory.

```powershell
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
New-Item -ItemType Directory -Force tmp/recipe | Out-Null
npm.cmd run --silent smoke:gemini -- ../test-cooking.mp4 | Set-Content -Encoding utf8 tmp/recipe/transcript.json
if ($LASTEXITCODE) { throw 'Transcription failed' }
npm.cmd run --silent smoke:visual -- ../test-cooking.mp4 --interval 5 | Set-Content -Encoding utf8 tmp/recipe/visual.json
if ($LASTEXITCODE) { throw 'Visual analysis failed' }
npm.cmd run --silent smoke:recipe -- tmp/recipe/transcript.json tmp/recipe/visual.json 70889
```

The command prints validated JSON to stdout and elapsed time to stderr. Each
speech segment gets a `t` ID and each visual observation an `f` ID, including
separate observations at the same time. Frames within five seconds of a
speech segment are suggested as possible matches. Step times span their
cited evidence. The server copies original evidence and cues into the result.

Ingredient names must appear in the cited source language. The server extracts
supported Hindi number words and digits from speech. Each measurement includes
the original phrase and speech ID. Multiple additions stay separate in
`measurements`. Unknown spoon sizes are never converted. Approximate or
conflicting amounts retain a null numeric quantity. Check `conflicts` and
`questions` before using a disputed instruction. The automated conflict check
targets batter and butter and uses nearby visual descriptions and actions.
Review the wording and relevance of every citation against the source clip.
Validation cannot establish the accuracy of the original observations or
prove that every paraphrase is correct.

Each model call allows three attempts for throttling and network errors.
One invalid draft can be repaired once. A 120-second cancellation deadline
covers both invocations, with a 45-second HTTP timeout per attempt.
