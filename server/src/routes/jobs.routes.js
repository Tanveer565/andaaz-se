import { Router } from 'express'
import { createJob, getJob } from '../controllers/jobs.controller.js'
import { uploadVideo } from '../middleware/upload.js'

const router = Router()
router.post('/', uploadVideo, createJob)
router.get('/:id', getJob)

export default router
