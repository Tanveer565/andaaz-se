import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

export class VideoError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

export async function inspectVideo(path, { probe = run, timeout = 10000 } = {}) {
  let metadata
  try {
    const { stdout, stderr } = await probe('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', 'mov',
      '-show_error', '-of', 'json', '-count_packets',
      '-show_entries', 'format=format_name,duration:format_tags=major_brand:' +
        'stream=codec_type,codec_name,width,height,nb_read_packets:stream_disposition=attached_pic,timed_thumbnails,still_image',
      '-i', path,
    ], { timeout, windowsHide: true })
    metadata = JSON.parse(stdout)
    if (stderr.trim()) throw new VideoError(400, 'Corrupt video data')
  } catch (error) {
    if (error instanceof VideoError) throw error
    if (error.killed && error.signal) {
      throw new VideoError(503, 'Video inspection timed out')
    }
    if (error.code === 1 && error.stdout) {
      let report
      try {
        report = JSON.parse(error.stdout)
      } catch {
        // Incomplete probe output is an execution failure.
      }
      if (report?.error) throw new VideoError(400, 'Unreadable video file')
    }
    throw new VideoError(503, 'Video inspection unavailable')
  }

  const { format, streams } = metadata ?? {}
  if (!format || !Array.isArray(streams)) {
    throw new VideoError(503, 'Invalid video inspection response')
  }
  // FFprobe shares one demuxer across MP4, QuickTime and 3GP.
  const brand = format.tags?.major_brand?.trim()
  if (!format.format_name?.split(',').includes('mp4') ||
      !/^(isom|iso[2-9]|mp4[12]|avc1|M4V|dash|MSNV|F4V)$/.test(brand)) {
    throw new VideoError(415, 'Expected an MP4 container')
  }
  const video = streams.find(stream =>
    stream.codec_type === 'video' && stream.codec_name && stream.codec_name !== 'unknown' &&
    !stream.disposition?.attached_pic && !stream.disposition?.timed_thumbnails &&
    !stream.disposition?.still_image && Number(stream.nb_read_packets) > 0 &&
    stream.width > 0 && stream.height > 0)
  if (!video) throw new VideoError(415, 'MP4 must contain a video stream')

  const duration = Number(format.duration)
  if (!Number.isFinite(duration) || duration <= 0 || duration > 120) {
    throw new VideoError(400, 'Video duration must be positive and at most 120 seconds')
  }
  return {
    duration, width: video.width, height: video.height,
    hasAudio: streams.some(stream => stream.codec_type === 'audio'),
  }
}
