import express from 'express'
import jobsRouter from './routes/jobs.routes.js'

const app = express()

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok' })
})

app.use('/api/jobs', jobsRouter)

export default app
