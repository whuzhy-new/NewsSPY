import { useEffect, useRef } from 'react'
import * as echarts from 'echarts/core'
import { LineChart, GraphChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent, AriaComponent } from 'echarts/components'
import { SVGRenderer } from 'echarts/renderers'
import type { EChartsCoreOption } from 'echarts/core'
import type { AnalysisReports } from '../analysis-types'
import { useReducedMotion } from './Motion'
echarts.use([LineChart, GraphChart, GridComponent, TooltipComponent, LegendComponent, AriaComponent, SVGRenderer])
export interface ChartSelection { name?: string; dataIndex?: number; seriesIndex?: number; dataType?: string; data?: { ids?: AnalysisReports; name?: string } }
export default function Chart({ option, label, height = 330, onSelect }: { option: EChartsCoreOption; label: string; height?: number; onSelect?: (selection: ChartSelection) => void }) {
  const container = useRef<HTMLDivElement>(null), chart = useRef<echarts.EChartsType | null>(null)
  const reduced = useReducedMotion()
  const select = useRef(onSelect)
  select.current = onSelect
  useEffect(() => {
    if (!container.current) return
    const instance = echarts.init(container.current, undefined, { renderer: 'svg' })
    chart.current = instance
    instance.on('click', event => select.current?.(event as unknown as ChartSelection))
    const observer = new ResizeObserver(() => instance.resize())
    observer.observe(container.current)
    return () => { observer.disconnect(); instance.dispose(); chart.current = null }
  }, [])
  useEffect(() => { chart.current?.setOption({ ...option, animation: !reduced, animationDuration: 420, animationDurationUpdate: 260, animationEasing: 'cubicOut', aria: { enabled: true, label: { description: label } } }, true) }, [option, reduced, label])
  return <div ref={container} className="chart" role="img" aria-label={label} style={{ height }} />
}
