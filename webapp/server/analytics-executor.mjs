import { Worker } from 'node:worker_threads'

const timeoutMs = 25000
const waitingLimit = 4
const unavailable = () => Object.assign(new Error('新闻分析暂时无法完成，请重试。'), { status: 503 })

function createQueue() {
  const waiting = []
  let worker
  let active
  let timer

  function finish(error, snapshot) {
    clearTimeout(timer)
    const job = active
    active = undefined
    if (error) job.reject(error)
    else job.resolve(snapshot)
  }

  function fail(source, error) {
    if (worker !== source) return
    worker = undefined
    console.error('新闻分析线程退出：', error.message)
    if (active) finish(unavailable())
    for (const job of waiting.splice(0)) job.reject(unavailable())
    void source.terminate()
  }

  function start() {
    while (waiting.length && waiting[0].deadline <= Date.now()) waiting.shift().reject(unavailable())
    if (!waiting.length) {
      worker?.unref()
      return
    }
    active = waiting.shift()
    if (!worker) {
      try {
        worker = new Worker(new URL('./analytics-worker.mjs', import.meta.url))
      } catch (error) {
        console.error('新闻分析线程无法启动：', error.message)
        finish(unavailable())
        for (const job of waiting.splice(0)) job.reject(unavailable())
        return
      }
      const source = worker
      source.on('error', error => fail(source, error))
      source.on('exit', code => fail(source, new Error(`exit ${code}`)))
      source.on('messageerror', error => fail(source, error))
      source.on('message', ({ json, expiresAt, status, error }) => {
        if (source !== worker || !active) return
        finish(error ? Object.assign(new Error(error), { status }) : null, { json, expiresAt })
        start()
      })
    }
    const source = worker
    source.ref()
    timer = setTimeout(() => fail(source, new Error('分析超时')), Math.max(1, active.deadline - Date.now()))
    try {
      source.postMessage(active.input)
      active.input = undefined
    } catch (error) {
      fail(source, error)
    }
  }

  return input => new Promise((resolve, reject) => {
    if (waiting.length >= waitingLimit) { reject(unavailable()); return }
    waiting.push({ input, resolve, reject, deadline: Date.now() + timeoutMs })
    if (!active) start()
  })
}

const recent = createQueue()
const full = createQueue()

export async function computeAnalytics(news, options, filters, indexed = false) {
  const result = await enqueue(news, options, { filters, indexed })
  return result.json
}

export function computePreparedAnalytics(news, period, now) {
  return enqueue(news, { period, now }, { indexed: true, prepared: true })
}

function enqueue(news, options, fields) {
  return (options.period === '24h' ? recent : full)({
    news, ...fields, options: { ...options, now: options.now ?? Date.now() },
  })
}
