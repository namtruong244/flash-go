// Manual geometry equivalents for these six trusted, hash-checked project assets.
// Unknown or changed scripts fail rather than running arbitrary code found in a document.
export const knownScripts = {
  'english-pronunciation.js': 'e2de5c1812e554cb0bae8a805a632aa959f1fdf699a62d8efe1fed91fce8dabc',
  'field-intervals.js': '08745b3f9a4931f6b854b51404e30206daef1b1e89dd0f42e58d1dede99eada5',
  'field-review-interval.js': '2d8df68a4f38ecde04ae2a211635ba7aacf4d9a6073ee7d80efa22a67d95c3cf',
  'fold-guide.js': 'e3bd9fe8778d925f5c099367701876df07744dc1ebbf3ea63f35cb863361d966',
  'kanji-forks.js': 'c5ef41ce9f45b4a0d775d77e7f8df7d6ab74fb2495c7ae750b028a6b423df6b5',
  'kanji-practice.js': '177983ec3fddad0ceb811ae16cbacc5c3ae7699e4544c753b0617d601566759e',
}
export function marks(file, w, h, input = {}) {
  const res = []
  const rect = (x, y, width, height, fill, cornerRadius = 0) =>
    res.push({ type: 'rectangle', x, y, width, height, fill, cornerRadius })
  switch (file) {
    case 'field-review-interval.js':
      for (let i = 0; i <= 14; i++) {
        const active = i === (input.days ?? 4),
          d = active ? 10 : 4
        rect(
          5 + (i * (w - 10)) / 14 - d / 2,
          (h - d) / 2,
          d,
          d,
          active ? input.color || '#CDE990' : input.neutral || '#77938A',
          d / 2,
        )
      }
      break
    case 'field-intervals.js':
      for (let tick = 0; tick <= 68; tick++) {
        const day = tick % 4 === 0
        rect((tick * (w - 2)) / 68, 0, day ? 1.5 : 1, day ? 16 : 7, '#859D8E')
      }
      break
    case 'fold-guide.js':
      for (let y = 0; y < h; y += 11) rect(0, y, 1, 5, '#85A393')
      break
    case 'kanji-forks.js':
      for (let x = 128; x <= 658; x += 265) {
        rect(x, 0, 1, 21, '#6B8977')
        rect(x - 61, 20, 123, 1, '#6B8977')
        for (const dx of [-61, 61]) rect(x + dx, 20, 1, 22, '#6B8977')
      }
      break
    case 'kanji-practice.js':
      for (let offset = 0; offset < 525; offset += 175) {
        for (let i = 6; i < 150; i += 10) {
          rect(offset + 79, i, 1, 5, '#7E9F8B77')
          rect(offset + i, 79, 5, 1, '#7E9F8B77')
        }
      }
      break
    case 'english-pronunciation.js': {
      const mini = h < 60,
        N = Math.floor(w / (mini ? 4 : 5)),
        seed = mini ? 3 : 1
      const peaks = [
        [0.55, 0.108, 0.019],
        [0.8, 0.29, 0.096],
        [0.48, 0.42, 0.115],
        [0.19, 0.576, 0.055],
        [0.48, 0.761, 0.027],
        [0.5, 0.833, 0.049],
      ]
      for (let i = 0; i < N; i++) {
        const x = i / N
        const strength = peaks.reduce(
          (sum, [amp, center, width]) => sum + amp * Math.exp(-Math.pow((x - center) / width, 2)),
          0.03,
        )
        const amp = Math.min(
          h,
          Math.max(
            3,
            h * strength * (0.52 + 0.48 * Math.abs(Math.sin(76 * x * seed + 13 * Math.cos(51 * x)))),
          ),
        )
        rect(
          x * w,
          (h - amp) / 2,
          mini ? 2 : 3,
          amp,
          mini ? '#608170' : x < 0.52 ? '#D4F18A' : '#829D8F',
          1,
        )
      }
      break
    }
    default:
      throw Error('Unsupported script ' + file)
  }
  return res
}
