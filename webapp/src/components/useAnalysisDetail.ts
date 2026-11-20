import { useEffect, useState } from 'react'
import type { AnalysisDetail } from '../../shared/analysis-wire.mjs'
import { fetchAnalysisDetail } from '../analysis'

export default function useAnalysisDetail<K extends keyof AnalysisDetail>(sample: string | undefined, view: K, active: boolean) {
  const [result, setResult] = useState<{ sample: string; data?: AnalysisDetail[K]; error?: string; expired?: boolean }>()
  const [attempt, setAttempt] = useState(0)
  const current = result?.sample === sample ? result : undefined
  const hasData = Boolean(current?.data)

  useEffect(() => {
    if (!active || !sample || hasData) return
    const controller = new AbortController()
    fetchAnalysisDetail(sample, view, controller.signal)
      .then(data => {
        if (!controller.signal.aborted) setResult({ sample, data })
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ sample, error: (error as Error).message, expired: error.status === 409 })
      })
    return () => controller.abort()
  }, [active, sample, view, hasData, attempt])

  return { data: current?.data, error: current?.error, expired: current?.expired,
    retry: () => { setResult(undefined); setAttempt(value => value + 1) } }
}
