#!/usr/bin/env node
// Flash Go-specific, offline reconstruction. No app imports and no execution of design JS.
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { marks, knownScripts } from './marks.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const dep = createRequire(path.join(root, 'frontend', 'package.json'))
const { chromium } = dep('@playwright/test')
const { createElement } = dep('react')
const { renderToStaticMarkup } = dep('react-dom/server')
const lucide = dep('lucide-react')
const [dir, ...ids] = process.argv.slice(2)
if (!dir) throw Error('Usage: node tools/design-parity/render.mjs OUTPUT_DIR [frame IDs...]')
const out = path.resolve(dir)
const source = fs.readFileSync(path.join(root, 'design/flash-go.pen'))
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const pen = JSON.parse(source)
assert.equal(pen.version, '2.28', 'Check the schema version before using this renderer')
const design = pen.children.flatMap((p) => p.children.map((f) => ({ ...f, page: p.name })))
const reusable = Object.fromEntries(design.filter((f) => f.reusable).map((f) => [f.id, f]))
const screens = design.filter((f) => f.type === 'frame' && !f.reusable)
assert.equal(screens.length, 82)
assert.equal(new Set(screens.map((f) => f.id)).size, 82)
for (const f of screens) assert(f.width === 1440 && f.height === 960 && /^[A-Za-z0-9]+$/.test(f.id))
const selected = ids.length
  ? ids.map((id) => {
      const f = screens.find((f) => f.id === id)
      assert(f, 'Unknown frame ' + id)
      return f
    })
  : screens
fs.mkdirSync(out, { recursive: true })
const resources = new Map()
let css =
  'html,body{margin:0;padding:0;overflow:hidden} *{box-sizing:border-box}body{font-synthesis:none;}svg,img{display:block}'
for (const [pkg, files] of Object.entries({
  '@fontsource/poppins': ['500', '500-italic', '600', '700', '800'],
  '@fontsource/ibm-plex-mono': ['500'],
  '@fontsource-variable/noto-sans-jp': ['index'],
})) {
  for (const stem of files) {
    const file = dep.resolve(pkg + '/' + stem + '.css')
    css +=
      '\n' +
      fs.readFileSync(file, 'utf8').replace(/url\(\.\/files\/([a-z0-9-]+\.woff2?)\)/g, (_, font) => {
        resources.set('/fonts/' + font, {
          path: path.join(path.dirname(file), 'files', font),
          contentType: font.endsWith('2') ? 'font/woff2' : 'font/woff',
        })
        return 'url(/fonts/' + font + ')'
      })
  }
}
const assets = path.join(root, 'design', 'flash-go-assets')
const shader = fs.readFileSync(path.join(assets, 'field-page.glsl'), 'utf8')
assert.equal(
  sha(shader),
  '5a9334edbd01d211b720af816e0a2f4e4b77a2ab230842d95b4b251a7fbb5d8b',
  'Recheck the shader before use',
)
for (const [file, hash] of Object.entries(knownScripts))
  assert.equal(sha(fs.readFileSync(path.join(assets, file))), hash, 'Recheck geometry for ' + file)
const icons = {}
const digests = {}
function prepare(n, stats) {
  if (n.enabled === false) {
    stats.disabled++
    return null
  }
  if (n.type === 'ref') {
    assert(reusable[n.ref] && n.ref === 'rW7F2' && !n.descendants)
    stats.refs++
    return prepare({ ...reusable[n.ref], x: n.x, y: n.y, id: n.id, name: n.name }, stats)
  }
  const node = { ...n }
  if (n.type === 'icon') {
    assert.equal(n.library, 'lucide')
    const iconName = n.icon.replace(/(?:^|-)([a-z0-9])/g, (_, k) => k.toUpperCase())
    assert(Object.hasOwn(lucide, iconName), iconName)
    icons[n.icon] ??= renderToStaticMarkup(
      createElement(lucide[iconName], { size: '100%', color: 'currentColor', strokeWidth: 2 }),
    )
    stats.icons++
  } else if (n.type === 'script') {
    const file = path.basename(n.scriptUri)
    assert(n.scriptUri === 'flash-go-assets/' + file && Object.hasOwn(knownScripts, file))
    node.children = marks(file, n.width, n.height, n.inputs)
    stats.scripts[file] = (stats.scripts[file] || 0) + 1
  } else if (n.type === 'text') {
    assert(['Poppins', 'IBM Plex Mono', 'Noto Sans JP'].includes(n.fontFamily))
    assert(!n.textGrowth || n.textGrowth === 'fixed-width')
    stats.text++
    if (!n.content) stats.emptyText++
    if (!n.lineHeight) stats.defaultLineHeight++
    if (n.fontWeight === '650') stats.nearestWeight++
  } else assert(['frame', 'rectangle', 'path'].includes(n.type), 'Unsupported ' + n.type)
  assert(!n.rotation && !n.effect && n.opacity === undefined && !n.flipX && !n.flipY)
  if (n.stroke && n.type !== 'path') {
    assert(n.strokeAlignment === undefined || n.strokeAlignment === 'inner')
    if (!n.strokeAlignment) stats.assumedInnerStroke++
  }
  if (n.type === 'frame' && n.layout !== 'none') {
    assert(!n.layout && n.gap === 12 && n.children.every((c) => c.width === 'fill_container'))
    stats.flex++
  }
  for (const fill of [n.fill].flat()) {
    if (fill == null || typeof fill === 'string') continue
    assert.notEqual(fill.enabled, false, 'Disabled fill requires review')
    if (fill.type === 'shader') {
      assert.equal(fill.url, 'flash-go-assets/field-page.glsl')
      assert.equal(fill.blendMode, 'softLight')
      assert.deepEqual(fill.uniforms, {
        u_color: '#FAF9EA',
        u_fibres: 0.11,
        u_mottle: 0.1,
        u_scale: 1.2,
      })
      stats.shaders++
    } else if (fill.type === 'image') {
      assert(/^flash-go-assets\/(generated-\d+|flash-go-0ea6474f)\.png$/.test(fill.url))
      assert(['cover', 'contain'].includes(fill.mode))
      if (!resources.has('/' + fill.url)) {
        const bytes = fs.readFileSync(path.join(root, 'design', fill.url))
        const mime = bytes[0] === 0xff ? 'image/jpeg' : 'image/png'
        resources.set('/' + fill.url, { body: bytes, contentType: mime })
        digests[fill.url] = sha(bytes)
      }
      stats.photos++
    } else throw Error('Unsupported fill: ' + fill.type)
  }
  if (n.children) node.children = n.children.map((k) => prepare(k, stats)).filter(Boolean)
  return node
}
const planned = selected.map((f) => {
  const stats = {
    disabled: 0,
    refs: 0,
    icons: 0,
    text: 0,
    emptyText: 0,
    defaultLineHeight: 0,
    assumedInnerStroke: 0,
    nearestWeight: 0,
    flex: 0,
    shaders: 0,
    photos: 0,
    scripts: {},
  }
  return { frame: prepare({ ...f, x: 0, y: 0 }, stats), stats }
})
const host = 'http://flash-go-reference.invalid'
resources.set('/', {
  body: '<!doctype html><meta charset="utf-8"><title>Flash Go · reconstructed reference</title><body></body>',
  contentType: 'text/html',
})
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined })
const errors = []
const meta = {
  source: 'independent-pen-2.28',
  nativePencil: false,
  sha256: sha(source),
  browser: browser.version(),
  viewport: [1440, 960],
  dpr: 1,
  assets: digests,
  icons: Object.keys(icons).length,
  frames: [],
}
try {
  const p = await browser.newPage({
    viewport: { width: 1440, height: 960 },
    deviceScaleFactor: 1,
    locale: 'en-US',
    serviceWorkers: 'block',
  })
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/*', (route) => {
    const url = new URL(route.request().url())
    const data = url.origin === host && resources.get(url.pathname)
    if (!data) {
      errors.push('Unexpected resource ' + url.pathname)
      return route.abort()
    }
    return route.fulfill(data)
  })
  await p.goto(host)
  await p.addStyleTag({ content: css })
  meta.shader = await p.evaluate(
    async ({ shader, icons }) => {
      // The only shader uses gl_FragCoord, not u_resolution. Reuse the bottom-left
      // of one backing image for all panels with identical uniforms.
      window.glyphs = icons
      const canvas = document.createElement('canvas')
      canvas.width = 1440
      canvas.height = 960
      const gl = canvas.getContext('webgl', { preserveDrawingBuffer: true, antialias: false })
      if (!gl) return 'not available: solid paper only'
      const program = gl.createProgram()
      for (const [kind, src] of [
        [gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'],
        [gl.FRAGMENT_SHADER, shader],
      ]) {
        const part = gl.createShader(kind)
        gl.shaderSource(part, src)
        gl.compileShader(part)
        if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(part))
        gl.attachShader(program, part)
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program))
      gl.useProgram(program)
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      const pos = gl.getAttribLocation(program, 'p')
      gl.enableVertexAttribArray(pos)
      gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0)
      gl.uniform3f(gl.getUniformLocation(program, 'u_color'), 250 / 255, 249 / 255, 234 / 255)
      for (const [k, v] of Object.entries({ u_fibres: 0.11, u_mottle: 0.1, u_scale: 1.2 }))
        gl.uniform1f(gl.getUniformLocation(program, k), v)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL rendering failed')
      const img = new Image()
      img.src = canvas.toDataURL('image/png')
      await img.decode()
      document.documentElement.style.setProperty('--paper', 'url(' + img.src + ')')
      return 'WebGL 1, original GLSL, #FAF9EA; CSS soft-light'
    },
    { shader, icons },
  )
  console.log(meta.shader)
  for (const { frame, stats } of planned) {
    const layers = await p.evaluate(async (f) => {
      const sx = 'http://www.w3.org/2000/svg'
      const px = (n) => n + 'px'
      const measured = []
      function draw(n, parent, row = false) {
        const el = document.createElement('div')
        const s = el.style
        parent.appendChild(el)
        s.position = row ? 'relative' : 'absolute'
        if (!row) {
          s.left = px(n.x || 0)
          s.top = px(n.y || 0)
        }
        if (n.width === 'fill_container') s.flex = '1 1 0px'
        else if (typeof n.width === 'number' && (n.type !== 'text' || n.textGrowth === 'fixed-width'))
          s.width = px(n.width)
        if (typeof n.height === 'number') s.height = px(n.height)
        if (n.cornerRadius) s.borderRadius = [n.cornerRadius].flat().map(px).join(' ')
        if (n.clip) s.overflow = 'hidden'
        if (n.id) measured.push([el, n])
        if (n.type === 'text') {
          el.textContent = n.content ?? ''
          Object.assign(s, {
            color: n.fill,
            fontFamily:
              n.fontFamily === 'Noto Sans JP'
                ? '"Noto Sans JP Variable"'
                : '"' + n.fontFamily + '", "Noto Sans JP Variable", sans-serif',
            fontSize: px(n.fontSize),
            fontWeight: n.fontWeight,
            fontStyle: n.fontStyle || 'normal',
            letterSpacing: px(n.letterSpacing || 0),
            lineHeight: n.lineHeight ? String(n.lineHeight) : 'normal',
            whiteSpace: n.textGrowth === 'fixed-width' ? 'pre-wrap' : 'pre',
            textAlign: n.textAlign || 'left',
          })
          return
        }
        if (n.type === 'icon') {
          s.color = n.fill
          el.innerHTML = window.glyphs[n.icon] // React-rendered, local Lucide markup
          return
        }
        if (n.type === 'path') {
          const svg = document.createElementNS(sx, 'svg')
          svg.setAttribute('viewBox', n.viewBox.join(' '))
          svg.setAttribute('width', '100%')
          svg.setAttribute('height', '100%')
          const path = document.createElementNS(sx, 'path')
          path.setAttribute('d', n.geometry)
          path.setAttribute('fill', 'none')
          if (n.stroke) {
            path.setAttribute('stroke', n.stroke)
            path.setAttribute('stroke-width', n.strokeWidth)
          } else {
            const id = 'mask-' + n.id
            const defs = document.createElementNS(sx, 'defs'),
              cp = document.createElementNS(sx, 'clipPath')
            cp.id = id
            cp.appendChild(path)
            defs.appendChild(cp)
            svg.appendChild(defs)
            const img = document.createElementNS(sx, 'image')
            img.setAttribute('href', '/' + n.fill.url)
            img.setAttribute('width', n.viewBox[2])
            img.setAttribute('height', n.viewBox[3])
            img.setAttribute('clip-path', 'url(#' + id + ')')
            svg.appendChild(img)
          }
          if (n.stroke) svg.appendChild(path)
          el.appendChild(svg)
          return
        }
        for (const fill of [n.fill].flat()) {
          if (typeof fill === 'string') s.backgroundColor = fill
          if (fill?.type === 'image') {
            const img = document.createElement('img')
            img.src = '/' + fill.url
            Object.assign(img.style, {
              position: 'absolute',
              inset: '0',
              width: '100%',
              height: '100%',
              borderRadius: 'inherit',
              objectFit: fill.mode,
            })
            el.appendChild(img)
          }
          if (fill?.type === 'shader') {
            s.backgroundImage = 'var(--paper, none)'
            s.backgroundPosition = 'left bottom'
            s.backgroundBlendMode = 'soft-light'
          }
        }
        if (n.stroke) {
          s.boxShadow = 'inset 0 0 0 ' + px(n.strokeWidth) + ' ' + n.stroke
        }
        const flex = n.type === 'frame' && n.layout !== 'none'
        if (flex) {
          s.display = 'flex'
          s.gap = px(n.gap)
        }
        for (const child of n.children || []) draw(child, el, flex)
      }
      document.body.replaceChildren()
      draw(f, document.body)
      await Promise.all([...document.images].map((i) => i.decode()))
      await new Promise((done) => requestAnimationFrame(done))
      await document.fonts.ready
      await new Promise((done) => requestAnimationFrame(done))
      if ([...document.fonts].some((face) => face.status === 'error')) throw Error('Font load failed')
      const round = (x) => Math.round(x * 100) / 100
      return measured.map(([el, n]) => {
        const { x, y, width, height } = el.getBoundingClientRect()
        return {
          id: n.id,
          name: n.name,
          type: n.type,
          box: [x, y, width, height].map(round),
          ...(n.type === 'text'
            ? { text: n.content ?? '', font: [n.fontFamily, n.fontWeight, n.fontSize] }
            : {}),
        }
      })
    }, frame)
    for (const {
      id,
      box: [x, y, w, h],
    } of layers) {
      if (id === 'qGAmg') continue // Empty, unnamed text node in Template Code
      assert(
        w > 0 && h > 0 && x >= 0 && y >= 0 && x + w <= 1440 && y + h <= 960,
        'Review bounds for ' + frame.id + '/' + id,
      )
    }
    assert.equal(errors.length, 0, errors.join('\n'))
    const data = await p.screenshot({ type: 'png', path: path.join(out, frame.id + '.png') })
    const unsupported = []
    const approximations = []
    if (stats.defaultLineHeight) approximations.push('normal-line-height')
    if (stats.nearestWeight) approximations.push('weight-650-to-700')
    if (stats.assumedInnerStroke) approximations.push('unspecified-stroke-inner')
    if (Object.keys(stats.scripts).length) approximations.push('manual-script-geometry')
    if (stats.shaders) {
      if (meta.shader.startsWith('WebGL')) approximations.push('webgl-soft-light')
      else unsupported.push('no-paper-shader')
    }
    const result = {
      id: frame.id,
      title: frame.name,
      page: frame.page,
      stats,
      unsupported,
      approximations,
      sha256: sha(data),
      layers,
    }
    meta.frames.push(result)
    console.log(frame.id, frame.name)
  }
  const name = ids.length ? 'selection.json' : 'inventory.json'
  fs.writeFileSync(path.join(out, name), JSON.stringify(meta, null, 2) + '\n')
  if (!ids.length) {
    const manifest = {
      ...meta,
      note: 'Not a native Pencil export. Font metrics, Lucide strokes, compositing and anti-aliasing may differ on every frame. Empty unsupported lists mean no known omitted visible layers, not pixel equivalence.',
      frames: meta.frames.map(({ id, title, page, unsupported, approximations, sha256 }) => ({
        id,
        title,
        page,
        png: id + '.png',
        sha256,
        unsupported,
        approximations,
      })),
    }
    delete manifest.assets
    fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  }
} finally {
  await browser.close()
}
