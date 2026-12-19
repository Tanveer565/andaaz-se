import { randomUUID } from 'node:crypto'
import dotenv from 'dotenv'
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3'

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true })

async function smokeS3() {
  const { AWS_REGION, AWS_PROFILE, S3_BUCKET } = process.env
  if (!AWS_REGION || !AWS_PROFILE || !S3_BUCKET || S3_BUCKET === 'YOUR_PRIVATE_BUCKET') {
    throw new Error('Set AWS_REGION, AWS_PROFILE and S3_BUCKET in server/.env')
  }

  const s3 = new S3Client({ region: AWS_REGION, profile: AWS_PROFILE })
  const Key = `smoke-tests/${randomUUID()}.txt`
  const text = 'Andaaz Se S3 smoke test'
  const upload = await s3.send(new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key,
    Body: text,
    ContentType: 'text/plain',
    IfNoneMatch: '*',
  }))
  console.log('Uploaded', Key)

  // Target the exact upload when the bucket has versioning enabled.
  const object = { Bucket: S3_BUCKET, Key, VersionId: upload.VersionId }
  try {
    const { Body } = await s3.send(new GetObjectCommand(object))
    if (await Body.transformToString() !== text) {
      throw new Error('Downloaded contents did not match')
    }
    console.log('Downloaded and verified contents')
  } finally {
    await s3.send(new DeleteObjectCommand({ ...object, IfMatch: upload.ETag }))
    console.log('Deleted', Key)
  }
}

smokeS3().catch((error) => {
  console.error('S3 smoke test failed:', error.name, error.message)
  process.exitCode = 1
})
