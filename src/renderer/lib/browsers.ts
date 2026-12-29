const BROWSER_TITLE =
  /(?:^|[^a-z])(Google Chrome|Microsoft\W*Edge|Mozilla Firefox|Brave|Opera|Vivaldi|Arc)( \(.*\))?$/i

/** Windows can only capture sound per app, and tabs share one app. */
export function isBrowser(title: string): boolean {
  return BROWSER_TITLE.test(title.trim())
}
