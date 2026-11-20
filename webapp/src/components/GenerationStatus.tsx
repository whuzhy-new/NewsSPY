import { AlertCircle, Check, LoaderCircle, Square } from 'lucide-react'
import type { GenerationPhase } from '../ai-stream'

export default function GenerationStatus({ phase, message, onStop }: { phase: GenerationPhase; message: string; onStop: () => void }) {
  if (phase === 'idle') return null
  const active = !['complete', 'stopped', 'failed'].includes(phase)
  const Icon = active ? LoaderCircle : phase === 'complete' ? Check : phase === 'failed' ? AlertCircle : Square
  return <div className={`generation-status ${phase}`}>
    <Icon size={16} className={active ? 'spin' : ''} /><span role="status">{message}</span>
    {active && <button className="text-button ai-stop" disabled={phase === 'saving'} onClick={onStop}><Square size={13} />停止生成</button>}
  </div>
}
