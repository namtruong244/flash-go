import { api, mediaUrl } from '../api/client'
import type { Media } from '../api/models'
export const accept = {
  image: 'image/png,image/jpeg,image/webp,image/gif',
  audio: 'audio/mpeg,audio/wav,audio/ogg,audio/webm,audio/mp4',
}
export async function upload(
  kind: 'image' | 'audio',
  file: File,
  source: 'upload' | 'mic_record' = 'upload',
) {
  const mimeType = file.type.split(';')[0]
  if (!accept[kind].split(',').includes(mimeType)) throw Error('Choose a supported ' + kind + ' file.')
  if (file.size > 5242880 || file.size === 0) throw Error('Choose a non-empty file up to 5 MB.')
  const { mediaId, uploadUrl } = await api<{ mediaId: string; uploadUrl: string }>(
    '/media/presign',
    'POST',
    { kind, mimeType, filename: file.name, sizeBytes: file.size, source },
  )
  const url = mediaUrl(uploadUrl)
  if (!url) throw Error('Invalid destination for upload.')
  const r = await fetch(url, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: file,
    credentials: 'omit',
  })
  if (!r.ok) throw Error('Upload failed. Check your file and try again.')
  return api<Media>('/media/' + mediaId + '/complete', 'POST', {})
}
