import { readFileSync } from 'node:fs'
import { zipSync } from 'fflate'

const fileName = 'downloads/newsspy-news.zip'
const files = ['SKILL.md']

export default function skillDownload() {
  const sources = files.map(file => new URL(`../skills/newsspy-news/${file}`, import.meta.url))
  const archive = () => zipSync(Object.fromEntries(files.map((file, index) => [
    `newsspy-news/${file}`, readFileSync(sources[index]),
  ])), { mtime: new Date(2000, 0, 1) })

  return {
    name: 'newsspy-skill-download',
    configureServer(server) {
      server.middlewares.use(`/${fileName}`, (_req, res) => {
        res.setHeader('Content-Type', 'application/zip')
        res.setHeader('Content-Disposition', 'attachment; filename="newsspy-news.zip"')
        res.end(archive())
      })
    },
    generateBundle() {
      for (const source of sources) this.addWatchFile(source.pathname)
      this.emitFile({ type: 'asset', fileName, source: archive() })
    },
  }
}
