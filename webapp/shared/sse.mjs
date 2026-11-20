// Read SSE independently of TCP boundaries, including split UTF-8 and CRLF.
export async function* readSSE(body) {
  const reader = body.getReader(), decoder = new TextDecoder()
  let pending = '', event = 'message', data = []
  const line = text => {
    if (!text) {
      const frame = data.length ? { event, data: data.join('\n') } : null
      event = 'message'; data = []
      return frame
    }
    if (text.startsWith(':')) return null
    const separator = text.indexOf(':')
    const field = separator === -1 ? text : text.slice(0, separator)
    let value = separator === -1 ? '' : text.slice(separator + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') event = value || 'message'
    if (field === 'data') data.push(value)
    return null
  }
  try {
    while (true) {
      const { value, done } = await reader.read()
      pending += done ? decoder.decode() : decoder.decode(value, { stream: true })
      while (true) {
        const index = pending.search(/[\r\n]/)
        if (index === -1 || (!done && pending[index] === '\r' && index === pending.length - 1)) break
        const text = pending.slice(0, index)
        const length = pending[index] === '\r' && pending[index + 1] === '\n' ? 2 : 1
        pending = pending.slice(index + length)
        const frame = line(text)
        if (frame) yield frame
      }
      if (done) {
        if (pending) line(pending)
        const frame = line('')
        if (frame) yield frame
        break
      }
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
