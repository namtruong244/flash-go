import { useState } from 'react'
import { api, mediaUrl, params } from '../../api/client'
import { Btn, Label, Modal, Problem, useAction } from '../../design-system'
import { accept, upload } from '../../lib/upload'
import type { Media } from '../../api/models'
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
  const [q, type] = useState(word || meaning || example),
    [photos, set] = useState<Photo[]>([]),
    [selected, pick] = useState<Photo>(),
    [page, next] = useState(0),
    [more, has] = useState(false),
    [zoom, scale] = useState(100),
    [x, moveX] = useState(50),
    [y, moveY] = useState(50),
    a = useAction()
  const fraction = 100 / zoom,
    left = (x / 100) * (1 - fraction),
    top = (y / 100) * (1 - fraction)
  function load(n = 1) {
    void a.run(async () => {
      const data = await api<{ results: Photo[]; hasMore: boolean }>(
        '/media/search/images' + params({ q, page: n }),
      )
      next(n)
      set([...(n > 1 ? photos : []), ...(data.results || [])])
      has(data.hasMore)
    })
  }
  function apply(chain = false) {
    if (!selected) return
    void a.run(async () => {
      const m = await api<Media>('/media/search/images/import', 'POST', {
        sourceUrl: selected.fullUrl,
        filename: 'field-photo.jpg',
        cropMeta: { x: left, y: top, width: fraction, height: fraction },
      })
      save(m, chain)
    })
  }
  return (
    <Modal title="Find images" wide onClose={close}>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault()
          pick(undefined)
          load()
        }}
      >
        <input
          className="grow"
          required
          aria-label="Image search"
          value={q}
          onChange={(e) => type(e.target.value)}
        />
        <Btn type="submit" disabled={a.busy}>
          Search
        </Btn>
      </form>
      <div className="row wrap">
        {[word, meaning, example].filter(Boolean).map((v, i) => (
          <button type="button" className="tag" key={i} onClick={() => type(v)}>
            {v}
          </button>
        ))}
      </div>
      {selected ? (
        <>
          <div className="two">
            <div>
              <img
                alt="Crop preview"
                className="crop"
                src={mediaUrl(selected.thumbUrl)}
                style={{
                  clipPath:
                    'inset(' +
                    [top, 1 - left - fraction, 1 - top - fraction, left]
                      .map((n) => n * 100 + '%')
                      .join(' ') +
                    ')',
                }}
              />
              <small>
                {selected.photographer} · {selected.sourceName}
              </small>
            </div>
            <div className="stack">
              <Label label="Zoom">
                <input
                  type="range"
                  min={100}
                  max={350}
                  value={zoom}
                  onChange={(e) => scale(+e.target.value)}
                />
              </Label>
              <Label label="Horizontal">
                <input type="range" value={x} onChange={(e) => moveX(+e.target.value)} />
              </Label>
              <Label label="Vertical">
                <input type="range" value={y} onChange={(e) => moveY(+e.target.value)} />
              </Label>
              <button type="button" onClick={() => pick(undefined)}>
                ← Back to results
              </button>
            </div>
          </div>
          <div className="row spread">
            <Btn disabled={a.busy} onClick={() => apply()}>
              Use image
            </Btn>
            {canChain && (
              <Btn disabled={a.busy} tone="plain" onClick={() => apply(true)}>
                Use & find audio
              </Btn>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="photos">
            {photos.map((p) => (
              <button type="button" key={p.externalId} onClick={() => pick(p)}>
                <img src={mediaUrl(p.thumbUrl)} alt={p.photographer} />
              </button>
            ))}
          </div>
          {more && (
            <button type="button" disabled={a.busy} onClick={() => load(page + 1)}>
              More photos
            </button>
          )}
          {page > 0 && !photos.length && <small>No matching photos.</small>}
        </>
      )}
      <Label label="Or upload an image">
        <input
          type="file"
          accept={accept.image}
          onChange={(e) => {
            const f = e.target.files?.[0]
            if (f) void a.run(async () => save(await upload('image', f)))
          }}
        />
      </Label>
      <Problem error={a.error} />
    </Modal>
  )
}
