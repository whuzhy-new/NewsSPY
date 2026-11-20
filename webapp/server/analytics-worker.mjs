import { parentPort } from 'node:worker_threads'
import { filterNews } from '../shared/news-search.mjs'
import { analyzeNews, newsTime } from './analytics.mjs'
import { packAnalysis } from '../shared/analysis-wire.mjs'

parentPort.on('message', ({ news, filters, options, indexed, prepared }) => {
  try {
    const selected = filters ? filterNews(news, filters) : news
    const analysis = analyzeNews(selected, options)
    let expiresAt
    if (prepared) {
      expiresAt = options.period === 'all' && analysis.analyzedCount > 0 ? Number.MAX_SAFE_INTEGER : options.now + 55000
      if (analysis.quality.future) {
        for (const report of selected) {
          const published = newsTime(report.publish_time)
          if (published > options.now && published < expiresAt) expiresAt = published
        }
      }
    }
    parentPort.postMessage({ json: JSON.stringify(indexed ? packAnalysis(analysis) : analysis), expiresAt })
  } catch (error) {
    if (error.status === 400) {
      parentPort.postMessage({ error: error.message, status: 400 })
    } else {
      console.error('新闻分析失败：', error.message)
      parentPort.postMessage({ error: '新闻分析暂时无法完成，请重试。', status: 503 })
    }
  }
})
