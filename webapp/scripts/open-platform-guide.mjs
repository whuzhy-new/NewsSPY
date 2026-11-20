import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { Marked, Renderer } from 'marked'

const source = fileURLToPath(new URL('../docs/open-platform.md', import.meta.url))
const id = 'virtual:newsspy-open-platform-guide'
const resolvedId = '\0' + id
const sections = new Map([
  ['快速接入', 'skill'],
  ['授权流程', 'oauth'],
  ['MCP 工具', 'mcp-tools'],
  ['数据接口', 'api'],
  ['查询和分页', 'queries'],
])

const parser = new Marked({
  async: false,
  renderer: {
    heading(token) {
      const anchor = sections.get(token.text)
      const level = Math.max(2, token.depth)
      const attributes = anchor ? ` id="${anchor}" tabindex="-1"` : ''
      return `<h${level}${attributes}>${this.parser.parseInline(token.tokens)}</h${level}>`
    },
    html() { return '' },
    table(token) {
      return `<div class="platform-table-wrap" role="region" aria-label="数据接口表" tabindex="0">${Renderer.prototype.table.call(this, token)}</div>`
    },
  },
})

export default function openPlatformGuide() {
  return {
    name: 'newsspy-open-platform-guide',
    resolveId(module) {
      if (module === id) return resolvedId
    },
    load(module) {
      if (module !== resolvedId) return
      this.addWatchFile(source)
      const markdown = readFileSync(source, 'utf8').replace(/^# [^\n]*\n/, '')
      const html = parser.parse(markdown, { async: false })
      return `export const html = ${JSON.stringify(html)}; export const sections = ${JSON.stringify([...sections])};`
    },
    handleHotUpdate({ file, server }) {
      if (file !== source) return
      const guide = server.moduleGraph.getModuleById(resolvedId)
      if (guide) return [guide]
    },
  }
}
