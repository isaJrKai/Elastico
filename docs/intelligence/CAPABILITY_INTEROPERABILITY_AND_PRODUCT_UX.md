# ELASTICO Capability Interoperability and Unified Product Experience

**Status:** Architecture and UX contract for the intelligence programme  
**Date:** 18 December 2026  
**Applies to:** Existing providers, internal analytical engines, model services, data stores, agents, graphs, and user-facing workspaces.

This document extends `QUANT_INTELLIGENCE_BLUEPRINT.md`. It is not authorisation to promote unvalidated formulas or to deploy a new interface.

---

## 1. Two rules

### Rule A — A connected capability must be reusable

A source, model, calculation, parser, simulation, or agent is a capability in the ELASTICO platform. It should not belong exclusively to the page that first exposed it. One capability may support several workflows when its input requirements, evidence quality, and purpose fit those workflows.

For example:
- A match-event normalizer feeds the timeline, tactical analysis, live state estimator, scenario simulator, historical replay, and analyst assistant.
- A shot-quality model feeds xG analysis, player finishing analysis, team chance creation, live match simulation, and post-match review.
- News claim extraction feeds historical match context, injury/availability intelligence, manager-change research, tactical-change research, and the match-day briefing.
- Odds snapshots feed market comparison, price-movement graphs, event studies, probability calibration, and historical market replay.
- Monte Carlo is a shared uncertainty and scenario-computation facility, not a button that only runs one match prediction.
- Entity resolution is a platform service; every agent and page should reference the same canonical player/team/match identity.

### Rule B — Reuse does not mean indiscriminate execution

“Exhaust every tool” means discover, audit, and fully use a capability where relevant. It does **not** mean run every formula for every match or force irrelevant tools into an answer. An irrelevant tool can create false precision.

The orchestrator must decide using a capability contract:
- Does the required input exist?
- Is the input real, derived, proxy, synthetic, stale, or missing?
- Does this method answer the current question?
- Is the source legally usable for this purpose?
- Is the expected information gain worth its latency and compute cost?
- What uncertainty and known limitations must travel with the output?

If the input is missing, return `not_available` with a reason. Do not silently supply made-up defaults to make the calculation look complete.

---

## 2. Repository audit: what is currently connected

The reviewed branch already has a broad set of capabilities, but they are not yet a unified tool system.

### 2.1 Provider and evidence capabilities

| Existing capability | Current role observed in repository | Reusable workflows it should support |
|---|---|---|
| ESPN / football-data | Scoreboards, fixtures, standings, team/player information, news, play-by-play and probability endpoints | Match centre, timeline, player/team history, event reconstruction, pre-match context, live state, news chronology |
| API-Sports | Fixtures, lineups/teams, standings, scorers, squads, odds, injuries, H2H and provider predictions | Availability model, lineup impact, fixture context, team/player profiling, market comparisons |
| Understat | Team and match xG-derived analysis | Shot quality, chance creation/concession, attack/defence strength, finishing/regression analysis; coverage limitations must be visible |
| StatsBomb adapter / open data | Historical event and shot information, with rich event attributes where available | xG research, event value, possession chains, tactical sequences, model training/evaluation |
| NewsData.io and ESPN news | Article discovery and stored news | Historical chronology, claim extraction, player availability, managerial/tactical context, narrative analysis |
| The Odds API / OddsSnapshot | Bookmaker price capture | De-vigged market baseline, price movement, event studies, forecast-vs-market, market replay |
| GDELT (proposed) | Broad news/event discovery | Cross-source story discovery, entity/event signals, narrative and coverage trends; never primary confirmation by itself |
| Exchange feeds (proposed) | Bid/ask, order book, trades and liquidity | Microstructure, spread/depth, market impact, execution realism and price discovery |

**Important:** a provider should be collected and normalised once into the shared evidence platform. A page or agent should not independently fetch its own partial, inconsistent version of the same fixture if the platform already has a canonical observation.

### 2.2 Analytical and computational capabilities

| Existing engine / helper | Useful potential beyond its current screen | Current guardrail |
|---|---|---|
| Prediction engine (Poisson, bivariate Poisson, GARCH-like volatility, Merton-style jump components) | Candidate score distributions, parameter uncertainty, scenario analysis and comparisons across assumptions | Its financial-process analogies are unproven for football. Compare each component against appropriate count/event-process baselines. |
| Bayesian attack/defence candidate | Dynamic team strength, posterior uncertainty, scenario inputs, priors for sparse teams | Mean-field approximation; research candidate only pending walk-forward evaluation |
| Bayesian posterior-predictive simulator | Uncertainty propagation, scoreline distributions, totals/BTTS, scenario ensembles, predictive intervals | Its current posterior and score model are not a full tactical match simulator |
| Rolling ELO | Form/strength baseline, opponent adjustment, historical trend and model ensemble feature | Reconstruct point-in-time and test calibration; stored legacy ratings are not automatically trustworthy |
| xG Poisson baseline | Transparent competitor model, baseline probability and model disagreement check | Depends on valid xG provenance, correct season and adequate sample |
| xT engine | Action/sequence value, possession progression and tactical pressure | Requires reliable event start/end locations and consistent coordinate systems |
| Game-state engine | State-conditioned event rates, performance splits, lead/trail behaviour and in-play features | Requires correctly ordered goals and events; minute-level precision must not be presented as second-level |
| Spatial/Voronoi engine | Space-control and formation analysis | Requires real player positions; synthetic or illustrative coordinates must never be presented as observed match tracking |
| Elite mathematics helpers | Geometric shot/pass features, kinematics, spatial summaries and event-derived metrics | Hard-coded coefficients are not automatically calibrated. Inputs and training source must be documented. |
| Advanced analytics formulas | Candidate behavioural, schedule, tactical and market hypotheses | See Section 3. Many formula outputs are speculative and currently accept synthetic fallback inputs. They must be audited before use. |
| Market movement helper | Descriptive comparison of opening and current prices | It cannot infer sharp money, trader identity, volume, cause or execution quality from two prices alone. |
| Kelly / portfolio helpers | Exposure sizing research, downside constraints and portfolio risk simulations | Only use after calibrated probabilities and executable, timestamped prices exist; never as an independent recommendation engine. |
| AI gateway / chat | Research orchestration, structured retrieval, tool routing, evidence synthesis and explanation | Current chat path is not yet a model-directed, auditable multi-tool loop. Numeric answers must come from analytical services. |

This is a capability inventory, not a claim that every module is production-ready.

---

## 3. Critical formula audit: use tools fully, but do not trust impressive names

A codebase containing 20 proprietary formulas does not mean it has 20 validated scientific signals.

The current advanced analytics route exposes a catalogue of 20 formulas. The reviewed implementation uses assumed parameters and hand-selected thresholds in several places. The route also supplies synthetic example arrays for some formulas when the caller omits data. The code currently includes assertions such as a precise defensive-entropy-to-goal probability uplift, second-ball thresholds linked to win probability, referee compensation probabilities, and psychological performance impacts. These values require direct empirical validation before they can be treated as facts.

Required action for every formula:

1. State the precise target variable and causal/associational claim.
2. Identify the scientific source or declare it an original hypothesis.
3. Distinguish a mathematical identity from an empirical coefficient and a behavioural assumption.
4. Specify the required raw inputs and their source/precision.
5. Reject missing inputs rather than falling back to representative arrays in a real match request.
6. Fit coefficients on permitted historical data, with a documented training cut-off.
7. Compare with a simple baseline and ablation.
8. Evaluate out-of-sample by competition, time period, match state, and sample size.
9. Calibrate any probability and provide uncertainty.
10. Retire or demote a formula if it fails.

The formula catalogue should use explicit status values: `hypothesis`, `prototype`, `validated_candidate`, `shadow`, `approved`, `retired`. Avoid confidence labels such as “high” when the value is simply a hard-coded mapping.

### Examples of safe reuse boundaries

- Prospect-theory utility may be useful to model a coach's *possible decision preference* in a clearly defined scenario, but it cannot tell us a coach's actual mental state without observable choices and validated estimation.
- A social contagion equation cannot infer emotional contagion from player IDs and invented proximity weights. It needs observable events, actual positional proximity if available, and an independently validated target.
- A referee model needs a labelled historical decision dataset, referee identity, incident context, and confounder controls. A late minute and crowd-noise guess do not establish bias.
- A market-movement score calculated from two manually entered odds is an odds-change summary, not “sharp money” detection.
- Circadian, congestion, and reintegration calculations require actual travel, rest, minutes, workload and medical/availability data. Do not fill missing player workload with a default number.
- Spatial overload, defensive entropy, and press lag require structured positional/event observations. A demo formation or assumed event list must be marked synthetic.

These modules should be made reusable through stable interfaces, but should not be exposed as match facts until their inputs and predictive value are established.

---

## 4. Monte Carlo as a shared computation service

Monte Carlo can support far more than one final-score simulation. It is a general method for propagating distributions through a model. Its value depends on the quality of the data-generating process being simulated.

### Valid uses to build and benchmark

1. **Posterior predictive uncertainty** — draw team/player strengths and event-rate parameters from fitted posteriors, then propagate parameter uncertainty into outcome distributions.
2. **Full match-path simulation** — after learning state-transition/event-intensity models, simulate possession and match-event sequences minute by minute or event by event.
3. **Conditional scenario analysis** — run ensembles with a specified red card, early goal, lineup change, injury, tactical switch or game-state transition.
4. **Sensitivity and stress testing** — vary uncertain assumptions, source-quality tiers, lineup availability, fatigue and event rates to measure which assumptions dominate an outcome.
5. **Model-risk comparison** — simulate from competing plausible model families and show how much estimates differ under alternative assumptions.
6. **Bootstrap uncertainty** — resample matches, teams or time blocks where statistically appropriate to estimate uncertainty in fitted coefficients and performance metrics.
7. **Market execution and portfolio risk** — simulate price paths, spreads, slippage, fill probability, correlated exposures and drawdown only where actual market/portfolio data support the assumptions.
8. **Reliability analysis** — stress missing feeds, delayed events, corrections, red-card/VAR reversals and stale odds to test how fragile the analysis workflow is.
9. **Forecast aggregation** — combine model ensembles with dependence-aware sampling rather than averaging a set of correlated model outputs blindly.
10. **Research experiment design** — estimate the sample size and computational budget needed to distinguish meaningful model improvements.

### What Monte Carlo cannot do on its own

It does not create tracking data, recover unrecorded match history, discover hidden emotional states, establish causal effects, or turn a misspecified model into a good one. Increasing from 20,000 to 200,000 simulations reduces sampling noise in some estimates; it does not remove model bias or data leakage.

Every Monte Carlo result must record:
- the stochastic process and transition rules;
- input-data and model versions;
- number of paths and convergence/error diagnostics;
- random seed for reproducibility;
- parameter/data uncertainty versus simulation error;
- scenario assumptions;
- output distribution, not only a point estimate.

For path simulation, validate intermediate events and state transitions against held-out matches—not just the final score.

---

## 5. A shared capability layer and agent tool registry

Build one central registry that exposes functions to pages, workflows and specialist agents.

### 5.1 Capability contract

Each registered capability should specify:

```ts
type CapabilityContract = {
  id: string
  version: string
  purpose: string
  inputSchema: unknown
  outputSchema: unknown
  requiredEvidence: string[]
  supportedTimeModes: ("pre_match" | "in_play" | "post_match" | "historical")[]
  minimumDataQuality: string
  provenancePolicy: string
  uncertaintyMethod?: string
  estimatedLatencyMs?: number
  computeClass?: "cheap" | "normal" | "heavy"
  licenceRestrictions: string[]
  status: "hypothesis" | "prototype" | "validated_candidate" | "shadow" | "approved" | "retired"
  evaluationRecordId?: string
}
```

The registry is not just a list of endpoint URLs. It is the discoverable contract describing when a capability may be called and how to interpret its result.

### 5.2 Shared orchestration

The orchestrator receives a user question and a canonical context. It plans the smallest sufficient tool chain, then adds complementary tools when their expected information value is meaningful.

Example: “Why did Team A lose control after the 60th minute?”

- Resolve the canonical match and both teams.
- Retrieve the immutable event timeline and source corrections.
- Reconstruct score, substitutions, cards and possession sequences as of each time point.
- Calculate field tilt, progression, xT, turnover and pressing features where inputs exist.
- Compare those features with the team's historical patterns in the same score state.
- Retrieve relevant manager/player news only if it was published and known at the relevant time.
- Compare contemporaneous odds/probabilities around material match events.
- Use simulation to test plausible alternative state paths, explicitly conditional on assumptions.
- Ask the evidence auditor to flag missing tracking data or weak inferences.
- Compose an answer with source citations, measured facts, derived features and clearly labelled interpretation.

Example: “Was the market slow to react to the starting lineup?”

- Retrieve timestamped lineup observations and revisions.
- Retrieve bookmaker/exchange prices and market status before and after publication.
- Check source latency, price staleness, spread, depth and volume where available.
- De-vig bookmaker prices and compare exchange implied prices carefully.
- Run an event study across comparable fixtures and time windows.
- Simulate execution only when liquidity data support it.
- Report the evidence and uncertainty; do not infer trader identity or “sharp money” without data.

Independent retrieval tasks can run in parallel. Dependent tasks must wait for entity resolution and valid inputs. Heavy simulations should run asynchronously through durable jobs with progress, cancellation, caching and reproducibility—not block a chat request.

### 5.3 No page-owned business logic

Pages should call shared domain capabilities, not duplicate provider fetching, scoring formulas, entity resolution or odds conversion. A page may control presentation and user interaction, but analytical logic must have one canonical implementation.

The same computation should not return different answers because it was called from the Match page, Research page or assistant. Context and model version should be the explicit differences.

---

## 6. Interconnected application state

The current Zustand store shares `currentView`, `selectedMatchId`, and broad arrays for matches, teams and news. That is useful navigation state, but it does not yet provide a common analytical context for selected team, player, competition, time range, event minute, as-of timestamp, market or model version.

Introduce a typed, shareable `AnalysisContext`:

```ts
type AnalysisContext = {
  matchId?: string
  teamIds: string[]
  playerIds: string[]
  competitionId?: string
  season?: string
  timeRange?: { from: string; to: string }
  matchClock?: { period: number; elapsedSeconds: number }
  asOf?: string
  marketId?: string
  modelVersion?: string
  sourceScope?: string[]
  dataQualityTier?: string
}
```

The context must:
- use canonical IDs, never just display-name strings;
- be shared by the match centre, graphs, research panels, assistant, market analysis and saved reports;
- update predictably when the user selects a chart point, event, team or player;
- support browser deep links and reproducible saved analysis;
- make time cutoffs explicit so historical questions cannot accidentally see later information;
- preserve the original context when the user opens a detail panel or asks the assistant a follow-up.

Do not put every transient hover state in the global store. Shared context contains analytical selections and filters; ephemeral visual state stays local to the component.

---

## 7. Fewer workspaces; more contextual composition

The present interface has separate top-level views for matches, match detail, predictions, tactical analysis, players, comparison, tournament/standings, AI chat, news, social, export, prediction engine, achievements and system monitoring, among others. The existing sidebar groups some of these, but many separate screens still exist for related work.

The target should be a small set of workspaces with contextual subviews, not a one-tab-per-calculation application.

### Proposed primary navigation

1. **Overview** — live situation, upcoming fixtures, material changes, saved watchlists and operational alerts.
2. **Matches** — fixture list and a unified match centre. Match timeline, tactics, players, news, odds, model outputs and events are contextual sections/panels for the selected match.
3. **Research** — team/player/competition profiles, comparisons, historical matches, news chronology, tactical research, and evidence library, with entity switching rather than separate tabs.
4. **Markets** — bookmaker/exchange prices, probability comparison, market movement, calibrated forecasts, scenario analysis, and exposure/risk research.
5. **Reports** — saved research, reproducible analyses, model cards, and export/share outputs.

The AI analyst should become a contextual side panel available from every workspace, receiving the current `AnalysisContext` and its evidence references. It should not be a separate disconnected chat island.

Settings remain a utility destination. Admin and system monitoring remain role-gated operational tools and should not occupy the main customer navigation. Subscription, achievements, notifications, social and export should be integrated as secondary utilities or contextual actions where they add value; they do not all need permanent primary-navigation positions.

This is a target structure to prototype and test, not an instruction to delete existing screens before their functions have been safely consolidated.

### Examples of combining related features

- Predictions + prediction engine + model comparison become one forecast workspace within a match or market context.
- Tactical + player + team comparison become Research panels driven by the same selected entity and time window.
- News + historical context + evidence sources become one chronology, with claim verification and source links.
- Standings + fixtures + form + head-to-head become competition context rather than disconnected modules.
- AI Chat becomes an always-available analyst panel, not a separate destination.
- Export becomes an action on a saved report or current analysis.
- Notifications are triggered from watchlists and material changes; the notification centre remains secondary.

---

## 8. Linked visualisations: one analytical picture, not a pile of charts

Graphs should share one underlying context and respond to each other.

### Match-centre example

A single match analysis canvas may include:

- match timeline with goals, cards, substitutions, VAR and significant chances;
- cumulative xG and expected-threat progression;
- possession/territory or field-tilt timeline;
- pressure/turnover/press-success trend where events support it;
- odds-implied probability and model probability through time;
- shot map, event map or pitch-control view when spatial data exist;
- news/lineup event markers aligned to the same clock.

Interaction contract:

- Selecting minute 67 on the timeline updates the match state, pitch/event map, tactical metrics, news context and market comparison to minute 67.
- Selecting a team filters the charts and feature calculations to that team.
- Selecting a player opens that player's minutes, actions, role and relevant incidents without navigating away from the match.
- Selecting a market movement opens its bookmaker/exchange evidence and nearby match/news events.
- Selecting an event exposes the raw source observation, normalised event, correction history and derived features.
- Changing the forecast horizon updates all relevant probability and market comparisons.

### Research workspace example

A team profile can present form, attack/defence trends, tactical feature distributions, player availability and news chronology together. Selecting a time range updates all of them. Comparing two teams adds the second entity to the same context instead of switching to a separate comparison application.

### Visualisation rules

- Use charts only where they help answer a question; do not add graphs for decoration.
- Every value has source, time, sample size and data-quality metadata available on inspection.
- Linked charts use shared scales/units when comparisons require it.
- Make the primary graph readable; supporting measures appear as selectable layers or compact panels.
- Show missing data and source gaps explicitly.
- Avoid presenting proxy or synthetic data as live observations.
- A click on a data point should drill into evidence, not merely open another unrelated tab.
- Preserve filters and context in URL state and saved reports.

---

## 9. Capability use and interconnection tests

This architecture is incomplete until it is testable.

### Capability reuse tests

- The same event observation used by the timeline and tactical engine has the same canonical ID, timestamp and source version.
- Calling the same registered capability from different workspaces yields the same result for the same inputs and version.
- A missing required feature produces an unavailable result, never a demo default.
- Every output contains provenance, data quality, method version and uncertainty where applicable.
- Duplicate provider observations are idempotent; provider corrections create revisions.
- The orchestrator never calls a tool whose required evidence is unavailable without recording that limitation.

### Cross-view tests

- Selecting a match in Matches updates the analyst panel and market/research links.
- Selecting a chart event updates every dependent visualisation to the same event time.
- Selecting a team/player in Research carries canonical identity across profiles, comparisons, match centre and assistant.
- A saved report restores the exact analysis context and model/evidence versions.
- Browser back/forward restores analytical context without resetting unrelated selections.
- A historical as-of query cannot read observations first seen after its cutoff.

### Performance tests

- Cache expensive computations by canonical input snapshot + capability version.
- Do not recompute a heavy simulation for every hover event.
- Debounce exploratory filter changes, but not source-event persistence.
- Use jobs for large simulations and batch research.
- Keep live critical updates independent of news crawling and heavyweight LLM calls.

---

## 10. Implementation sequence

1. **Inventory and classify capabilities:** enumerate every provider, helper, model, formula, route and UI action; record owner, input/output, evidence, reuse paths, status, licence and tests.
2. **Fix scientific and data-contract issues:** eliminate synthetic fallbacks from real paths; correct score missingness and timestamp/provenance; qualify speculative formulas; validate identity and coordinate systems.
3. **Build shared orchestration APIs:** typed capability registry, canonical context, common domain services, tool traces and caching.
4. **Interconnect data and evidence:** shared event/news/market observation IDs and point-in-time retrieval.
5. **Unify the visual interaction model:** contextual side panel, shared time cursor, linked graphs and canonical entity navigation.
6. **Consolidate navigation gradually:** prototype five workspaces, map every current function, preserve deep links, migrate one workflow at a time, remove duplicate screens only after parity tests.
7. **Measure actual usage and quality:** which capabilities were called, why, what data were missing, latency/cost, user drill-down, and whether the result changed the analysis.

No tool should be considered “fully used” merely because it appears on a page. It is fully integrated when its evidence can flow into every relevant downstream workflow, it can be independently tested, and its output can be traced through the final explanation.

**ELASTICO should feel like one analytical instrument with many interconnected lenses—not twenty separate applications placed in one sidebar.**
