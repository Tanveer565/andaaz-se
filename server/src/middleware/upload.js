import { reserveUpload, releaseUpload } from '../jobs/jobStore.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import multer from 'multer'
import { inspectVideo, VideoError } from '../services/frames.service.js'
import { uploadVideoToS3, VideoStorageError } from '../services/s3.service.js'

class UnsupportedTypeError extends Error {}
const upload = multer({
  storage: multer.diskStorage({
    destination(req, file, done) {
      done(null, req.uploadDirectory)
    },
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 1, fields: 0 },
  fileFilter(req, file, done) {
    if (file.mimetype !== 'video/mp4') return done(new UnsupportedTypeError())
    done(null, true)
  },
})
const receiveVideo = promisify(upload.single('video'))

export async function uploadVideo(req, res, next) {
  const jobId = reserveUpload()
  if (!jobId) return res.status(429).json({ error: 'Another job is active' })
  try {
    await receiveUpload(req, res, next, jobId)
  } finally {
    releaseUpload(jobId)
  }
}

async function receiveUpload(req, res, next, jobId) {
  if (!req.is('multipart/form-data')) {
    return res.status(400).json({ error: 'Use multipart/form-data with a video file' })
  }

  try {
    const root = req.app.locals.uploadRoot ?? tmpdir()
    req.uploadDirectory = await mkdtemp(join(root, 'andaaz-upload-'))
    try {
      await receiveVideo(req, res)
      if (req.file?.size) {
        const videoMetadata = await inspectVideo(req.file.path)
        const s3Key = await uploadVideoToS3(jobId, req.file, req.app.locals.videoStorage)
        req.jobInput = { jobId, s3Key, videoMetadata }
      }
    } finally {
      // Accepted files remain available until the background job finishes.
      if (!req.jobInput) await rm(req.uploadDirectory, { recursive: true, force: true, maxRetries: 3 })
    }
  } catch (error) {
    if (error instanceof VideoStorageError) {
      return res.status(503).json({ error: error.message })
    }
    if (error instanceof VideoError) {
      return res.status(error.status).json({ error: error.message })
    }
    if (error instanceof UnsupportedTypeError) {
      return res.status(415).json({ error: 'Expected an MP4 file (video/mp4)' })
    }
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Video exceeds 50 MB' })
    }
    if (error instanceof multer.MulterError || !error.code) {
      return res.status(400).json({ error: 'Send exactly one file in the video field' })
    }
    return res.status(500).json({ error: 'Could not store or clean up the upload' })
  }

  if (!req.file?.size) {
    return res.status(400).json({ error: 'A non-empty video file is required' })
  }
  next()
}
