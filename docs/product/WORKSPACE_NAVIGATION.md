# ELASTICO workspace navigation

## Product rule

The interface should present the work a person came to do, not every capability ELASTICO contains. A capability can remain fully available without occupying a permanent top-level navigation slot.

## Primary experience

- **Overview** — the dashboard and current football context.
- **Match Centre** — live fixtures and the selected match's Match Room.
- **Analysis** — Forecasts, Tactics, Players, Compare Teams, and Model Lab.
- **Competitions** — Standings and Leaderboard.
- **Discover** — News and Community.
- **Ask ELASTICO** — the assistant entry point.
- **More** — Alerts, Achievements, Export, and administrator diagnostics.

Account destinations (Profile, Settings, Subscription) stay in the account menu. The Match Centre, Analysis, Competitions, Discover, and More groups expand only when needed; the active workspace opens automatically when a destination inside it is selected.

## Match Room

The Match Room remains the canonical destination for a selected fixture. Its existing tabs keep match-specific evidence together: timeline, statistics, xG timeline, shot map, expected threat, and community votes. The Match Room is not promoted as an unrelated tool in the main navigation.

## Analysis

Analysis groups capabilities that answer related questions about a match or team:

- **Forecasts** — model probabilities and prediction records.
- **Tactics** — formations, profiles, and tactical comparisons.
- **Players** — player discovery and performance context.
- **Compare Teams** — side-by-side team comparison.
- **Model Lab** — model configuration and research-facing diagnostics.

These destinations continue to render their existing views. This navigation change does not alter their data sources, calculations, persistence, or API contracts.

## Discover and supporting capabilities

News and Community form one discovery area. Alerts, achievements, exports, and admin/system tools stay reachable under More or the account menu without competing with match analysis for attention.

The command palette indexes every destination available to the current user and supports match search. Admin-only destinations appear only for administrators. Hiding a destination from the default sidebar is not removal: authorised users can still search for it directly.

## Implementation guardrails

1. Keep the route/view IDs stable unless a separate migration is deliberately designed.
2. Keep the canonical navigation metadata in `src/lib/navigation.ts`; do not independently re-list labels in the sidebar and command palette.
3. Every authenticated view must belong to exactly one destination and remain discoverable through the command palette.
4. Keep admin-only items role-gated in the sidebar.
5. Do not imply that a capability is live, calibrated, or production-ready merely because it is visible in navigation.
6. Keep the sidebar compact by default, with accessible labels/tooltips and keyboard search.
