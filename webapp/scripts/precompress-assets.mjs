import { brotliCompressSync, constants } from 'node:zlib'

export default function precompressAssets() {
  return {
    name: 'newsspy-precompress-assets',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const item of Object.values(bundle)) {
          if (!/^assets\/[\w-]+\.(js|css)$/.test(item.fileName)) continue
          const source = Buffer.from(item.type === 'chunk' ? item.code : item.source)
          if (source.length < 4096) continue
          const compressed = brotliCompressSync(source, { params: {
            [constants.BROTLI_PARAM_MODE]: constants.BROTLI_MODE_TEXT,
            [constants.BROTLI_PARAM_QUALITY]: 11,
          } })
          this.emitFile({ type: 'asset', fileName: item.fileName + '.br', source: compressed })
        }
      },
    },
  }
}
