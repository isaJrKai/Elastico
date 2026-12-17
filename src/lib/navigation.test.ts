import assert from 'node:assert/strict'
import test from 'node:test'
import type { View } from '@/store/use-elastico-store'
import {
  ACCOUNT_NAV_VIEWS,
  COMMAND_NAV_VIEWS,
  NAVIGATION_GROUPS,
  NAV_ITEM_META,
  PRIMARY_NAV_VIEWS,
} from './navigation'

const expectedAuthenticatedViews: View[] = [
  'dashboard',
  'matches',
  'match-detail',
  'predictions',
  'leaderboard',
  'news',
  'tournament',
  'admin',
  'settings',
  'subscription',
  'notifications',
  'profile',
  'ai-chat',
  'tactical',
  'players',
  'compare',
  'achievements',
  'export',
  'social',
  'prediction-engine',
  'system-monitor',
]

test('every authenticated view belongs to exactly one navigation destination', () => {
  const destinations = [
    ...PRIMARY_NAV_VIEWS,
    ...NAVIGATION_GROUPS.flatMap(group => group.views),
    ...ACCOUNT_NAV_VIEWS,
  ]

  assert.equal(new Set(destinations).size, destinations.length, 'a view must not appear in multiple destinations')
  assert.deepEqual([...destinations].sort(), [...expectedAuthenticatedViews].sort())
})

test('the command palette exposes every authenticated view', () => {
  assert.equal(new Set(COMMAND_NAV_VIEWS).size, COMMAND_NAV_VIEWS.length)
  assert.deepEqual([...COMMAND_NAV_VIEWS].sort(), [...expectedAuthenticatedViews].sort())
})

test('every navigable view has a human-readable label and category', () => {
  for (const view of COMMAND_NAV_VIEWS) {
    assert.ok(NAV_ITEM_META[view]?.label, view + ' is missing a navigation label')
    assert.ok(NAV_ITEM_META[view]?.category, view + ' is missing a navigation category')
  }
})
