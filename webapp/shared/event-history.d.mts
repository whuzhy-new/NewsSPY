export interface EventHistoryFilters { query: string; start: string; end: string }
export function eventHistoryFilters(params: URLSearchParams): EventHistoryFilters
export function eventHistoryParams(filters: EventHistoryFilters): URLSearchParams
export function filterEventHistory<T extends { name?: string; incident: string; description: string; progressAt?: string | null; lastSeen?: string }>(events: T[], filters: EventHistoryFilters): T[]
