const references = new WeakMap()
const combinedReports = new WeakMap()
const reportField = name => name === 'ids' || name === 'previousIds'

function mapReportFields(value, map) {
  if (Array.isArray(value)) return value.map(item => mapReportFields(item, map))
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).map(([name, field]) => [
    name, reportField(name) ? map(field) : mapReportFields(field, map),
  ]))
}

export function packAnalysis(analysis) {
  const reportIds = []
  const indexes = new Map()
  const groups = []
  function addGroup(ids) {
    return groups.push(ids.map(id => {
      const index = indexes.get(id)
      if (index !== undefined) return index
      indexes.set(id, reportIds.length)
      return reportIds.push(id) - 1
    })) - 1
  }
  const statistics = mapReportFields(analysis, addGroup)
  const similar = addGroup([...new Set(analysis.groups.flatMap(group => group.ids))])
  return { encoding: 'indexed', statistics, reportIds, groups, similar }
}

export const analysisPreviewGroupLimit = 6

export function summarizeAnalysis(packet, preview = false) {
  const { statistics, groups, similar } = packet
  if (preview) {
    return { encoding: 'summary', deferred: true, statistics: {
      ...statistics, groups: statistics.groups.slice(0, analysisPreviewGroupLimit),
      words: [], nodes: [], links: [],
    }, groupSizes: groups.map(group => group.length), similar }
  }
  return { encoding: 'summary', statistics, groupSizes: groups.map(group => group.length), similar }
}

export function packAnalysisDetail(packet, view) {
  const { groups, words, nodes, links } = packet.statistics
  const statistics = view === 'groups' ? { groups } : { words, nodes, links }
  return { statistics, groupSizes: packet.groups.map(group => group.length) }
}

const summaryDecoder = packet => group => ({
  sample: packet.sample, group, count: packet.groupSizes[group],
})

export function unpackAnalysisDetail(packet, sample) {
  return mapReportFields(packet.statistics, summaryDecoder({ ...packet, sample }))
}

export function unpackAnalysis(packet) {
  if (packet.encoding !== 'indexed' && packet.encoding !== 'summary') return packet
  const decode = packet.encoding === 'summary' ? summaryDecoder(packet) : group => {
    const ids = packet.groups[group].map(index => packet.reportIds[index])
    if (packet.sample) references.set(ids, { sample: packet.sample, group })
    return ids
  }
  const analysis = mapReportFields(packet.statistics, decode)
  if (packet.deferred) analysis.deferred = true
  combinedReports.set(analysis, decode(packet.similar))
  return analysis
}

export const analysisSampleRef = ids => references.get(ids)
export const similarReportIds = analysis => combinedReports.get(analysis) ??
  [...new Set(analysis.groups.flatMap(group => group.ids))]
