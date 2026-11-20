import type { Event } from '../src/types'

export const fallbackCount: number
export const briefCount: number
export const featureCount: number
export function homeEventKeys(event: Event): string[]
export function pickHomeHighlights<T extends Event>(events: T[]): T[]
