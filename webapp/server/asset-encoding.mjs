const assetName = /^\/([\w-]+\.(?:js|css))$/

export function serveBrotliAssets(root) {
  return (req, res, next) => {
    const asset = assetName.exec(req.path)?.[1]
    if (!asset || !['GET', 'HEAD'].includes(req.method)) return next()
    res.vary('Accept-Encoding')
    if (req.acceptsEncodings('br', 'identity') !== 'br') return next()
    res.sendFile(asset + '.br', {
      root, immutable: true, maxAge: '1y',
      headers: {
        'Content-Encoding': 'br',
        'Content-Type': asset.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/javascript; charset=utf-8',
      },
    }, error => {
      if (error?.code === 'ENOENT' && !res.headersSent) return next()
      if (error) next(error)
    })
  }
}
