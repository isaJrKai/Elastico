import type { View } from '@/store/use-elastico-store'

export type NavigationGroupId =
  | 'match-centre'
  | 'analysis'
  | 'competitions'
  | 'discover'
  | 'more'

export type NavigationPlacement =
  | 'primary'
  | 'workspace'
  | 'more'
  | 'account'

export interface NavigationItemMeta {
  label: string
  category: string
  placement: NavigationPlacement
  shortcut?: string
  adminOnly?: boolean
}

export const NAVIGATION_GROUPS = [
  {
    id: 'match-centre',
    label: 'Match Centre',
    views: ['matches', 'match-detail'],
  },
  {
    id: 'analysis',
    label: 'Analysis',
    views: ['predictions', 'tactical', 'players', 'compare', 'prediction-engine'],
  },
  {
    id: 'competitions',
    label: 'Competitions',
    views: ['tournament', 'leaderboard'],
  },
  {
    id: 'discover',
    label: 'Discover',
    views: ['news', 'social'],
  },
  {
    id: 'more',
    label: 'More',
    views: ['notifications', 'achievements', 'export', 'admin', 'system-monitor'],
  },
] as const satisfies readonly {
  id: string
  label: string
  views: readonly View[]
}[]

export const NAV_ITEM_META: Partial<Record<View, NavigationItemMeta>> = {
  dashboard: { label: 'Overview', category: 'Home', placement: 'primary', shortcut: '⌘D' },
  matches: { label: 'Live Matches', category: 'Match Centre', placement: 'workspace', shortcut: '⌘M' },
  'match-detail': { label: 'Match Room', category: 'Match Centre', placement: 'workspace' },
  predictions: { label: 'Forecasts', category: 'Analysis', placement: 'workspace', shortcut: '⌘P' },
  tactical: { label: 'Tactics', category: 'Analysis', placement: 'workspace', shortcut: '⌘T' },
  players: { label: 'Players', category: 'Analysis', placement: 'workspace' },
  compare: { label: 'Compare Teams', category: 'Analysis', placement: 'workspace' },
  'prediction-engine': { label: 'Model Lab', category: 'Analysis', placement: 'workspace' },
  tournament: { label: 'Standings', category: 'Competitions', placement: 'workspace', shortcut: '⌘S' },
  leaderboard: { label: 'Leaderboard', category: 'Competitions', placement: 'workspace', shortcut: '⌘L' },
  'ai-chat': { label: 'Ask ELASTICO', category: 'Assistant', placement: 'primary', shortcut: '⌘C' },
  news: { label: 'News', category: 'Discover', placement: 'workspace', shortcut: '⌘N' },
  social: { label: 'Community', category: 'Discover', placement: 'workspace' },
  notifications: { label: 'Alerts', category: 'More', placement: 'more', shortcut: '⌘B' },
  achievements: { label: 'Achievements', category: 'More', placement: 'more' },
  export: { label: 'Export', category: 'More', placement: 'more', shortcut: '⌘E' },
  admin: { label: 'Admin Panel', category: 'Admin', placement: 'more', adminOnly: true },
  'system-monitor': { label: 'System Monitor', category: 'Admin', placement: 'more', adminOnly: true },
  profile: { label: 'Profile', category: 'Account', placement: 'account' },
  settings: { label: 'Settings', category: 'Account', placement: 'account', shortcut: '⌘,' },
  subscription: { label: 'Subscription', category: 'Account', placement: 'account' },
}

export const PRIMARY_NAV_VIEWS = [
  'dashboard',
  'ai-chat',
] as const satisfies readonly View[]

export const ACCOUNT_NAV_VIEWS = [
  'profile',
  'settings',
  'subscription',
] as const satisfies readonly View[]

export const COMMAND_NAV_VIEWS = [
  'dashboard',
  'matches',
  'match-detail',
  'predictions',
  'tactical',
  'players',
  'compare',
  'prediction-engine',
  'tournament',
  'leaderboard',
  'ai-chat',
  'news',
  'social',
  'notifications',
  'achievements',
  'export',
  'settings',
  'subscription',
  'profile',
  'admin',
  'system-monitor',
] as const satisfies readonly View[]
