export const EVENT_ICON_NAMES: readonly ['Newspaper', 'Globe2', 'Landmark', 'Handshake', 'Swords', 'ShieldAlert', 'Scale', 'Vote', 'Users', 'HeartPulse', 'CloudLightning', 'Building2', 'Banknote', 'TrendingUp', 'Factory', 'Cpu', 'Bot', 'Code2', 'FlaskConical', 'Rocket', 'Database', 'Network', 'Megaphone', 'Sparkles']
export type EventIconName = typeof EVENT_ICON_NAMES[number]
export const DEFAULT_EVENT_ICON: 'Newspaper'
export function normalizeEventIcon(value: unknown): EventIconName
