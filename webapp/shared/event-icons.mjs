// One allowlist is shared by prompts, persistence and the streaming UI.
export const EVENT_ICON_NAMES = Object.freeze([
  'Newspaper', 'Globe2', 'Landmark', 'Handshake', 'Swords', 'ShieldAlert',
  'Scale', 'Vote', 'Users', 'HeartPulse', 'CloudLightning', 'Building2',
  'Banknote', 'TrendingUp', 'Factory', 'Cpu', 'Bot', 'Code2',
  'FlaskConical', 'Rocket', 'Database', 'Network', 'Megaphone', 'Sparkles',
])
export const DEFAULT_EVENT_ICON = 'Newspaper'
export function normalizeEventIcon(value) {
  return typeof value === 'string' && EVENT_ICON_NAMES.includes(value.trim()) ? value.trim() : DEFAULT_EVENT_ICON
}
