import { useState } from 'react'
import { originalReportUrl } from '../reprints'

export function findReportPhoto<T extends { news_img: string }>(reports: readonly T[], failed: ReadonlySet<string>) {
  for (const report of reports) {
    const image = originalReportUrl(report.news_img)
    if (image && !failed.has(image)) return { report, image }
  }
  return null
}

export function useReportPhotoFailures() {
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set())
  function markFailed(image: string) {
    setFailedImages(previous => previous.has(image) ? previous : new Set(previous).add(image))
  }
  return { failedImages, markFailed }
}

export default function useReportPhoto<T extends { news_img: string }>(reports: readonly T[]) {
  const { failedImages, markFailed } = useReportPhotoFailures()
  const photo = findReportPhoto(reports, failedImages)
  return photo && { ...photo, onError: () => markFailed(photo.image) }
}
