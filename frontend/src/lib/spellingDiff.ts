export type Edit = {
  kind: 'correct' | 'missing' | 'extra' | 'incorrect'
  expected: string
  actual: string
}
// Use a longest-common-subsequence table so a missing letter does not mark
// the entire suffix wrong. Pair adjacent insertions/deletions as substitutions.
export function spellingDiff(actual: string, expected: string): Edit[] {
  const a = Array.from(actual.normalize('NFC')),
    b = Array.from(expected.normalize('NFC'))
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  const result: Edit[] = []
  let i = 0,
    j = 0
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      result.push({ kind: 'correct', actual: a[i++], expected: b[j++] })
      continue
    }
    if (i < a.length && j < b.length && dp[i][j] === dp[i + 1][j + 1]) {
      result.push({ kind: 'incorrect', actual: a[i++], expected: b[j++] })
      continue
    }
    if (i >= a.length || (j < b.length && dp[i][j + 1] > dp[i + 1][j]))
      result.push({ kind: 'missing', actual: '', expected: b[j++] })
    else result.push({ kind: 'extra', actual: a[i++], expected: '' })
  }
  return result
}
