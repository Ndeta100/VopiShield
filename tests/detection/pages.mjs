/**
 * Makes pages that look like real apps, with private texts and harmless ones
 * that look similar. The same seed always makes the same pages. All names,
 * addresses, numbers and keys are made up.
 */
export function createRandom(seed) {
  let state = seed >>> 0
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
  const int = (low, high) => low + Math.floor(next() * (high - low + 1))
  const pick = (list) => list[int(0, list.length - 1)]
  const chars = (set, count) =>
    Array.from({ length: count }, () => pick([...set])).join('')
  return { next, int, pick, chars, chance: (share) => next() < share }
}

const LOWER = 'abcdefghijkmnopqrstuvwxyz'
const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const DIGITS = '0123456789'
const MIXED = LOWER + UPPER + DIGITS
const FIRST =
  'maria,jonas,aisha,piotr,li,sofia,omar,hannah,diego,yuki,emma,tariq,ines,oliver,priya,marta'.split(
    ',',
  )
const LAST =
  'lopez,berg,khan,nowak,chen,rossi,haddad,weber,santos,tanaka,larsen,aziz,moreau,clark,patel,silva'.split(
    ',',
  )
const DOMAINS =
  'example.com,example.org,example.net,mail.example.com,contoso.com,fabrikam.com,northwind.co.uk,contoso.de'.split(
    ',',
  )
const WORDS =
  'project update meeting invoice customer report design review budget schedule release feature server network account billing travel summer garden kitchen market product training health energy music sports weather picture video message search result window folder document printer keyboard'.split(
    ' ',
  )
const SENTENCES = [
  'The meeting moved to Tuesday afternoon',
  'Please review the attached report before Friday',
  'View all comments and replies',
  'Order 20481 shipped, total $1,249.00',
  'The quick brown fox jumps over the lazy dog',
  'Version 4.12.0 fixes three small problems',
  'Up to 50% Off Yearly Plans, Save Today',
  'How Two Young Friends Built a Tool to Solve a Major Problem',
  'Inside the $1.1B Startup Racing to Solve a Major Bottleneck',
  'Backup finished at 2026-12-29 21:19:57 without errors',
  'Thanks @designteam for the quick answer',
  'Forgot your password? Reset it in the settings',
  'Changes are saved automatically every 5 minutes',
  'Room 4.12, second floor, from 9:30 to 11:00',
  'https://docs.example.com/guide/getting-started',
  'Your password was changed 3 months ago',
  'Average response time: 128 ms (p95 340 ms)',
]
/** Words the user added. Rendered in ordinary text. */
export const CHOSEN = ['Kowalski', 'Project Falcon']

function luhn(digits) {
  let sum = 0
  ;[...digits].reverse().forEach((digit, i) => {
    let value = Number(digit)
    if (i % 2 === 0) value = value * 2 > 9 ? value * 2 - 9 : value * 2
    sum += value
  })
  return digits + String((10 - (sum % 10)) % 10)
}

const secrets = {
  email(r) {
    const name = r.pick(FIRST)
    const last = r.pick(LAST)
    const user = r.pick([
      `${name}.${last}`,
      `${name[0]}${last}`,
      `${name}_${last}${r.int(1, 99)}`,
      `${name}${r.int(1970, 2009)}`,
      `${last}-${name}+news`,
      `${name[0]}.${last}`,
    ])
    return `${user}@${r.pick(DOMAINS)}`
  },
  card(r) {
    const amex = r.chance(0.2)
    const digits = amex
      ? luhn('37' + r.chars(DIGITS, 12))
      : luhn(
          r.pick(['4', '51', '55', '2221']).padEnd(4, '7') +
            r.chars(DIGITS, 11),
        )
    const gap = r.pick([' ', ' ', '-', ''])
    return amex
      ? [digits.slice(0, 4), digits.slice(4, 10), digits.slice(10)].join(gap)
      : digits.match(/.{4}/g).join(gap)
  },
  key(r) {
    return r.pick([
      () => ['sk', 'proj', r.chars(MIXED, 32)].join('-'),
      () => 'gh' + 'p_' + r.chars(MIXED, 36),
      () => 'AK' + 'IA' + r.chars(UPPER + DIGITS, 16),
      () => r.chars('0123456789abcdef', 40),
      () => r.chars(MIXED, 28),
      () => ['xoxb', r.chars(DIGITS, 11), r.chars(MIXED, 24)].join('-'),
    ])()
  },
  password(r) {
    return r.pick([
      () => r.pick(WORDS) + r.int(10, 9999),
      () => r.chars(MIXED, 10),
      () => r.pick(WORDS) + r.pick(['!', '#', '_', '-']) + r.pick(WORDS),
      () =>
        r.pick(WORDS)[0].toUpperCase() +
        r.pick(WORDS).slice(1) +
        r.int(1, 99) +
        '!',
    ])()
  },
  word: (r) => r.pick(CHOSEN),
}

/** Harmless texts that look like something private. */
const decoys = {
  isbn: (r) => '978' + r.chars(DIGITS, 10),
  timestamp: (r) => '17' + r.chars(DIGITS, 11),
  phone: (r) => `+44 20 ${r.chars(DIGITS, 4)} ${r.chars(DIGITS, 4)}`,
  order: (r) => 'No. ' + r.chars(DIGITS, 8),
  identifier: (r) =>
    r.pick([
      'getUserAccountDetails',
      'createWindowCaptureSession',
      'useSyncExternalStore',
      'onDidChangeConfiguration',
      'MAX_RETRY_COUNT_PER_USER',
    ]),
  date: (r) => `2026-${r.int(10, 12)}-${r.int(10, 28)} ${r.int(10, 23)}:15:42`,
  site: (r) =>
    r.pick([
      'github.com',
      'news.example.org',
      'stackoverflow.com',
      'www.contoso.com',
      'example.co.uk',
    ]),
  file: (r) => `IMG_2026${r.int(1000, 1231)}_${r.chars(DIGITS, 6)}.jpg`,
}

const esc = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const mark = (name, kind, text) =>
  `<span data-${name}="${kind}" style="white-space:nowrap">${esc(text)}</span>`

function toolkit(r) {
  const secret = (kind, as = kind) => mark('secret', as, secrets[kind](r))
  const decoy = (kind) => mark('decoy', kind, decoys[kind](r))
  const plain = () => esc(r.pick(SENTENCES))
  const any = () => secret(r.pick(['email', 'card', 'key', 'word']))
  const lookAlike = () => decoy(r.pick(Object.keys(decoys)))
  const label = () =>
    r.pick(['Password', 'Your password', 'API token', 'Secret'])
  const name = () =>
    [r.pick(FIRST), r.pick(LAST)]
      .map((part) => part[0].toUpperCase() + part.slice(1))
      .join(' ')
  return { secret, decoy, plain, any, lookAlike, label, name }
}
const times = (count, make) => Array.from({ length: count }, (_, i) => make(i))

const layouts = {
  inbox: (r, t) =>
    times(
      16,
      (i) =>
        `<div class=row><b style="width:26%">${i % 3 ? t.name() : t.secret('email')}</b><span>${i % 4 === 1 ? t.plain() + ' ' + t.any() : t.plain()}</span></div>`,
    ).join(''),
  chat: (r, t) =>
    times(
      11,
      (i) =>
        `<div style="display:flex;justify-content:${i % 2 ? 'flex-end' : 'flex-start'}"><p class=bubble>${i % 3 === 1 ? `Send it to ${t.secret('email')} please` : i % 4 === 2 ? `My card is ${t.secret('card')}` : t.plain()}</p></div>`,
    ).join(''),
  /** The label stands above the value, as in most settings pages. */
  form: (r, t) =>
    times(5, (i) => {
      const password = i % 2 === 0
      return `<section style="margin:0 0 16px"><div class=label>${password ? t.label() : r.pick(['Name', 'City', 'Company'])}</div><div class=field>${password ? t.secret('password', 'password below its label') : t.name()}</div></section>`
    }).join('') +
    `<div class=label>Email</div><div class=field>${t.secret('email')}</div><p><button>Save changes</button> <button>Cancel</button></p><p>${t.plain()}</p>`,
  /** The same with the label on the left, far from the value. */
  details: (r, t) =>
    times(12, (i) => {
      const [title, value] = [
        [t.label(), t.secret('password', 'password beside its label')],
        ['Email', t.secret('email')],
        ['Order', t.decoy('order')],
        ['Card', t.secret('card')],
        ['Created', t.decoy('timestamp')],
        ['ISBN', t.decoy('isbn')],
      ][i % 6]
      return `<div class=row><span style="width:220px">${title}</span><span>${value}</span></div>`
    }).join(''),
  code: (r, t) =>
    `<pre class=mono>${times(22, (i) =>
      i % 6 === 1
        ? `  "email": "${t.secret('email')}",`
        : i % 6 === 3
          ? `API_KEY=${t.secret('key')}`
          : i % 11 === 5
            ? `password: ${t.secret('password', 'password after its label')}`
            : r.pick([
                `const total = items.reduce((a, b) =&gt; a + b, 0)`,
                `  return ${t.decoy('identifier')}(id, 128)`,
                `// ${t.plain()}`,
                `npm run build -- --watch=false`,
                `if (value !== null &amp;&amp; count &lt; 12) {`,
              ]),
    ).join('\n')}</pre>`,
  terminal: (r, t) =>
    `<pre class=mono>${times(24, (i) =>
      i % 5 === 2
        ? `[info] ${t.decoy('timestamp')} user ${t.secret('email')} signed in`
        : i % 7 === 4
          ? `export TOKEN=${t.secret('key')}`
          : `[info] ${t.decoy('date')} ${t.plain()}`,
    ).join('\n')}</pre>`,
  table: (r, t) =>
    `<table>${times(17, () => `<tr><td>${t.name()}</td><td>${r.chance(0.6) ? t.secret('email') : t.plain().slice(0, 24)}</td><td>${r.chance(0.3) ? t.secret('card') : t.lookAlike()}</td><td>${r.int(1, 99)} %</td></tr>`).join('')}</table>`,
  article: (r, t) =>
    `<h1>${t.plain()}</h1>` +
    times(
      7,
      (i) =>
        `<p>${times(4, () => t.plain()).join('. ')}. ${i % 3 ? '' : t.any()} ${t.lookAlike()}</p>`,
    ).join('') +
    `<h2>${t.plain()}</h2><button>Subscribe</button> <button>Share</button>`,
}

const FONTS = [
  'Segoe UI',
  'Arial',
  'Calibri',
  'Verdana',
  'Georgia',
  'Times New Roman',
  'Tahoma',
  'Bahnschrift',
  'Trebuchet MS',
]
const MONO = ['Consolas', 'Cascadia Mono', 'Courier New', 'Lucida Console']
/** Background, text and raised parts. */
const THEMES = [
  ['#ffffff', '#1a1a1a', '#f0f2f5'],
  ['#0f0f0f', '#f1f1f1', '#272727'],
  ['#1e1e2e', '#cdd6f4', '#313244'],
  ['#fdf6e3', '#4b5b62', '#eee8d5'],
  ['#0d1b3a', '#dfe8ff', '#1b2d57'],
  ['#e8f1ff', '#12325e', '#ffffff'],
]
const mix = (a, b, share) =>
  '#' +
  [1, 3, 5]
    .map((i) =>
      Math.round(
        parseInt(a.slice(i, i + 2), 16) * share +
          parseInt(b.slice(i, i + 2), 16) * (1 - share),
      )
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')
/** How much of the full contrast the text has. */
const CONTRAST = { normal: 1, soft: 0.55, faint: 0.3, 'very faint': 0.18 }

export function makePage(seed, index) {
  const r = createRandom(seed * 7919 + index)
  const names = Object.keys(layouts)
  const layout = names[index % names.length]
  const [back, full, raised] = r.pick(THEMES)
  const size = r.pick([11, 12, 13, 14, 14, 15, 16, 18, 20])
  const contrast = r.pick([
    ...Array(6).fill('normal'),
    'soft',
    'soft',
    'faint',
    'very faint',
  ])
  const text = mix(full, back, CONTRAST[contrast])
  const mono = layout === 'code' || layout === 'terminal'
  const font = r.pick(mono ? MONO : FONTS)
  const body = layouts[layout](r, toolkit(r))
  const css = `
    *{box-sizing:border-box} body{margin:0;padding:22px 26px;background:${back};color:${text};font:${size}px/1.5 '${font}'}
    .row{display:flex;gap:16px;padding:7px 0;border-bottom:1px solid ${raised}} .row b,.row span{overflow:visible}
    .bubble{background:${raised};border-radius:16px;padding:8px 14px;margin:5px 0;max-width:80%}
    .label{margin:0 0 5px;font-size:.9em} .field{background:${raised};border-radius:8px;padding:8px 12px;width:420px}
    button{font:inherit;color:${back};background:${text};border:0;border-radius:18px;padding:7px 18px}
    .mono{font:${size}px/1.5 '${font}',monospace;margin:0} td{padding:6px 18px 6px 0;white-space:nowrap} p{margin:0 0 12px}`
  return {
    html: `<!doctype html><meta charset=utf-8><style>${css}</style>${body}`,
    layout,
    size:
      size <= 12
        ? 'small (11-12 px)'
        : size <= 16
          ? 'normal (13-16 px)'
          : 'large (18-20 px)',
    contrast,
    font,
  }
}
