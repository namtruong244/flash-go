import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import './assist.css'
import { Btn, Label, Modal, Problem, useAction } from '../../design-system'
import { Range } from '../../design-system/controls'
import { upload } from '../../lib/upload'
import type { Media } from '../../api/models'
import { GeminiImageTools } from './GeminiImageTools'
import { cropGeminiImage, imageCropBounds } from './geminiImage'

export type SearchProps = {
  word: string
  example: string
  meaning: string
  close: () => void
} & (
  { save: (asset: Media) => void; saveFile?: never } | { saveFile: (file: File) => void; save?: never }
)

type Source = { file: File; width: number; height: number }
type Preview = { source: Source; key: string; file: File; url: string }

export function ImageSearchPanel({ word, example, meaning, save, saveFile, close }: SearchProps) {
  const [source, setSource] = useState<Source>()
  const [sourceUrl, setSourceUrl] = useState('')
  const [preview, setPreview] = useState<Preview>()
  const [cropError, setCropError] = useState('')
  const [zoom, setZoom] = useState(100)
  const [x, setX] = useState(50)
  const [y, setY] = useState(50)
  const a = useAction()
  const key = [zoom, x, y].join(':')
  const prepared = preview?.source === source && preview?.key === key ? preview : undefined
  const crop = source && imageCropBounds(source.width, source.height, x, y, zoom)

  useEffect(() => {
    if (!source) return
    const url = URL.createObjectURL(source.file)
    setSourceUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [source])

  useEffect(() => {
    if (!source) return
    let cancelled = false
    let objectUrl = ''
    setCropError('')
    const timer = window.setTimeout(
      async () => {
        try {
          const bounds = imageCropBounds(source.width, source.height, x, y, zoom)
          const file = await cropGeminiImage(source.file, bounds)
          if (cancelled) return
          objectUrl = URL.createObjectURL(file)
          setPreview({ source, key, file, url: objectUrl })
        } catch {
          if (!cancelled) setCropError('Could not crop this image. Try another image or reset the crop.')
        }
      },
      zoom === 100 ? 0 : 75,
    )
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [key, source, x, y, zoom])

  function reset() {
    setZoom(100)
    setX(50)
    setY(50)
  }

  return (
    <Modal title="Add image" wide onClose={close}>
      <div className="stack assist image-assist">
        <GeminiImageTools
          word={word}
          example={example}
          meaning={meaning}
          disabled={a.busy}
          onImport={(file, dimensions) => {
            a.setError('')
            setSource({ file, ...dimensions })
            reset()
          }}
        />
        {source && crop && (
          <>
            <div className="crop-comparison">
              <section className="paper crop-surface">
                <h3>Crop selection</h3>
                <div
                  className="crop-source"
                  style={{
                    width: `min(100%, ${Math.min(400, (300 * source.width) / source.height)}px)`,
                  }}
                >
                  <img src={sourceUrl || undefined} alt="Original image" />
                  <span
                    aria-hidden="true"
                    className="crop-outline"
                    style={{
                      left: (crop.left / source.width) * 100 + '%',
                      top: (crop.top / source.height) * 100 + '%',
                      width: (crop.width / source.width) * 100 + '%',
                      height: (crop.height / source.height) * 100 + '%',
                    }}
                  />
                </div>
              </section>
              <section className="paper crop-surface" aria-busy={!prepared && !cropError}>
                <h3>Study preview</h3>
                {prepared ? (
                  <img
                    className="study-image-fit"
                    src={prepared.url}
                    alt="Exact cropped image for study"
                  />
                ) : (
                  <p role="status">{cropError ? 'Preview unavailable' : 'Updating crop…'}</p>
                )}
              </section>
            </div>
            <div className="crop-controls">
              <Label label="Zoom">
                <Range
                  min={100}
                  max={350}
                  value={zoom}
                  disabled={a.busy}
                  onChange={(e) => setZoom(+e.target.value)}
                />
              </Label>
              <Label label="Horizontal">
                <Range
                  value={x}
                  disabled={zoom === 100 || a.busy}
                  onChange={(e) => setX(+e.target.value)}
                />
              </Label>
              <Label label="Vertical">
                <Range
                  value={y}
                  disabled={zoom === 100 || a.busy}
                  onChange={(e) => setY(+e.target.value)}
                />
              </Label>
              <button type="button" onClick={reset} disabled={a.busy || zoom === 100}>
                Reset crop
              </button>
            </div>
          </>
        )}
        <Problem error={a.error || cropError} />
        <div className="row wrap assist-actions">
          <Btn
            disabled={a.busy || !prepared}
            pending={a.active === 'attach'}
            icon={Check}
            onClick={() => {
              if (prepared)
                void a.run(async () => {
                  if (saveFile) saveFile(prepared.file)
                  else save(await upload('image', prepared.file))
                }, 'attach')
            }}
          >
            Use image
          </Btn>
        </div>
      </div>
    </Modal>
  )
}
