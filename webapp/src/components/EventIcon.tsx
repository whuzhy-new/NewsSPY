import { Newspaper, Globe2, Landmark, Handshake, Swords, ShieldAlert, Scale, Vote, Users, HeartPulse, CloudLightning, Building2, Banknote, TrendingUp, Factory, Cpu, Bot, Code2, FlaskConical, Rocket, Database, Network, Megaphone, Sparkles, type LucideIcon } from 'lucide-react'
import { normalizeEventIcon, type EventIconName } from '../../shared/event-icons.mjs'

const icons: Record<EventIconName, LucideIcon> = { Newspaper, Globe2, Landmark, Handshake, Swords, ShieldAlert, Scale, Vote, Users, HeartPulse, CloudLightning, Building2, Banknote, TrendingUp, Factory, Cpu, Bot, Code2, FlaskConical, Rocket, Database, Network, Megaphone, Sparkles }
export default function EventIcon({ name }: { name?: string }) {
  const normalized = normalizeEventIcon(name)
  const Icon = icons[normalized]
  return <Icon size={24} strokeWidth={1.65} aria-hidden="true" data-event-icon={normalized} />
}
