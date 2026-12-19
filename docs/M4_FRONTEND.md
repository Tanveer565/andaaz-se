# M4 frontend checkpoint

## Cooking flow

The React and Vite client accepts a single MP4 through a file picker or drag and drop. It previews the local file, checks the 50 MiB and 120-second limits, and requires recording consent. The backend remains responsible for authoritative media validation.

The form sends multipart field `video` to `POST /api/jobs`. After HTTP 202, the client checks `GET /api/jobs/:jobId` immediately and schedules the next check two seconds after each response. It displays actual stages, prevents duplicate uploads and retries transient status failures. Completion, failure, a missing job or unmount ends polling. A completed job triggers `GET /api/jobs/:jobId/recipe`. Failed recipe fetches can be retried without uploading again.

The ingredient checklist precedes the numbered cooking steps. Interface text is English. The client displays generated names, units, instructions, cues and source quotes in their original language. It shows exact amounts on steps only with direct step links. A shared transcript segment alone cannot establish which addition belongs to a step.

## Evidence and corrections

- Watch moment seeks the original preview. Source details expose individual speech and frame times. The client accepts seconds or explicitly named millisecond fields and rejects out-of-range seeks.
- A detached video decoder and canvas capture linked frames sequentially. Repeated timestamps share a cached thumbnail. Missing evidence or failed decoding leaves the instruction usable without a substitute image.
- Each addition has independent numeric or descriptive corrections with edit and undo. Duplicate quantity prompts are handled inline. A distinct question appears beside a step only when it can be matched uniquely. Original questions and uncertainties remain in the recipe data.
- Save as PDF opens the browser print dialog. The print layout includes confirmed values and step questions and hides the player, controls and technical source details. In Vite development, `window.downloadRecipeJSON()` exports original recipe fields plus `userConfirmations`. Drafts are excluded.
- Changing videos or starting over prompts before discarding edits. The browser releases the local video URL and thumbnail resources on reset.

## Verification

Run from the repository root with dependencies installed. The client has no package lint or test script. This checkpoint used standalone Oxlint with the React plugin and local Playwright Core checks in headless Microsoft Edge.

```sh
npm --prefix client run build
oxlint --react-plugin --deny-warnings client/src client/vite.config.js
npm --prefix server test
```

- Vite built 23 modules in 225 ms. Oxlint checked nine files with 127 rules and reported zero diagnostics.
- All 46 backend tests passed with no skips. The first sandbox run blocked loopback connections. The suite passed with local HTTP access enabled.
- Ten browser checks passed covering upload and error recovery, polling, recipe rendering, step links, correction and reset, seeking, thumbnails, failed frame extraction, PDF and developer JSON export. Layout checks included widths from 320 to 1440 pixels.
- Fourteen thumbnail instances across two saved recipes matched linked times in `test-cooking.mp4`. Independent FFmpeg comparisons gave mean absolute RGB differences of 2.17 to 3.78 on a 255-point scale. The revised fixture produced a two-page A4 PDF.

## Limitations

The browser checks used intercepted API responses and local recordings. The temporary harness, recordings and generated files are excluded from Git. A fresh checkout needs equivalent local fixtures and browser tooling to repeat those checks. No live cloud workflow or physical printer was exercised.

Progress, the checklist and corrections are session-local. Reloading loses them. PDF pagination varies by browser. Existing recipes may lack direct step links or visual evidence. Unlinked questions stay in the source data. Generated content may mix languages until the backend supplies consistent Hindi output.
