import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const hour = 60 * 60 * 1000
const day = 24 * hour
const secondInShanghai = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium',
})

export const newsId = name => createHash('sha256').update(name).digest('hex').slice(0, 24)
export const eventIds = {
  headline: '9ba0ddc2-3cc4-4ef1-9d37-11ed6a9f22f6',
  briefing: '511ae19d-e3c1-4763-8800-d29d751af440',
  boundary: '5aa11f4e-3f39-4b51-9476-8eb32ea3efb6',
  expired: 'c644960d-8297-4c2a-a4b6-8a366892052e',
  fallback: 'a68455b6-3f1f-4d3d-a9aa-21514b4647f2',
  finance: 'faafbc32-5801-49b3-8bdb-f281d3f51fd5',
}
export const credentials = {
  reader: { username: 'reader', password: 'acceptance-reader-password' },
  other: { username: 'other-reader', password: 'acceptance-other-password' },
}

function openPool(root, schema, now) {
  const db = new DatabaseSync(path.join(root, 'newslist/news.sqlite'))
  db.exec(schema)
  db.exec("INSERT INTO pool_meta VALUES ('category_schema','2')")
  const insert = db.prepare(`
    INSERT INTO news (uid, newsID, title, translated_title, media, publish_time, body, translated_body,
      news_img, url, canonical_url, classification_status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 'classified', ?, ?)
  `)
  const categorize = db.prepare('INSERT INTO news_categories VALUES (?, ?)')
  const stamp = secondInShanghai.format(now).slice(0, 16)
  const seed = (name, title, age, { media = '中央社', category = 'taiwan', seconds = false } = {}) => {
    const time = secondInShanghai.format(now - age)
    const date = seconds ? time.replace(' ', 'T') + '+08:00' : time.slice(0, 16)
    const url = `https://example.org/reports/${name}`
    const summary = `${title}的报道内容`
    insert.run(newsId(name), name, title, title, media, date, summary, summary, url, url, stamp, stamp)
    categorize.run(newsId(name), category)
  }
  seed('lead', '九合一选举举行辩论', hour)
  seed('tie-a', '九合一选举候选人公布政见', 2 * hour)
  seed('tie-b', '九合一选举公布登记人数', 2 * hour)
  seed('other-media', '九合一选举地方组织说明', 3 * hour, { media: '联合报' })
  seed('other-topic', '地方交通建设预算通过', 4 * hour)
  seed('other-category', '九合一选举影响市场展望', 5 * hour, { category: 'finance' })
  seed('boundary', '九合一选举七天边界内', 7 * day)
  seed('expired', '九合一选举七天边界外', 7 * day + 1000, { seconds: true })
  seed('future', '九合一选举未来报道', -hour)
  db.close()
}

function openEventData(root, now, readEventLibrary) {
  const file = path.join(root, 'newslist/events.sqlite')
  readEventLibrary(file)
  const db = new DatabaseSync(file)
  db.exec("INSERT INTO event_run VALUES (1, '{}')")
  const event = db.prepare(`
    INSERT INTO events (id, lucide, incident, description, first_seen, last_seen, global_rank, name, progress_at)
    VALUES (?, 'Newspaper', ?, ?, ?, ?, NULL, ?, ?)
  `)
  const category = db.prepare('INSERT INTO event_categories VALUES (?, ?, 1)')
  const link = db.prepare('INSERT INTO event_news VALUES (?, ?)')
  const lead = db.prepare('INSERT INTO event_incident_news VALUES (?, ?, 1)')
  const stamp = value => secondInShanghai.format(value).slice(0, 16)
  const seed = (key, name, title, age, reports, categoryKey = 'taiwan') => {
    const time = age === 7 * day + 1000
      ? secondInShanghai.format(now - age).replace(' ', 'T') + '+08:00'
      : age === null ? null : stamp(now - age)
    event.run(eventIds[key], title, `${title}的事件摘要`, stamp(now - 30 * day), stamp(now), name, time)
    category.run(eventIds[key], categoryKey)
    for (const report of reports) link.run(eventIds[key], newsId(report))
    if (reports[0]) lead.run(eventIds[key], newsId(reports[0]))
  }
  seed('headline', '九合一选举电视辩论', '新北市长选举辩论结束', hour, ['lead', 'expired'])
  seed('briefing', '九合一选举政见说明会', '候选人公布市政方案', 2 * hour, ['tie-a'])
  seed('boundary', '九合一选举时程', '选举机关发布通知', 7 * day, ['boundary'])
  seed('expired', '九合一选举历史活动', '旧活动结束', 7 * day + 1000, ['expired'])
  seed('fallback', '旧版九合一选举事件', '地方组织举行说明会', null, ['other-media'])
  seed('finance', '九合一选举市场反应', '市场波动', 5 * hour, ['other-category'], 'finance')
  db.close()
}

export async function startFixture({ now, redirectUris, port = 0 } = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'newsspy-oauth-'))
  process.env.NEWSSPY_DATA_ROOT = root
  process.env.NODE_ENV = 'test'
  delete process.env.NEWSSPY_PUBLIC_ORIGIN
  process.env.NEWSSPY_OAUTH_CLIENTS = JSON.stringify([{
    id: 'test-client', name: '测试 Agent', redirectUris,
  }])
  let server
  try {
    await mkdir(path.join(root, 'newslist'))
    await mkdir(path.join(root, 'resources'))
    await mkdir(path.join(root, 'logging'))
    await writeFile(path.join(root, 'resources/replacement_for_translation.csv'), 'Traditional,Simplified\n')
    await writeFile(path.join(root, 'resources/news_logos.csv'), 'Source,LogoURL\n')
    await writeFile(path.join(root, 'logging/crawler_log.csv'), 'time,file,amount,status\n')
    const schema = await readFile(new URL('../../shared/news-schema.sql', import.meta.url), 'utf8')
    const { readEventLibrary } = await import('../../server/event-library.mjs')
    openPool(root, schema, now)
    openEventData(root, now, readEventLibrary)
    const { openAccounts } = await import('../../server/accounts.mjs')
    const accounts = openAccounts(root)
    try {
      for (const { username, password } of Object.values(credentials)) await accounts.create(username, password, 'reader')
    } finally {
      accounts.close()
    }
    const { app } = await import('../../server/index.mjs')
    server = app.listen(port, '127.0.0.1')
    await once(server, 'listening')
    const origin = `http://127.0.0.1:${server.address().port}`
    return {
      origin,
      async close() {
        await new Promise(resolve => server.close(resolve))
        await rm(root, { recursive: true, force: true })
      },
    }
  } catch (error) {
    server?.close()
    await rm(root, { recursive: true, force: true })
    throw error
  }
}
