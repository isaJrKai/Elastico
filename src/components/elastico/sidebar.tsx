'use client'

import { useEffect, useCallback, useState } from 'react'
import {
  LayoutDashboard,
  Swords,
  Newspaper,
  Settings,
  Shield,
  Bell,
  CreditCard,
  BarChart3,
  Target,
  Users,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  LogOut,
  Zap,
  Command,
  GitCompareArrows,
  Download,
  Brain,
  Activity,
  Trophy,
  MessageSquare,
  Crosshair,
  TrendingUp,
  Award,
  UsersRound,
  Compass,
  Ellipsis,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from '@/components/ui/tooltip'
import { Avatar, AvatarImage, AvatarFallback } from '@/components/ui/avatar'
import { Badge } from '@/components/ui/badge'
import { useElasticoStore, type View } from '@/store/use-elastico-store'
import { useIsMobile } from '@/hooks/use-mobile'
import {
  NAVIGATION_GROUPS,
  NAV_ITEM_META,
  PRIMARY_NAV_VIEWS,
  type NavigationGroupId,
} from '@/lib/navigation'
import { cn } from '@/lib/utils'

const SIDEBAR = {
  expandedW: 'w-[256px]',
  collapsedW: 'w-[60px]',
  mobileW: 'w-[280px]',
  headerH: 'h-14',
  iconSize: 'size-[18px]',
  collapsedIcon: 'size-5',
  logoBox: 'size-8',
  avatarSize: 'size-8',
} as const

const VIEW_ICONS: Partial<Record<View, React.ElementType>> = {
  dashboard: LayoutDashboard,
  matches: Swords,
  'match-detail': Crosshair,
  predictions: TrendingUp,
  tactical: Target,
  players: Users,
  compare: GitCompareArrows,
  'prediction-engine': Brain,
  tournament: Trophy,
  leaderboard: BarChart3,
  'ai-chat': MessageSquare,
  news: Newspaper,
  social: UsersRound,
  notifications: Bell,
  achievements: Award,
  export: Download,
  admin: Shield,
  'system-monitor': Activity,
  settings: Settings,
  subscription: CreditCard,
  profile: Users,
}

const GROUP_ICONS: Record<NavigationGroupId, React.ElementType> = {
  'match-centre': Swords,
  analysis: Brain,
  competitions: Trophy,
  discover: Compass,
  more: Ellipsis,
}

const planStyles: Record<string, string> = {
  free: 'bg-muted text-muted-foreground border-border',
  pro: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  elite: 'bg-yellow-500/15 text-yellow-400 border-yellow-500/30',
}

export function Sidebar() {
  const user = useElasticoStore(s => s.user)
  const currentView = useElasticoStore(s => s.currentView)
  const sidebarOpen = useElasticoStore(s => s.sidebarOpen)
  const setSidebarOpen = useElasticoStore(s => s.setSidebarOpen)
  const setView = useElasticoStore(s => s.setView)
  const logout = useElasticoStore(s => s.logout)
  const matches = useElasticoStore(s => s.matches)
  const notifications = useElasticoStore(s => s.notifications)
  const toggleCommandPalette = useElasticoStore(s => s.toggleCommandPalette)
  const isMobile = useIsMobile()

  const [expandedGroups, setExpandedGroups] = useState<string[]>(['match-centre'])
  const liveCount = matches.filter(match => match.status === 'live').length
  const unreadCount = notifications.filter(notification => !notification.isRead).length

  const isOpen = sidebarOpen
  const collapsed = !isOpen

  useEffect(() => {
    const activeGroup = NAVIGATION_GROUPS.find(group =>
      group.views.some(view => view === currentView),
    )
    if (!activeGroup) return

    setExpandedGroups(previous =>
      previous.includes(activeGroup.id) ? previous : [activeGroup.id],
    )
  }, [currentView, setExpandedGroups])

  const handleNav = useCallback((view: View) => {
    setView(view)
    if (isMobile) setSidebarOpen(false)
  }, [setView, isMobile, setSidebarOpen])

  const handleOverlay = useCallback(() => {
    if (isMobile) setSidebarOpen(false)
  }, [isMobile, setSidebarOpen])

  const toggleGroup = useCallback((id: string) => {
    setExpandedGroups(previous =>
      previous.includes(id)
        ? previous.filter(groupId => groupId !== id)
        : [...previous, id],
    )
  }, [])

  const renderNavItem = (view: View) => {
    const meta = NAV_ITEM_META[view]
    const Icon = VIEW_ICONS[view]
    if (!meta || !Icon || (meta.adminOnly && user?.role !== 'admin')) return null

    const active = currentView === view
    const item = (
      <button
        key={view}
        type="button"
        onClick={() => handleNav(view)}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'group relative flex w-full items-center gap-3 rounded-md px-3 py-2 text-[13px] font-medium transition-colors duration-150',
          'outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active
            ? 'bg-sidebar-accent text-sidebar-primary-foreground'
            : 'text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground',
          collapsed && !isMobile && 'justify-center px-0',
        )}
      >
        {active && (
          <span className="absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-sidebar-primary" />
        )}
        <Icon className={cn(
          'shrink-0 transition-colors',
          collapsed && !isMobile ? SIDEBAR.collapsedIcon : SIDEBAR.iconSize,
          active ? 'text-sidebar-primary' : 'text-muted-foreground group-hover:text-sidebar-foreground',
        )} />
        {(!collapsed || isMobile) && (
          <>
            <span className="truncate">{meta.label}</span>
            {view === 'matches' && liveCount > 0 && (
              <span className="ml-auto flex items-center gap-1.5">
                <span className="relative flex size-2">
                  <span className="absolute inline-flex size-full animate-ping rounded-full bg-red-400 opacity-75" />
                  <span className="relative inline-flex size-2 rounded-full bg-red-500" />
                </span>
                <Badge variant="secondary" className="h-4.5 min-w-5 rounded-full border-red-500/30 bg-red-500/15 px-1.5 text-[10px] font-bold text-red-400">
                  {liveCount}
                </Badge>
              </span>
            )}
            {view === 'notifications' && unreadCount > 0 && (
              <Badge variant="secondary" className="ml-auto h-4.5 min-w-5 rounded-full border-primary/30 bg-primary/15 px-1.5 text-[10px] font-bold text-primary">
                {unreadCount > 99 ? '99+' : unreadCount}
              </Badge>
            )}
          </>
        )}
      </button>
    )

    if (collapsed && !isMobile) {
      return (
        <Tooltip key={view}>
          <TooltipTrigger asChild>{item}</TooltipTrigger>
          <TooltipContent side="right" sideOffset={8}>
            <p>{meta.label}</p>
          </TooltipContent>
        </Tooltip>
      )
    }

    return item
  }

  const renderGroup = (group: (typeof NAVIGATION_GROUPS)[number]) => {
    const Icon = GROUP_ICONS[group.id]
    const expanded = expandedGroups.includes(group.id)
    const active = group.views.some(view => view === currentView)
    const heading = (
      <button
        type="button"
        onClick={() => toggleGroup(group.id)}
        aria-expanded={expanded}
        aria-label={group.label}
        className={cn(
          'flex w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-[12px] font-semibold transition-colors',
          'outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active ? 'text-sidebar-primary-foreground' : 'text-muted-foreground hover:bg-sidebar-accent/40 hover:text-sidebar-foreground',
          collapsed && !isMobile && 'justify-center px-0',
          group.id === 'more' && 'mt-2',
        )}
      >
        <Icon className={cn('size-[17px] shrink-0', active ? 'text-sidebar-primary' : 'text-muted-foreground')} />
        {(!collapsed || isMobile) && (
          <>
            <span className="flex-1">{group.label}</span>
            <ChevronDown className={cn('size-3.5 transition-transform', expanded ? 'rotate-0' : '-rotate-90')} />
          </>
        )}
      </button>
    )

    return (
      <div key={group.id} className="mb-1">
        {group.id === 'more' && <div className="mx-3 mb-2 mt-3 h-px bg-white/[0.06]" />}
        {collapsed && !isMobile ? (
          <Tooltip>
            <TooltipTrigger asChild>{heading}</TooltipTrigger>
            <TooltipContent side="right" sideOffset={8}>
              <p>{group.label}</p>
            </TooltipContent>
          </Tooltip>
        ) : heading}
        {expanded && (
          <ul className={cn('flex flex-col gap-0.5 px-2', !collapsed && 'pl-3')} role="list">
            {group.views.map(renderNavItem)}
          </ul>
        )}
      </div>
    )
  }

  return (
    <>
      {isMobile && isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm"
          onClick={handleOverlay}
          aria-hidden="true"
        />
      )}

      <aside
        className={cn(
          'fixed left-0 top-0 z-50 flex h-screen flex-col border-r border-border bg-sidebar transition-all duration-300 ease-in-out md:relative md:z-0',
          isMobile && (isOpen ? 'translate-x-0' : '-translate-x-full'),
          isMobile && SIDEBAR.mobileW,
          !isMobile && (isOpen ? SIDEBAR.expandedW : SIDEBAR.collapsedW),
        )}
      >
        <div className={cn('flex items-center gap-2.5 border-b border-border px-4', SIDEBAR.headerH)}>
          <div className={cn('flex items-center justify-center rounded-lg bg-primary/10', SIDEBAR.logoBox)}>
            <Zap className="size-4 text-primary" />
          </div>
          {(!collapsed || isMobile) && (
            <span className="whitespace-nowrap text-base font-bold tracking-tight text-sidebar-primary-foreground">
              ELASTICO
            </span>
          )}
          {!isMobile && (
            <Button
              variant="ghost"
              size="icon"
              className={cn(
                'ml-auto size-7 shrink-0 text-muted-foreground hover:text-foreground',
                collapsed && 'ml-0 mx-auto',
              )}
              onClick={() => setSidebarOpen(!isOpen)}
              aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
            >
              {isOpen ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
            </Button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          <div className="px-2">
            {PRIMARY_NAV_VIEWS.filter(view => view === 'dashboard').map(renderNavItem)}
          </div>

          {(!collapsed || isMobile) && (
            <div className="px-3 pb-1 pt-4">
              <span className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground/45">
                Workspaces
              </span>
            </div>
          )}

          <div className="px-2">
            {NAVIGATION_GROUPS.filter(group => group.id !== 'more').map(renderGroup)}
          </div>

          <div className="mx-3 my-3 h-px bg-white/[0.06]" />

          <div className="px-2">
            {PRIMARY_NAV_VIEWS.filter(view => view === 'ai-chat').map(renderNavItem)}
            {NAVIGATION_GROUPS.filter(group => group.id === 'more').map(renderGroup)}
          </div>
        </div>

        <div className="border-t border-border px-2 py-2">
          <Button
            variant="ghost"
            className={cn(
              'w-full text-[13px] transition-colors',
              collapsed && !isMobile
                ? 'justify-center text-muted-foreground hover:text-foreground'
                : 'justify-start gap-2.5 text-muted-foreground hover:text-foreground',
            )}
            onClick={toggleCommandPalette}
          >
            <Command className="size-4" />
            {(!collapsed || isMobile) && (
              <>
                <span>Find anything</span>
                <kbd className="ml-auto rounded border border-border bg-secondary px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  ⌘K
                </kbd>
              </>
            )}
          </Button>
        </div>

        {user && (
          <div className={cn(
            'flex items-center gap-2.5 border-t border-border px-3 py-3',
            collapsed && !isMobile && 'justify-center px-2',
          )}>
            <Avatar className={cn('shrink-0', SIDEBAR.avatarSize)}>
              <AvatarImage src={user.avatarUrl || undefined} alt={user.displayName || user.name || ''} />
              <AvatarFallback className="bg-primary/15 text-xs font-semibold text-primary">
                {getInitials(user.displayName || user.name || user.email)}
              </AvatarFallback>
            </Avatar>
            {(!collapsed || isMobile) && (
              <>
                <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate text-sm font-medium leading-tight text-sidebar-primary-foreground">
                    {user.displayName || user.name || 'User'}
                  </span>
                  <Badge
                    variant="outline"
                    className={cn(
                      'h-4 w-fit rounded px-1.5 text-[9px] font-semibold leading-none',
                      planStyles[user.plan?.toLowerCase()] || planStyles.free,
                    )}
                  >
                    {(user.plan || 'Free').toUpperCase()}
                  </Badge>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                  onClick={logout}
                  aria-label="Log out"
                >
                  <LogOut className="size-3.5" />
                </Button>
              </>
            )}
          </div>
        )}
      </aside>
    </>
  )
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}
