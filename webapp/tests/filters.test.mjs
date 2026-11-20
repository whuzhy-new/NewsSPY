import test from 'node:test'
import assert from 'node:assert/strict'
import { filterNews, blankFilters, csvText, formatDate } from '../src/lib.ts'
import { analysisScope } from '../src/analysis.ts'
import { newsSearchURL, searchFiltersFromURL, searchFiltersToURL, validSearchRange } from '../src/search.ts'
const item = (uid, partial = {}) => ({ uid, newsID: uid, categories: ['global'], classification_status: 'classified', media: 'Reuters', title: 'Global economy', translated_title: '全球经济与贸易', body: 'Market news', translated_body: '关税政策变化', publish_time: '2025-11-18 19:05', news_img: '', url: 'https://example.com', ...partial })
const news = [item('one'), item('two', { categories: ['finance'], media: '财新', translated_title: '半导体技术', translated_body: '科技产业发展', title: 'Semiconductors', publish_time: '2025-11-19 08:10' })]
const filters = partial => ({ ...blankFilters, ...partial })
test('empty filters retain all records', () => assert.equal(filterNews(news, filters({})).length, 2))
test('analysis retains prior-period candidates under the same non-date filters and uses an exclusive end after the selected minute', () => {
  const records=[...news,item('earlier',{publish_time:'2025-11-17 19:05'})]
  const scope=analysisScope(records,filters({media:['Reuters'],startDate:'2025-11-18',endDate:'2025-11-18',startTime:'19:05',endTime:'19:05'}))
  assert.deepEqual(scope.population.map(row=>row.uid),['one','earlier'])
  assert.equal(scope.range.start,'2025-11-18 19:05:00')
  assert.equal(scope.range.end,'2025-11-18T11:06:00.000Z')
})
test('analysis preserves standalone recurring time filters without inventing a date interval', () => {
  const scope=analysisScope(news,filters({startTime:'08:00',endTime:'09:00'}))
  assert.equal(scope.range,undefined)
  assert.deepEqual(scope.population.map(row=>row.uid),['two'])
})
test('one search field matches words across original and translated fields', () => {
  assert.deepEqual(filterNews(news, filters({ query: 'ＥＣＯＮＯＭＹ　关税' })).map(n => n.uid), ['one'])
  assert.deepEqual(filterNews(news, filters({ query: '  关税  ' })).map(n => n.uid), ['one'])
})
test('keyword relevance favors titles and understands phrases, separators, exclusions and English word boundaries', () => {
  const reports = [
    item('inside-word', { title: 'The bank said', translated_title: '', body: 'Chip stocks fell', translated_body: '', publish_time: '2025-11-19 08:15' }),
    item('in-body', { title: 'Technology firms', translated_title: '', body: 'AI chip imports rise', translated_body: '', publish_time: '2025-11-19 08:10' }),
    item('in-title', { title: 'AI chip manufacturing', translated_title: 'AI芯片制造', body: '', translated_body: '', publish_time: '2025-11-18 08:10' }),
    item('not-phrase', { title: 'AI demand rises', translated_title: '', body: 'The new chip arrives', translated_body: '' }),
  ]
  const ids = query => filterNews(reports, filters({ query })).map(row => row.uid)
  assert.deepEqual(ids('AI chip'), ['in-title', 'not-phrase', 'in-body'])
  assert.deepEqual(ids('「AI chip」 -imports'), ['in-title'])
  assert.deepEqual(ids('ＡＩ，芯片 -“chip imports”'), ['in-title'])
  assert.deepEqual(ids('chip -AI'), ['inside-word'])
  assert.deepEqual(ids('AI -manufacturing'), ['not-phrase', 'in-body'])
})
test('legacy multi-keyword URLs retain their behavior until the query changes', () => {
  const params = new URLSearchParams('topic=trade&q=Global+economy&q=半导体&logic=OR')
  const value = searchFiltersFromURL(params)
  assert.equal(filterNews(news, value).length, 2)
  const edited = searchFiltersToURL(params, { ...value, query: '关税 贸易', legacyKeywords: undefined })
  assert.deepEqual(edited.getAll('q'), ['关税 贸易'])
  assert.equal(edited.has('logic'), false)
  assert.equal(edited.get('topic'), 'trade')
})
test('ordinary and advanced search share a URL and valid date filters', () => {
  assert.equal(newsSearchURL('  关税  '), '/archive?q=%E5%85%B3%E7%A8%8E')
  const params = new URLSearchParams('from=2025-02-30&to=2025-11-18&after=19:05&before=19:04&category=global&category=unknown&media=Reuters')
  const value = searchFiltersFromURL(params)
  assert.equal(value.startDate, '')
  assert.deepEqual(value.categories, ['global'])
  assert.deepEqual(searchFiltersFromURL(searchFiltersToURL(params, value)), value)
  assert.equal(validSearchRange({ ...value, startDate: value.endDate }), false)
})
test('category filters work without a media selection', () => assert.deepEqual(filterNews(news, filters({ categories: ['finance'] })).map(n => n.uid), ['two']))
test('media selection intersects category selection', () => assert.equal(filterNews(news, filters({ categories: ['finance'], media: ['Reuters'] })).length, 0))
test('date-time endpoints include both boundary minutes', () => assert.equal(filterNews(news, filters({ startDate: '2025-11-18', endDate: '2025-11-18', startTime: '19:05', endTime: '19:05' })).length, 1))
test('date-only end includes the full day', () => assert.equal(filterNews(news, filters({ endDate: '2025-11-18' })).length, 1))
test('standalone time range applies to each day', () => assert.deepEqual(filterNews(news, filters({ startTime: '08:00', endTime: '09:00' })).map(n => n.uid), ['two']))
test('CSV includes BOM, escapes quotes and preserves multiline body', () => {
  const text = csvText([item('one', { title: '"quoted", title', body: 'first\nsecond', translated_title: '=SUM(1,2)' })])
  assert.ok(text.startsWith('\uFEFFnewsID,')); assert.ok(text.includes('"""quoted"", title"')); assert.ok(text.includes('"first\nsecond"')); assert.ok(text.includes('"\'=SUM(1,2)"'))
})
test('date display uses Beijing time with a stable historical year', () => assert.match(formatDate('2025-11-18 19:05'), /2025.*11.*18.*19:05/))

test('AI dynamics can be selected and intersected with its original publisher', () => {
  const ai = item('ai-story', { categories: ['ai'], media: '量子位', translated_title: '新模型发布' })
  const all = [...news, ai]
  assert.deepEqual(filterNews(all, filters({ categories: ['ai'] })).map(n => n.uid), ['ai-story'])
  assert.deepEqual(filterNews(all, filters({ categories: ['ai'], media: ['量子位'] })).map(n => n.uid), ['ai-story'])
  assert.deepEqual(filterNews(all, filters({ categories: ['ai'], media: ['财新'] })), [])
})


test('multi-label news matches either category and remains unique under combined filters', () => {
  const article = item('shared', { categories: ['finance','ai'] })
  for (const categories of [['finance'],['ai'],['finance','ai']]) assert.deepEqual(filterNews([article], filters({ categories })).map(row=>row.uid), ['shared'])
  assert.match(csvText([article]), /finance\|ai/)
})

test('pending and classified but unassigned news remain separately discoverable', () => {
  const pending=item('pending',{categories:[],classification_status:'pending'})
  const outside=item('outside',{categories:[],classification_status:'classified'})
  assert.deepEqual(filterNews([pending,outside],filters({classification:'pending'})),[pending])
  assert.deepEqual(filterNews([pending,outside],filters({classification:'unassigned'})),[outside])
})
