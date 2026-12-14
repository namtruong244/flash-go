import { useEffect, useState } from 'react'
import { Check, Search, Sparkles } from 'lucide-react'
import './assist.css'
import { api, mediaUrl, params } from '../../api/client'
import { Btn, Label, Modal, Problem, useAction } from '../../design-system'
import { FilePicker, Range } from '../../design-system/controls'
import { accept, upload } from '../../lib/upload'
import type { Media } from '../../api/models'
import { GeminiImageTools } from './GeminiImageTools'
import { cropGeminiImage } from './geminiImage'
type Photo = {
  externalId: string
  thumbUrl: string
  fullUrl: string
  photographer: string
  sourceName: string
}
export type SearchProps = {
  word: string
  example: string
  meaning: string
  close: () => void
  save: (asset: Media, next?: boolean) => void
  canChain: boolean
}
export function ImageSearchPanel({ word, example, meaning, save, close, canChain }: SearchProps) {
  const [q, type] = useState(word.trim() || meaning.trim() || example.trim()),
    [photos, set] = useState<Photo[]>([]),
    [selected, pick] = useState<Photo>(),
    [file, setFile] = useState<File>(),
    [localPreview, setLocalPreview] = useState(''),
    [page, next] = useState(0),
    [more, has] = useState(false),
    [zoom, scale] = useState(100),
    [x, moveX] = useState(50),
    [y, moveY] = useState(50),
    a = useAction()
  useEffect(() => {
    if (!file) {
      setLocalPreview('')
      return
    }
    const url = URL.createObjectURL(file)
    setLocalPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  const local = Boolean(file && localPreview)
  const preview = local ? localPreview : selected ? mediaUrl(selected.fullUrl) : ''
  const thumb = local ? localPreview : selected ? mediaUrl(selected.thumbUrl) : ''
  const fraction = 100 / zoom,
    left = (x / 100) * (1 - fraction),
    top = (y / 100) * (1 - fraction)
  function changeQuery(value: string) {
    type(value)
    set([])
    pick(undefined)
    setFile(undefined)
    next(0)
    has(false)
    a.setError('')
  }
  function load(n = 1) {
    const query = q.trim()
    if (!query) return
    void a.run(
      async () => {
        const data = await api<{ results: Photo[]; hasMore: boolean }>(
          '/media/search/images' + params({ q: query, page: n }),
        )
        next(n)
        set([...(n > 1 ? photos : []), ...(data.results || [])])
        if (n === 1) {
          pick(data.results?.[0])
          setFile(undefined)
        }
        has(data.hasMore)
      },
      n === 1 ? 'search' : 'more',
    )
  }
  function apply(chain = false) {
    if (!selected && !file) return
    void a.run(
      async () => {
        const m = file
          ? await upload('image', await cropGeminiImage(file, left, top, fraction))
          : await api<Media>('/media/search/images/import', 'POST', {
              sourceUrl: selected!.fullUrl,
              filename: 'field-photo.jpg',
              cropMeta: { x: left, y: top, width: fraction, height: fraction },
            })
        save(m, chain)
      },
      chain ? 'chain' : 'attach',
    )
  }
  function selectPhoto(photo: Photo) {
    pick(photo)
    setFile(undefined)
    scale(100)
    moveX(50)
    moveY(50)
  }
  return (
    <Modal title="Find an image" wide onClose={close}>
      <div className="stack assist image-assist">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            scale(100)
            moveX(50)
            moveY(50)
            load()
          }}
        >
          <div className="grow icon-input">
            <input
              className="grow"
              type="search"
              required
              aria-label="Image search"
              value={q}
              disabled={a.busy}
              onChange={(e) => changeQuery(e.target.value)}
            />
            <Search />
          </div>
          <Btn
            type="submit"
            icon={Search}
            disabled={a.busy || !q.trim()}
            pending={a.active === 'search'}
          >
            Search
          </Btn>
        </form>
        <span className="assist-progress-announcement" role="status">
          {a.active === 'search' || a.active === 'more'
            ? 'Searching for images…'
            : a.active === 'upload'
              ? 'Uploading image…'
              : a.active
                ? 'Attaching image…'
                : ''}
        </span>
        {!selected && a.active === 'search' && (
          <div className="assist-photo-placeholder" aria-hidden="true" data-assist-placeholder="image">
            <div className="assist-placeholder" />
            <div className="assist-placeholder" />
          </div>
        )}
        {!!preview && (
          <div className="image-choice">
            <img
              className="selected-image"
              src={preview}
              alt={local ? 'Imported Gemini image' : selected?.photographer || 'Selected image'}
            />
            <section className="paper crop-preview">
              <span className="eyebrow">Card front</span>
              <div className="crop-window">
                <img
                  alt="Crop preview"
                  className="crop"
                  src={thumb}
                  style={{ transform: 'scale(' + zoom / 100 + ')', transformOrigin: x + '% ' + y + '%' }}
                />
              </div>
              <strong>{word || meaning}</strong>
              <details>
                <summary>Adjust crop</summary>
                <Label label="Zoom">
                  <Range min={100} max={350} value={zoom} onChange={(e) => scale(+e.target.value)} />
                </Label>
                <Label label="Horizontal">
                  <Range value={x} onChange={(e) => moveX(+e.target.value)} />
                </Label>
                <Label label="Vertical">
                  <Range value={y} onChange={(e) => moveY(+e.target.value)} />
                </Label>
              </details>
            </section>
          </div>
        )}
        {!!photos.length && (
          <div className="photos">
            {photos.map((p) => (
              <button
                key={p.externalId}
                type="button"
                onClick={() => selectPhoto(p)}
                aria-pressed={selected === p}
              >
                <img src={mediaUrl(p.thumbUrl)} alt={p.photographer} />
                {selected === p && <Check size={16} aria-hidden="true" />}
              </button>
            ))}
          </div>
        )}
        {page > 0 && !photos.length && a.active !== 'search' && !a.error && (
          <p role="status">
            {import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === '1'
              ? 'No matching demo photos. Try “bird” or upload an image. Live search is off.'
              : 'No matching photos.'}
          </p>
        )}
        <div className="row wrap context-row">
          <Sparkles size={18} />
          {selected && (
            <small>
              {selected.photographer} · {selected.sourceName}
            </small>
          )}
          {[word, meaning, example].filter(Boolean).map((v, i) => (
            <button
              type="button"
              key={i}
              className="tag"
              title={v}
              disabled={a.busy}
              onClick={() => changeQuery(v)}
            >
              {v}
            </button>
          ))}
          {more && (
            <button
              type="button"
              disabled={a.busy}
              aria-busy={a.active === 'more' || undefined}
              onClick={() => load(page + 1)}
            >
              {a.active === 'more' ? 'Loading more photos…' : 'More photos'}
            </button>
          )}
        </div>
        <Problem error={a.error} />
        <GeminiImageTools
          word={word}
          meaning={meaning}
          example={example}
          disabled={a.busy}
          onImport={(f) => {
            pick(undefined)
            setFile(f)
            scale(100)
            moveX(50)
            moveY(50)
          }}
        />
        <div className="row wrap assist-actions">
          <FilePicker
            action="Upload"
            aria-label="Or upload an image"
            accept={accept.image}
            disabled={a.busy}
            pending={a.active === 'upload'}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void a.run(async () => save(await upload('image', f)), 'upload')
              e.target.value = ''
            }}
          />
          <Btn
            disabled={a.busy || !preview}
            pending={a.active === 'attach'}
            tone={canChain ? 'plain' : 'ink'}
            icon={Check}
            onClick={() => apply()}
          >
            Use image
          </Btn>
          {canChain && (
            <Btn
              disabled={a.busy || !preview}
              pending={a.active === 'chain'}
              onClick={() => apply(true)}
            >
              Use &amp; find audio
            </Btn>
          )}
        </div>
      </div>
    </Modal>
  )
}
