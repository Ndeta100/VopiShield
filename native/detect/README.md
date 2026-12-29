# Private text detection

Finds email addresses, card numbers, passwords, keys and chosen words in the captured window and reports where to cover them. Everything runs on this computer: Windows reads the text with `Windows.Media.Ocr`, and nothing is saved or sent.

| File           | Purpose                                                                            |
| -------------- | ---------------------------------------------------------------------------------- |
| `lines.hpp`    | Finds everything that could be a line of text, about 2 ms for a 1300 × 1390 window |
| `reader.hpp`   | Enlarges one line and has Windows read it                                          |
| `rules.hpp`    | Decides which words are private. Accepts look-alikes such as `0` and `O`           |
| `analyzer.hpp` | Combines both for one line, with further attempts when something stays unread      |
| `detector.hpp` | Runs it on a stream of frames with a pool of threads and a cache                   |

[`capture/watch.hpp`](../capture/watch.hpp) connects it to the capture module.

## Order of events

1. A new picture stays on the graphics card. Only a gray copy is read back to this process.
2. Every line is identified by a hash of its pixels. Known lines are looked up, so scrolling only reads what is new.
3. The picture replaces the previous one when all of its text was checked. If that takes longer than 110 ms, unread lines are covered first and shown later when they are harmless.
4. Newer pictures replace waiting ones. Under load the frame rate drops, but unchecked text on a plain background is not shown.

A line that looks like text but cannot be read is covered, if its background has one exact shade and it has empty space above and below. Video and photos never have that, and neither do the edges of buttons. While a page scrolls, new lines stay covered until they look the same in two pictures, because a line that is cut off by an edge cannot be judged.

A label such as "Password" says what the line on its right or below it is. That line is then hidden, and it stays hidden when the label scrolls away. When an address seems to have a letter in place of its `@`, the line is read again at other sizes, and covered if no attempt settles it.

## Limits

- No detection finds everything. [How well it works](../../docs/detection.md) is measured on generated pages. Small code fonts are the weakest.
- Text on photos and in moving video is read when there is time, and shown until then.
- A cut off line can stay visible inside a scrolling part of a page, when the page stops there.
- Private text appears while it is typed, until it is recognizable.
- Windows needs an installed language with text recognition. Without one the dashboard shows a warning, and only areas drawn by hand are hidden.

## Tests

`RulesTest` covers the rules with typical reading mistakes. `DetectorTest` reads real text. `VOPI_ONLY=hiding npm run smoke` records a scrolling page and looks for private pixels in every saved frame. A second recording without hiding proves that the test can see them.
