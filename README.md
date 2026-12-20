# 🍲 Andaaz Se

**Turn a Hindi cooking video into a recipe you can check against the original recording.**

Family recipes often pass from one cook to another *andaaz se* — by feel. A cook might say “a little” while adding an ingredient, or move on when the mixture looks right. A written recipe can lose those cues, and a video makes it hard to find the exact moment again.

Andaaz Se pairs spoken instructions with observations from video frames. It produces a draft with an ingredient checklist and numbered steps. You can jump back to the source, check uncertain amounts and save a corrected copy.

## 🎬 How to use it

1. Choose a cooking MP4 with clear Hindi narration, preview it and confirm you have permission to share it.
2. Follow the processing stages while the app transcribes speech, analyzes frames and generates the recipe.
3. Review the English instructions alongside original ingredient names, speech excerpts and available thumbnails. Select **Watch moment** to replay a step.
4. Confirm or correct quantities, including separate additions of the same ingredient. Choose **Save as PDF**, then select the PDF option in your browser’s print dialog.

## 🧩 Architecture

The React client and Express server run locally. The server calls Amazon S3 and Gemini over the network.

```mermaid
flowchart TD
    UI["React + Vite"] -->|MP4 upload| API["Express + Multer"]
    API -->|Inspect media| Probe["FFprobe"]
    Probe -->|Validated MP4| S3[("Private Amazon S3 bucket")]
    S3 -->|Upload acknowledged| Job["In-memory job"]
    Job -->|Local temporary file| FF["FFmpeg"]
    FF -->|Audio| Speech["Gemini Hindi transcription"]
    FF -->|Sampled frames| Vision["Gemini visual analysis"]
    Speech --> Align["Align evidence by timestamp"]
    Vision --> Align
    Align --> Agent["Strands Agent using Gemini"]
    Agent --> Check["Validate citations and extract measurements"]
    Check -->|Recipe JSON| S3
    Check -->|After successful save| Ready["Completed job in memory"]
    UI -->|Poll status and fetch recipe| API
    API -->|Read completed result| Ready
```

- **Frontend** — React and Vite provide the video preview, progress display, evidence review and print layout.
- **Backend** — Node.js, Express and Multer handle uploads and jobs. FFprobe checks media metadata. FFmpeg extracts audio and samples frames locally.
- **Gemini** transcribes audible Hindi into timestamped Devanagari text and analyzes selected frames. The same configured model powers recipe generation.
- **Strands Agents** runs a tool-free recipe agent. It receives aligned evidence and must cite source IDs for ingredients and steps. The server uses Zod and application checks to validate the draft, extracts measurements from speech and allows one repair attempt if validation fails.
- **Amazon S3** stores the input at `jobs/<jobId>/input.mp4` before the API accepts the job. The server writes `jobs/<jobId>/recipe.json` before marking it complete. Both writes use the AWS SDK for JavaScript with an overwrite guard.

### Why Gemini?

Account-access restrictions prevented me from using Amazon Transcribe for speech recognition and Amazon Bedrock for model inference during the hackathon. Gemini replaced both in the default workflow. Amazon S3 remains the storage service. The Bedrock and Transcribe smoke scripts are separate from the running application.

## 🛠️ Local setup

### Prerequisites

- Node.js 22.12+ or Node.js 24, npm and Git.
- FFmpeg and FFprobe on your `PATH`. Check with `ffmpeg -version` and `ffprobe -version`.
- A Gemini API key and access to a model supporting audio, images and streamed structured JSON output.
- An existing private S3 bucket and a local AWS profile with `s3:PutObject` permission under the bucket’s `jobs/*` prefix.

### Install

Run these commands in PowerShell. Keep subsequent terminals at the repository root.

```powershell
git clone https://github.com/Tanveer565/andaaz-se.git
cd andaaz-se
npm ci --prefix server
npm ci --prefix server/scripts/recipe
npm ci --prefix client
Copy-Item server/.env.example server/.env -NoClobber
```

The recipe package has its own lockfile because the Strands Google provider uses Google GenAI 2.x while the main server uses 3.x.

### Configure the server

Edit [server/.env.example](server/.env.example)’s local copy, `server/.env`. Keep credentials out of Git and the frontend.

| Variable | Value |
| --- | --- |
| `GEMINI_API_KEY` | Your private Gemini API key |
| `GEMINI_MODEL` | An accessible model ID meeting the requirements above |
| `TRANSCRIPTION_PROVIDER` | Keep `gemini` for the default workflow |
| `VISUAL_INTERVAL_SECONDS` | Keep `2` to sample every two seconds |
| `AWS_REGION` | Region of your S3 bucket |
| `AWS_PROFILE` | Name of your authenticated local AWS profile |
| `S3_BUCKET` | Private bucket name without the `s3://` prefix |

The server and Vite proxy use port 3000. Changing `PORT` in the template alone has no effect. The `BEDROCK_*` and `WHISPER_*` settings are unnecessary for the default workflow. Optional local Whisper transcription still requires Gemini for visuals and recipe generation.

### Run

In the first terminal, start Express.

```powershell
npm --prefix server start
```

In a second terminal, start Vite.

```powershell
npm --prefix client run dev
```

Open the URL printed by Vite, normally [localhost:5173](http://localhost:5173). Vite forwards `/api` requests to Express. Check [localhost:3000/api/health](http://localhost:3000/api/health) to verify that the server responds.

### Test and build

```powershell
npm --prefix server test
npm --prefix client run build
```

The backend regression suite uses test doubles for cloud calls. The frontend command creates a production build. To check the interface manually, follow the upload and review steps above. **A real upload sends data to cloud services and may incur charges.**

## 🔌 HTTP API

| Method and path | Behavior |
| --- | --- |
| `GET /api/health` | Returns server health |
| `POST /api/jobs` | Accepts one multipart file named `video` and returns HTTP 202 with the job ID and status after storage succeeds |
| `GET /api/jobs/:id` | Returns job status, stage and any processing error |
| `GET /api/jobs/:id/recipe` | Returns the completed recipe, 409 if unavailable or 404 for an unknown job |

## 🔒 Limitations and privacy

- One MP4 at a time, up to **50 MiB and 120 seconds**. An audio stream is required. The default transcription workflow targets Hindi.
- Brief actions can fall between sampled frames. Speech recognition and visual interpretation can be wrong. Check the source before relying on a quantity or instruction.
- Jobs live in server memory. Restarting Express loses job access through the API. Browser corrections appear in the printout and do not update the S3 recipe.
- Only upload recordings you have permission to share. Gemini receives extracted audio, frames and recipe evidence. S3 objects can remain after processing or failure. Manage retention in your bucket.
- This is a local hackathon application. The upload API has no user authentication. Keep it off the public internet.

## 🙏 Credits

**[Tanveer](https://github.com/Tanveer565)** — solo developer of Andaaz Se.

**AI coding assistance** — OpenAI Codex assisted with implementation, debugging, regression checks and documentation.

**Acknowledgements** — Built with React, Vite, Node.js, Express, Multer, dotenv, Zod, FFmpeg and FFprobe, the AWS SDK for JavaScript, Amazon S3, Google GenAI and Strands Agents. Dependency versions are recorded in the [client](client/package-lock.json), [server](server/package-lock.json) and [recipe](server/scripts/recipe/package-lock.json) lockfiles.
