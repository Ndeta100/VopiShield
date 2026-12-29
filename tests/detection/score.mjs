/** The share of a box that is covered. Letters do not fill the full height. */
function covered([left, top, right, bottom], boxes) {
  const from = top + (bottom - top) * 0.3
  const to = top + (bottom - top) * 0.7
  let hidden = 0
  let count = 0
  for (let x = left + 1; x < right - 1; x += 1, count++)
    hidden += boxes.some(
      ([l, t, r, b]) => l <= x && x < r && t <= from && b >= to,
    )
  return count ? hidden / count : 1
}

/** Compares what is there with what was covered. */
export function score(truth, boxes) {
  const groups = {}
  const harmless = {}
  const problems = []
  const note = (table, group, name, good) => {
    const entry = ((table[group] ??= {})[name] ??= { all: 0, good: 0 })
    entry.all++
    entry.good += good
  }
  truth.forEach(({ items, layout, size, contrast, font }, page) => {
    const secrets = items.filter(({ kind }) => kind === 'secret')
    // A quote mark or "TOKEN=" right at a secret may be hidden with it.
    const attached = ({ box: [left, top, right, bottom] }) =>
      secrets.some(
        ({ box: [l, t, r, b] }) =>
          l <= right + 3 && r >= left - 3 && t < bottom && b > top,
      )
    for (const item of items) {
      const { kind, name, text, box } = item
      if (kind === 'harmless' && attached(item)) continue
      const share = covered(box, boxes[page])
      const secret = kind === 'secret'
      // One visible letter is a leak. One harmless letter covered is not bad.
      const good = secret ? share >= 0.97 : share < 0.5
      if (!good)
        problems.push({
          kind,
          name,
          text,
          share,
          page,
          layout,
          size,
          contrast,
          font,
        })
      if (secret) {
        for (const [group, value] of Object.entries({
          Total: 'all',
          Kind: name,
          Contrast: contrast,
          Size: size,
          Page: layout,
        }))
          note(groups, group, value, good)
      } else note(harmless, 'Shown correctly', name, good)
    }
  })
  return { groups, harmless, problems }
}

export function formatReport({ groups, harmless }, { pages, seed }) {
  const percent = ({ all, good }) => ((100 * good) / all).toFixed(1) + ' %'
  const table = (title, rows) =>
    [
      '',
      title,
      ...Object.entries(rows).map(
        ([name, entry]) =>
          `  ${name.padEnd(28)}${percent(entry).padStart(8)}   ${entry.good} of ${entry.all}`,
      ),
    ].join('\n')
  return [
    `${pages} pages, seed ${seed}`,
    ...Object.entries(groups).map(([name, rows]) =>
      table(`Private text hidden, by ${name.toLowerCase()}`, rows),
    ),
    ...Object.entries(harmless).map(([name, rows]) =>
      table(`Harmless text: ${name.toLowerCase()}`, rows),
    ),
  ].join('\n')
}
