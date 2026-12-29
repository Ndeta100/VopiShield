# How well private text is found

`npm run score` draws made-up pages, runs the real detector on them and compares the result with what is really there. It needs a build of the native programs. Nothing appears on the screen, and nothing is kept.

The pages imitate an inbox, a chat, a form, a details page, code, a terminal, a table and an article, in 13 fonts, 6 color themes, 9 sizes from 11 to 20 pixels and 4 levels of contrast. All addresses, numbers, keys and passwords are invented. A private text counts as hidden only when at least 97% of its width is covered. One visible letter is a miss.

## Result of December 30, 2026

320 pages, seeds 6 and 7, on Windows 11 with English text recognition. The fixes were made with other pages, so these were new to the detector. "Before" is commit `bd5f4ed` on the same pages.

| Private text              |    Before |       Now | Texts |
| ------------------------- | --------: | --------: | ----: |
| All                       | **76.7%** | **98.9%** | 2,460 |
| Email addresses           |     82.2% |     98.9% | 1,347 |
| Card numbers              |     81.6% |     99.3% |   403 |
| Keys                      |     89.6% |     99.4% |   356 |
| Chosen words              |     81.1% |     97.3% |    74 |
| Password after its label  |     78.8% |     97.5% |    80 |
| Password beside its label |      6.3% |     98.8% |    80 |
| Password below its label  |      2.5% |     98.3% |   120 |

| Contrast of the text | Before |    Now |
| -------------------- | -----: | -----: |
| Normal               |  87.8% |  99.1% |
| Soft (55%)           |  90.9% | 100.0% |
| Faint (30%)          |  68.2% |  99.7% |
| Very faint (18%)     |  27.5% |  96.2% |

| Harmless text that stays visible | Before |    Now |
| -------------------------------- | -----: | -----: |
| Ordinary words                   |  95.0% |  99.1% |
| Times in milliseconds            |   7.9% |  98.4% |
| Phone numbers                    |  30.1% | 100.0% |
| Names of sites                   |  85.6% |  89.7% |
| Names in program code            |  61.7% |  86.7% |
| Long file names                  |  41.6% |  41.6% |

The result changes a little with the pages: 99.2% with seed 6, 98.6% with seed 7 and 97.6% on 48 pages with seed 8.

## What this does not show

- The pages come from one generator. Real apps differ, so expect lower numbers there.
- Pages stand still. Scrolling, typing and video are tested separately with `npm run smoke`.
- Only one computer and one language were measured.
- A password without a label next to it looks like any other word and is not found. Neither is a label that is too far away or in another language than English.
- Long file names are often covered because Windows cannot read them, and unreadable text is hidden.

No number here is a promise. Draw an area over anything that must never show.

## Measure it yourself

```
npm run score            # 120 pages, seed 1
npm run score -- 160 6   # 160 pages, seed 6
```

The same seed always makes the same pages. Set `VOPI_DETAILS` to a file name to get a list of every mistake, `VOPI_KEEP` to a folder to keep the pages as pictures, and `VOPI_TOOL` to another `DetectionScore.exe` to compare two versions.
