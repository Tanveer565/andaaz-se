import { open } from 'node:fs/promises'
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import dotenv from 'dotenv'

dotenv.config({ path: new URL('../../.env', import.meta.url), quiet: true })

export class VideoStorageError extends Error {}

let client

function resolveStorage(storage) {
  const bucket = storage.bucket ?? process.env.S3_BUCKET
  if (!bucket || bucket === 'YOUR_PRIVATE_BUCKET') throw new Error('Missing bucket')
  if (!storage.client) {
    const { AWS_REGION, AWS_PROFILE } = process.env
    if (!AWS_REGION) throw new Error('Missing region')
    client ??= new S3Client({ region: AWS_REGION, profile: AWS_PROFILE })
  }
  return { bucket, s3: storage.client ?? client }
}

export async function saveRecipe(jobId, recipe, storage = {}) {
  const { bucket, s3 } = resolveStorage(storage)
  await s3.send(new PutObjectCommand({
    Bucket: bucket,
    Key: `jobs/${jobId}/recipe.json`,
    Body: JSON.stringify(recipe),
    ContentType: 'application/json',
    IfNoneMatch: '*',
  }), { abortSignal: AbortSignal.timeout(30_000) })
}

export async function uploadVideoToS3(jobId, file, storage = {}) {
  const key = `jobs/${jobId}/input.mp4`
  try {
    const { bucket, s3 } = resolveStorage(storage)

    const handle = await open(file.path, 'r')
    const body = handle.createReadStream()
    try {
      await s3.send(new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: body,
        ContentLength: file.size,
        ContentType: 'video/mp4',
        IfNoneMatch: '*',
      }))
    } finally {
      body.destroy()
      await handle.close()
    }
    return key
  } catch {
    throw new VideoStorageError('Could not store the video')
  }
}
