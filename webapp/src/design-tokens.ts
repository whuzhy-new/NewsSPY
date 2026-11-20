export function readDesignToken(name: `--${string}`) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}
