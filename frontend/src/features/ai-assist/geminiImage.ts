const MB5 = 5 * 1024 * 1024
const formats = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
])

export function imageFile(blob: Blob): File {
  const mime = blob.type.split(';')[0].toLowerCase()
  const extension = formats.get(mime)
  if (!extension || blob.size === 0 || blob.size > MB5) {
    throw Error('Choose a PNG, JPEG or WebP image up to 5 MB.')
  }
  return new File([blob], 'gemini-image.' + extension, { type: mime })
}

// Browser-only. Never forward a pasted link or Google credentials to Flash Go's
// backend. Reject chat/share pages, redirects and non-Google image hosts.
export async function fetchGeminiImage(raw: string): Promise<File> {
  let url: URL
  try {
    url = new URL(raw.trim())
  } catch {
    throw Error('Paste the full HTTPS image link, or paste the image itself.')
  }
  if (
    url.origin !== 'https://lh3.googleusercontent.com' ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname === '/'
  ) {
    throw Error(
      'Use a direct Google image link, not a Gemini chat or share link. You can also paste the image or upload it.',
    )
  }
  try {
    const response = await fetch(url, {
      mode: 'cors',
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      signal: AbortSignal.timeout(12000),
    })
    const mime = response.headers.get('Content-Type')?.split(';')[0].toLowerCase() || ''
    if (
      !response.ok ||
      !formats.has(mime) ||
      Number(response.headers.get('Content-Length')) > MB5 ||
      !response.body
    ) {
      throw Error('Invalid response')
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    try {
      while (true) {
        const part = await reader.read()
        if (part.done) break
        size += part.value.byteLength
        if (size > MB5) throw Error('Image is too large')
        chunks.push(new Uint8Array(part.value))
      }
    } finally {
      await reader.cancel().catch(() => undefined)
    }
    return imageFile(new Blob(chunks, { type: mime }))
  } catch {
    throw Error(
      'This link cannot provide a readable image up to 5 MB. In Gemini, copy the image itself or download it, then paste or upload it here.',
    )
  }
}

export function imageCropBounds(width: number, height: number, x: number, y: number, zoom: number) {
  const cropWidth = Math.max(1, Math.round((width * 100) / zoom))
  const cropHeight = Math.max(1, Math.round((height * 100) / zoom))
  return {
    left: Math.round(((width - cropWidth) * x) / 100),
    top: Math.round(((height - cropHeight) * y) / 100),
    width: cropWidth,
    height: cropHeight,
  }
}

export async function cropGeminiImage(
  file: File,
  bounds: ReturnType<typeof imageCropBounds>,
): Promise<File> {
  const image = await createImageBitmap(file)
  try {
    const { left, top, width, height } = bounds
    if (width === image.width && height === image.height) return file
    const scale = Math.min(1, 2048 / Math.max(width, height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('This browser could not crop the image.')
    ctx.drawImage(image, left, top, width, height, 0, 0, canvas.width, canvas.height)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.92))
    if (!blob) throw Error('Could not finish cropping the image.')
    return imageFile(blob)
  } finally {
    image.close()
  }
}
