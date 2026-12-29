/**
 * Runs every available output at once and fails if anything covers by itself.
 * Usage: set VOPI_SOAK to a number of seconds and run npm run smoke.
 */
export async function soak(seconds, { start, js, wait }) {
  const started = await start()
  const stop = Date.now() + seconds * 1000
  while (Date.now() < stop) {
    await wait(250)
    const covered = await js(
      'document.querySelector(".empty,.review")?.innerText??""',
    )
    if (covered) {
      const notice = await js('document.querySelector(".notice").innerText')
      const at = Math.round(seconds - (stop - Date.now()) / 1000)
      throw Error(`Covered by itself after ${at} s: ${notice}`)
    }
  }
  console.log(`Soak passed: ${seconds} s with ${started.join(', ')}`)
}
