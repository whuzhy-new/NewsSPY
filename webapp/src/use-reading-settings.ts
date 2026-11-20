import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import type { NewsView } from './types'

type Settings = { view: NewsView; summary: boolean; images: boolean; fold: boolean }
const history = new Map<string, Settings>()

/** Keep display options with the history entry that opened a report. */
export function useReadingSettings(defaultImages: boolean) {
  const { key } = useLocation()
  const [settings, setSettings] = useState<Settings>(() => history.get(key) ?? { view: 'list', summary: true, images: defaultImages, fold: true })
  useEffect(() => {
    history.set(key, settings)
    if (history.size > 20) history.delete(history.keys().next().value!)
  }, [key, settings])
  return { ...settings,
    setView: (view: NewsView) => setSettings(current => ({ ...current, view })),
    setSummary: (summary: boolean) => setSettings(current => ({ ...current, summary })),
    setImages: (images: boolean) => setSettings(current => ({ ...current, images })),
    setFold: (fold: boolean) => setSettings(current => ({ ...current, fold })),
  }
}
