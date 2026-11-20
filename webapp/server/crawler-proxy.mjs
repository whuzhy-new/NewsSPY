import { execFile } from 'node:child_process'
import { isIP } from 'node:net'
import { promisify } from 'node:util'

const run = promisify(execFile)

export function createCrawlerProxy() {
  const { NEWSSPY_PROXY_CONTROLLER: controller, NEWSSPY_PROXY_URL: proxy, NEWSSPY_PROXY_SECRET: secret } = process.env
  if (!controller && !proxy && !secret) return null
  for (const value of [controller, proxy]) {
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(value ?? '')) throw new Error('采集代理及控制器必须使用本机回环地址。')
  }
  if (!secret) throw new Error('缺少采集代理控制器密钥。')
  const endpoint = `${controller}/proxies/NewsSPY`
  const headers = { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }
  let lastIP
  return {
    url: proxy,
    async rotate(signal) {
      const request = (options = {}) => fetch(endpoint, { headers, signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), ...options })
      const response = await request()
      if (!response.ok) throw new Error('采集代理控制器暂时不可用。')
      const { all, now } = await response.json()
      if (!Array.isArray(all) || all.length < 2) throw new Error('采集代理至少需要两个节点。')
      const index = all.indexOf(now)
      const candidates = index < 0 ? all : [...all.slice(index + 1), ...all.slice(0, index)]
      for (const name of candidates) {
        const selected = await request({ method: 'PUT', body: JSON.stringify({ name }) })
        if (!selected.ok) continue
        try {
          const { stdout } = await run('curl', ['-fsS', '--noproxy', '', '--max-time', '6', '--proxy', proxy, 'https://api.ipify.org'], { signal, maxBuffer: 4096 })
          const ip = stdout.trim()
          if (!isIP(ip) || ip === lastIP) continue
          lastIP = ip
          return
        } catch { signal.throwIfAborted() }
      }
      throw new Error('暂未找到可用的新代理出口，本轮采集已跳过。')
    },
  }
}
