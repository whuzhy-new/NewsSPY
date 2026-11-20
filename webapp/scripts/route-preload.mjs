import { readFileSync } from 'node:fs'

const criticalStyle = ['tokens.css', 'reading-preview.css'].map(file =>
  readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')).join('\n')

// Only route entry points are listed here. Dependencies come from the emitted build.
const routeEntries = {
  '/': ['Home'], '/account': ['Account'], '/admin/accounts': ['Account'],
  '/oauth/authorize': ['OAuthConsent'],
  '/events': ['Events'], '/events/:id': ['EventDetail'], '/news/:id': ['Detail'],
  '/archive': ['Archive'], '/archive?view=analysis': ['Archive', 'AnalysisPanel'], '/analytics': ['Analytics'], '/admin': ['Admin'],
  '/open-platform': ['OpenPlatform'], '/open-platform/grants': ['OpenPlatform', 'OAuthConsent'],
  '/open-platform/docs': ['OpenPlatform', 'OpenPlatformDocs'],
}

export default function routePreload() {
  return {
    name: 'newsspy-route-preload',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle, chunk }) {
        if (!bundle || !chunk || !html.includes('/* route-assets */ null')) return html
        const chunks = Object.values(bundle).filter(asset => asset.type === 'chunk')
        const initial = new Set()
        function collect(file, files) {
          if (files.has(file)) return
          const asset = bundle[file]
          if (!asset || asset.type !== 'chunk') return
          files.add(file)
          for (const css of asset.viteMetadata?.importedCss ?? []) files.add(css)
          for (const imported of asset.imports) collect(imported, files)
        }
        collect(chunk.fileName, initial)
        const routes = Object.fromEntries(Object.entries(routeEntries).map(([route, pages]) => {
          const files = new Set(initial)
          for (const page of pages) {
            const entry = chunks.find(asset => asset.facadeModuleId?.endsWith(`/${page}.tsx`))
            if (!entry) throw new Error(`Missing route chunk for ${page}`)
            collect(entry.fileName, files)
          }
          return [route, [...files].filter(file => !initial.has(file)).map(file => `/${file}`)]
        }))
        return html.replace('/* route-assets */ null', JSON.stringify(routes))
          .replace('<!-- newsspy-critical-style -->', () =>
            `<style id="newsspy-critical-style" media="not all">${criticalStyle}</style>`)
      },
    },
  }
}
