import test from 'node:test'
import assert from 'node:assert/strict'
import { foldEventReprints, foldReprints, indexReprints, selectRelatedReports } from '../src/reprints.ts'

const title = '美民主党称伊朗政权比战前更强大'
const first = {
  uid: 'a', media: '同花顺', title, translated_title: title,
  publish_time: '2026-11-13 12:31', url: 'https://news.10jqka.com.cn/20261113/c681790722.shtml',
  translated_body: '当地时间11月12日，美国众议院民主党领袖杰弗里斯在新闻发布会上再次强调，民主党立场十分明确，即尽一切努力结束对伊朗的战争。他表示，这场战争对美国民众是一场灾难，不仅推高物价，还让美国人感觉更不安全，如今伊朗政权比战前更加强大，美国根本就不该卷入这场战争。国会民主党人一致反对为这场战争追加资金。（CCTV国际时讯）',
}
const second = {
  ...first, uid: 'b', media: '界面新闻', publish_time: '2026-11-13 12:29', url: 'https://www.jiemian.com/article/15330082.html',
  translated_body: '当地时间11月12日，美国众议院民主党领袖杰弗里斯在一场新闻发布会上再次强调，民主党的立场十分明确，那就是尽一切努力结束对伊朗的战争。杰弗里斯说，这场战争对美国民众来说就是一场灾难，不仅推高物价，还让美国人反而感觉更不安全，而如今伊朗政权却比战前更加强大，美国根本就不该卷入这场战争，国会民主党人一致反对为这场战争追加资金。（CCTV国际时讯）',
}

test('the reported pair folds with both original links and leaves the input intact', () => {
  const input = Object.freeze([Object.freeze(first), Object.freeze(second)])
  const result = foldReprints(input)
  assert.deepEqual(result.cards, [first])
  assert.deepEqual(result.sources.get('a').map(row => row.url), [first.url, second.url])
  assert.equal(input.length, 2)
})

test('a clipped lead folds with the full summary in either order, including minor wording changes', () => {
  for (const lead of [first.translated_body, second.translated_body]) {
    const excerpt = { ...second, translated_body: lead.slice(0, 72) + '…' }
    for (const [earlier, later] of [[first, excerpt], [excerpt, first]]) {
      const result = foldReprints([earlier, later])
      assert.deepEqual(result.cards, [earlier])
      assert.deepEqual(result.sources.get(earlier.uid), [earlier, later])
    }
  }
})

test('a clipped lead cannot join full summaries that describe different developments', () => {
  const lead = first.translated_body.slice(0, 58)
  const excerpt = { ...first, translated_body: lead }
  const full = { ...second, translated_body: first.translated_body }
  const different = { ...second, uid: 'c', media: '其他媒体', translated_body: lead +
    '众议院当天随后通过了新一轮军事行动拨款，相关措施获多名民主党议员支持。白宫宣布将增派舰艇，并要求有关部门下周提交行动计划。国会将在收到计划后安排公开听证，并邀请国防官员说明预算和部署范围。' }
  const result = foldReprints([excerpt, full, different])
  assert.deepEqual(result.cards, [excerpt, different])
  assert.deepEqual(result.sources.get(excerpt.uid), [excerpt, full])
})

test('Chinese headline commas and spacing do not split one reprint group', () => {
  const title = '市场监管总局等三部门联合印发通知，深化拓展企业信息变更等四项“一件事”'
  const body = '近日，市场监管总局、住房城乡建设部、国家医保局联合印发《关于拓展企业信息变更等四项“一件事”办理事项的通知》，聚焦经营主体全生命周期高频办事需求，在前期实现企业信息变更、企业注销登记、个体工商户转型为企业、企业迁移登记等“一件事”集成办理基础上，进一步拓展关联办理事项，实现“一次申请、一窗受理、一网通办、一次办结”，持续优化营商环境，增强经营主体获得感。'
  const input = [
    { uid: 'jiemian', media: '界面新闻', translated_title: title, translated_body: body,
      url: 'https://www.jiemian.com/article/15330015.html', publish_time: '2026-11-13 12:06' },
    { uid: 'ths', media: '同花顺', translated_title: title.replace('，', ' '),
      translated_body: body.replace('近日，', '').replace('联合印发', '近日联合印发') + '（财联社）',
      url: 'https://news.10jqka.com.cn/20261113/c681789428.shtml', publish_time: '2026-11-13 12:03' },
    { uid: 'cls', media: '财联社', translated_title: title.replace('，', ''), translated_body: body,
      url: 'https://www.cls.cn/detail/2533573', publish_time: '2026-11-13 12:02' },
  ]
  const result = foldReprints(input)
  assert.deepEqual(result.cards, [input[0]])
  assert.deepEqual(result.sources.get('jiemian').map(row => row.url), input.map(row => row.url))
})

test('headline formatting normalization preserves changes in meaning and numbers', () => {
  for (const [left, right] of [
    ['企业信息变更，三部门发布通知', '企业信息变更 三部门征求意见'],
    ['美股小幅高开，英伟达反弹1.6%', '美股小幅高开 英伟达反弹16%'],
    ['美国发布数据，出口金额1,600亿美元', '美国发布数据 出口金额1,800亿美元'],
    ['公司发布AI新模型，性能提升', '公司发布A I新模型 性能提升'],
  ]) {
    assert.equal(foldReprints([
      { ...first, translated_title: left },
      { ...second, translated_title: right },
    ]).cards.length, 2)
  }
})

test('related reports fold the 粤车南下 reprints despite missing title punctuation, before limiting the preview', () => {
  const body = '今年11月15日是「粤车南下」政策实施满一周年的日子。据港珠澳大桥边检站数据，政策落地至今，经港珠澳大桥珠海公路口岸出入境「粤车南下」车辆超4.1万辆次。经边检备案司机数量已达2.6万人，备案车辆已达2.6万辆。'
  const earliest = { ...first, translated_title: '粤车南下」一周年 港珠澳大桥出入境车辆超4.1万辆次',
    translated_body: body + '（新华社）', publish_time: '2026-11-15 21:24' }
  const latest = { ...second, translated_title: '「粤车南下」一周年，港珠澳大桥出入境车辆超4.1万辆次',
    translated_body: body + '（新华社）', publish_time: '2026-11-15 21:32' }
  const middle = { ...latest, uid: 'c', media: '财联社', url: 'https://www.cls.cn/detail/2534764',
    translated_title: latest.translated_title.replace('，', ' '), translated_body: body, publish_time: '2026-11-15 21:31' }
  const distinct = { ...middle, uid: 'd', translated_title: latest.translated_title.replace('4.1', '41'),
    translated_body: body.replace('4.1', '41'), publish_time: '2026-11-15 21:20' }
  const reports = [latest, middle, earliest, distinct]
  const group = { report: earliest, sources: [earliest, middle, latest] }
  assert.deepEqual(selectRelatedReports(reports, [latest, middle, latest]), [group])
  assert.deepEqual(selectRelatedReports(reports, []), [group, { report: distinct, sources: [distinct] }])
  const folded = foldReprints(reports)
  assert.deepEqual(folded.cards, [latest, distinct])
  assert.deepEqual(selectRelatedReports([], [earliest], indexReprints(folded.sources)), [group])
})

test('the Berkshire flash folds when the reprint repeats the headline and credits the original outlet', () => {
  const title = 'TD Cowen将伯克希尔哈撒韦的目标价从529美元上调至556美元'
  const original = {
    uid: 'cls', media: '财联社', translated_title: title + '。', translated_body: '', body: title + '。',
    url: 'https://www.cls.cn/detail/2534274', publish_time: '2026-11-13 23:54',
  }
  const reprint = {
    uid: 'ths', media: '同花顺', translated_title: title, translated_body: title + '。 （财联社）',
    url: 'https://news.10jqka.com.cn/20261113/c681820506.shtml', publish_time: '2026-11-13 23:54',
  }
  for (const source of [original, { ...original, body: '' }]) {
    const result = foldReprints([source, reprint])
    assert.deepEqual(result.cards, [source])
    assert.deepEqual(result.sources.get(source.uid).map(row => row.url), [source.url, reprint.url])
  }

  for (const distinct of [
    { ...reprint, translated_title: title.replace('556', '565') },
    { ...reprint, translated_body: title.replace('556', '565') + '。（财联社）' },
    { ...reprint, translated_body: title + '。（其他媒体）' },
    { ...reprint, translated_body: title },
  ]) assert.equal(foldReprints([{ ...original, body: '' }, distinct]).cards.length, 2)
  assert.equal(foldReprints([original, { ...reprint, translated_body: title.replace('556', '565') + '。（财联社）' }]).cards.length, 2)
})

test('same headline alone, short or missing summaries, and same-media entries are not folded', () => {
  for (const changes of [
    { translated_body: '经济数据报告提到本月就业和通胀的变化，同时公布了住房、消费和国际贸易方面的多项数字。分析师预计这将影响下一季度的财政预算。' },
    { translated_body: '快讯，详见原文。' },
    { translated_body: '' },
    { media: first.media },
    { url: 'javascript:void(0)' },
    { translated_title: title + '？' },
  ]) assert.equal(foldReprints([first, { ...second, ...changes }]).cards.length, 2)
  assert.equal(foldReprints([
    first, { ...second, translated_title: title + ' ', translated_body: '快讯，详见原文。' },
  ]).cards.length, 2)
})

test('the full group stays inside the six-hour window even when adjacent entries are closer', () => {
  const middle = { ...second, publish_time: '2026-11-13 08:31' }
  const earlier = { ...second, uid: 'c', media: '其他媒体', publish_time: '2026-11-13 04:31' }
  const result = foldReprints([first, middle, earlier])
  assert.deepEqual(result.cards.map(row => row.uid), ['a', 'c'])
  assert.deepEqual(result.sources.get('a').map(row => row.uid), ['a', 'b'])
})

test('the event timeline folds headline-only reprints into the earliest row and keeps both sources', () => {
  const headline = '輝達財務長暫代執行長 美媒：黃仁勳曾斥只會彙報數字'
  const translated = '英伟达财务长暂代执行长 美媒：黄仁勋曾斥只会汇报数字'
  const early = { ...first, uid: 'cna', title: headline, translated_title: translated, translated_body: '',
    media: '中央社', publish_time: '2026-11-14 18:42' }
  const late = { ...second, uid: 'udn', title: headline, translated_title: translated, translated_body: '',
    media: 'UDN', publish_time: '2026-11-14 19:04' }
  const distinct = { ...late, uid: 'hk01', media: 'HK01', publish_time: '2026-11-14 19:01',
    title: '黄仁勋辞职后首次露面', translated_title: '黄仁勋辞职后首次露面' }
  const input = Object.freeze([late, distinct, early])
  const result = foldEventReprints(input)
  assert.deepEqual(result.cards, [distinct, early])
  assert.deepEqual(result.sources.get(early.uid), [early, late])
  assert.equal(result.representatives.get(late.uid), early)
  assert.equal(result.representatives.get(early.uid), early)
  assert.equal(foldReprints(input).cards.length, 3)

  const differentOriginal = { ...late, title: headline + '？' }
  const differentTime = { ...late, publish_time: '2026-11-15 01:00' }
  for (const other of [differentOriginal, differentTime]) assert.equal(foldEventReprints([early, other]).cards.length, 2)
})
