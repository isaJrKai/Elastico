# ELASTICO — Real-Time Probabilistic Intelligence Engine

**Status:** Active implementation direction; current in-play route is research-only.  
**Build branch:** build/realtime-probabilistic-engine-2026  
**Relationship to PR #44:** Extends the point-in-time pre-match foundation into a live, continuously updated probability system. Nothing in this document promotes a model to production by description alone.

---

## 1. The product we are actually building

ELASTICO is a real-time football forecasting and intelligence system.

Its job is not simply to store match history, summarize statistics, or explain what happened. Its job is to observe a match as it unfolds, maintain a defensible estimate of the current match state, and continuously estimate the distribution of possible futures.

At any moment, ELASTICO should be able to answer:

- What is the probability of a home win, draw, or away win from the current state?
- What is the probability of the next goal being scored by either side, and over what time horizon?
- How likely are different final scorelines, totals, and other supported outcomes?
- How much have those probabilities moved since kickoff?
- Which new observations caused the movement?
- Is the match changing because of the score, a red card, substitutions, shot quality, territory, pressing, fatigue, or a tactical change?
- Which plausible future paths are becoming more or less likely?
- How uncertain is the estimate, and which missing observations prevent a stronger conclusion?
- Is the market already pricing the same information?

Historical analysis is necessary because it teaches the models the relationships between observations and outcomes. But the product's operating loop is live:

**Observe → Preserve → Resolve → Estimate state → Update probabilities → Simulate futures → Compare → Explain → Evaluate.**

The historical record is the model's memory. The live observation stream is its current perception. The probabilistic engine is its reasoning about the future.

## 2. Separate the three time horizons

ELASTICO must keep three related but different systems distinct.

### A. Pre-match prior

Before kickoff, estimate each team's expected scoring process from information available before the match:

- Dynamic attack and defensive strength.
- Home advantage and competition scoring environment.
- Recent performance, with recency weighting and partial pooling.
- Real xG/xGA when the source, season, freshness and sample size are established.
- Confirmed lineups, player availability and substitutions where reliable pre-match information exists.
- Rest, congestion and travel where these features are measured.
- Market probabilities as a benchmark, not automatically as ground truth.

The output is a distribution over possible match states, not simply one expected score.

### B. Live state estimation

Once the match starts, maintain the best current representation of what is happening:

- Current score, period, elapsed time and stoppage-time state.
- Goals, cards, substitutions, penalties, VAR decisions and injuries.
- Shots, shot locations, xG and post-shot xG where genuinely observed.
- Possession sequences, passes, carries, turnovers and pressure events.
- Territory, progression, pressing behaviour and defensive structure where the event or tracking data supports it.
- Player availability, role and formation changes.
- Freshness, provider disagreement, missing events and correction history.

A live state is not just the latest score row. It is a time-ordered interpretation of a changing match, with source provenance and uncertainty.

### C. Future-state prediction

At each update, use the current state and the pre-match prior to estimate what may happen next.

The engine should produce distributions for:

- Next goal and time-to-next-goal.
- Final 1X2 result.
- Final scoreline.
- Goal totals and BTTS.
- Cards, substitutions or other event outcomes only when a separate event model has enough evidence.
- Scenario paths under explicit assumptions.

The prediction must change when material new evidence arrives. It must not change merely because a user refreshes a screen or an LLM writes a more confident paragraph.

## 3. Architecture: one shared match state, multiple specialist models

The target architecture is a pipeline of cooperating subsystems. It must not become another collection of independent calculators.

### 3.1 Source adapters

Each provider adapter is responsible for:

- Authentication, quota and request management.
- Typed responses and schema validation.
- Provider fixture/team/player identity.
- Provider timestamps and retrieval timestamps.
- Pagination, retries, timeout handling.
- Provider corrections and deletion semantics.
- Source-specific freshness and coverage metadata.

The first existing adapter is API-Sports. ESPN play-by-play and StatsBomb historical event data are useful additional sources, but they must be connected through the same observation contract.

A provider integration is not considered complete just because a fetch function returns JSON. It is complete when its data is validated, identified, persisted, replayable and available to the analytical context.

### 3.2 Observation ledger

Every important observation must be preserved immutably.

At minimum, distinguish:

- **Occurred at:** the time the provider says the event happened.
- **First observed at:** the first time ELASTICO received the event.
- **Retrieved at:** the time a particular API request fetched the record.
- **Corrected at:** the time a later provider revision changed the event.
- **Forecast as-of:** the information cutoff used by a model run.

The distinction matters. A historical replay must be able to answer both:

1. What actually happened on the pitch, using the latest corrected record?
2. What could ELASTICO have known at a particular minute, using only information it had received by then?

These are different datasets and must never be mixed.

### 3.3 Canonical match state

Raw provider records must be resolved into one canonical fixture, team, player and event identity.

The live state should be reconstructed from the observation ledger, not from whichever mutable provider row happens to be newest.

Every state snapshot should carry:

- Fixture and canonical entity IDs.
- Match period and elapsed time.
- Last accepted provider sequence or event watermark.
- Source coverage and freshness.
- Score and event state.
- Derived features and their input observation IDs.
- Contradictions, unresolved identities and missing features.
- Snapshot version and creation time.

If an event is corrected, the system must create a new revision and replay the affected state from the correction point. It must not silently rewrite what an earlier forecast knew.

### 3.4 Feature engine

The feature engine transforms observations into interpretable measures.

Examples include:

- Rolling xG and xGA rates by time window.
- Shot quality, shot volume and xG per shot.
- Box entries, deep completions and progressive actions.
- Possession-chain value and expected threat.
- Turnovers in dangerous zones.
- Pressing intensity, pressure success and recovery time.
- Defensive-line height and compactness when positional observations exist.
- Second-ball recovery rates with clear denominators.
- Player contribution and role changes.
- The way these quantities respond to a goal, substitution or red card.

Every feature must include its definition, source, observed-at cutoff, sample size, freshness, truth class and missingness reason.

A feature with no observed value is missing. It is not zero. A heuristic proxy must be explicitly labelled as a proxy and cannot be silently substituted for real xG, tracking or player state.

### 3.5 Model runtime

The runtime should coordinate distinct model families:

1. Pre-match team-strength prior.
2. In-play goal-intensity and event-hazard model.
3. Tactical and behavioural state models.
4. Player and lineup contribution model.
5. Market-implied probability and market-movement model.
6. Scenario and posterior-predictive simulator.
7. Forecast evaluation and calibration service.

All models consume the same versioned match-state snapshot. They must not independently resolve the fixture or use incompatible timestamps.

### 3.6 Forecast ledger

Every forecast is an immutable record containing:

- Fixture, model name and model version.
- Forecast as-of time and match minute.
- Observation snapshot ID and feature snapshot ID.
- Input source IDs, freshness and sample sizes.
- Probability distributions and uncertainty summaries.
- Market snapshot used for comparison, if available.
- Assumptions, warnings and unavailable signals.
- Calibration status and promotion status.

This ledger allows ELASTICO to explain why a forecast changed, replay decisions and evaluate the model honestly.

## 4. Live probability model: the first mathematical layer

The first executable in-play layer is a score-conditioned Gamma-Poisson model. It is deliberately a baseline, not the final live intelligence model.

### 4.1 Goal-rate prior

For each team, define a latent regulation-time scoring intensity:

\[
\lambda_h \sim \operatorname{Gamma}(\alpha_h,\beta_h),
\qquad
\lambda_a \sim \operatorname{Gamma}(\alpha_a,\beta_a)
\]

where the Gamma distribution uses shape \(\alpha\) and rate \(\beta\). Its mean is \(\alpha/\beta\), measured as expected goals over 90 regulation minutes.

The pre-match Bayesian attack/defence candidate supplies posterior means and parameter variances. The live baseline moment-matches those two moments to a Gamma distribution:

\[
\alpha = \frac{\mu^2}{v},
\qquad
\beta = \frac{\mu}{v}
\]

This is an approximation to the product of the attack, defence and home-advantage posterior factors. It is explicitly identified as such. It is not an exact representation of the upstream posterior.

### 4.2 Update from the observed score and elapsed time

For elapsed regulation minute \(t\), define exposure \(e=t/90\). Under the first baseline:

\[
G_h(t)\mid\lambda_h \sim \operatorname{Poisson}(\lambda_h e)
\]

\[
G_a(t)\mid\lambda_a \sim \operatorname{Poisson}(\lambda_a e)
\]

After observing \(g_h\) and \(g_a\) goals:

\[
\lambda_h\mid G_h(t)=g_h
\sim \operatorname{Gamma}(\alpha_h+g_h,\beta_h+e)
\]

\[
\lambda_a\mid G_a(t)=g_a
\sim \operatorname{Gamma}(\alpha_a+g_a,\beta_a+e)
\]

The remaining exposure is \(r=(90-t)/90\).

Integrating over the updated Gamma rate uncertainty gives a negative-binomial predictive distribution for goals remaining. This is not a plug-in Poisson forecast that treats an estimated mean as certain.

For the home side, the probability of \(k\) goals remaining is:

\[
P(K_h=k)=
\frac{\Gamma(\alpha_h'+k)}
{\Gamma(\alpha_h')\,k!}
\left(\frac{\beta_h'}{\beta_h'+r}\right)^{\alpha_h'}
\left(\frac{r}{\beta_h'+r}\right)^k
\]

The away distribution is computed in the same way. The two distributions are combined into a final scoreline distribution, conditional on the baseline's independence assumption.

The implementation uses the exact negative-binomial recurrence rather than Monte Carlo sampling. One coherent score distribution then generates 1X2, over/under 2.5, BTTS and most-likely final scorelines.

### 4.3 What this first layer can and cannot tell us

It can provide a mathematically valid candidate probability update from:

- A pre-match goal-intensity prior.
- A fresh live score observation.
- An elapsed regulation-time observation.

It does not yet know whether a team is dominating territory, creating high-quality chances, losing its press, changing shape, tiring or reacting to a red card. Those effects are not smuggled into arbitrary multipliers.

The first live API route is research-only and returns this limitation in the response. It does not produce stake sizes or claim a betting edge.

## 5. The full live intelligence model

The score-conditioned baseline is a foundation to compare against. The richer model must learn how the match state changes scoring and event hazards.

A target goal-intensity model can be written as:

\[
\lambda_h(t)=
\exp\left(
\alpha_{\ell,s}
+\theta_h-\phi_a
+f_h(t)
+\boldsymbol{\beta}_h^\top\mathbf{z}_t
+u_t
\right)
\]

with a corresponding away-side model.

Here:

- \(\alpha_{\ell,s}\) is the competition/season scoring environment.
- \(\theta_h\) is the home attacking strength.
- \(\phi_a\) is the away defensive strength.
- \(f_h(t)\) is the time-dependent hazard component.
- \(\mathbf{z}_t\) contains observed match-state features.
- \(\boldsymbol{\beta}_h\) contains parameters learned and validated from historical in-play states.
- \(u_t\) is a latent match-tempo or shared-state component.

Candidate state features include score difference, red-card imbalance, recent xG, shot locations, box entries, pressure, turnovers, progressive actions, lineup changes and fatigue proxies.

These coefficients must be learned using timestamped historical match states and future outcomes. They must not be assigned by intuition and described as empirical.

### 5.1 Event processes and competing risks

Football is not just a pair of independent final-score draws.

The match evolves through discrete events: goals, cards, substitutions, penalties, injuries, VAR decisions, shots, turnovers and possession transitions.

The full model should represent the arrival of events through time-dependent hazards. The next event changes the match state, and the intensity of later events depends on that new state.

For example:

- A goal changes the score and may change the losing team's risk appetite.
- A red card changes player availability, team structure and attacking/defensive exposure.
- A substitution changes the player mix and may change pressing, pace or attacking threat.
- A tactical shift changes the distribution of possession transitions and chance creation.
- A prolonged period of pressure changes the observed chance-generation process.

The model should simulate these as state transitions, not apply unrelated static adjustments to a pre-match goal mean.

### 5.2 Tactics and behaviour

Tactical intelligence should be built from measurable signals:

- Press triggers and time to collective response.
- Ball progression and territory gained/lost.
- Defensive-line height and spacing.
- Compactness, overloads and space between lines.
- Turnovers, counter-press recovery and transition exposure.
- Player role, position and movement changes.
- The way these quantities respond to a goal, substitution or red card.

A model may infer a likely tactical state from these observations, but it must distinguish the observation from the interpretation.

For example:

- Observed: the team's average defensive line moved deeper over a specified window.
- Derived: the team's line-height distribution changed relative to its baseline.
- Interpretation: the team may be protecting a lead or experiencing pressure.
- Forecast effect: only the empirically learned relationship between that state and future outcomes may change the probability.

No system should claim to read a player's fear, confidence or intent directly from a score.

## 6. Monte Carlo and scenario simulation

Monte Carlo is important, but its job is to explore uncertainty in a properly specified process.

The final simulator should sample:

- Team-strength posterior parameters.
- Match tempo and latent dependence.
- Time-varying goal and event hazards.
- Player availability and substitutions.
- Score-state behavioural changes.
- Tactical-state transitions.
- Red-card and injury scenarios where the data supports them.

Each simulation is a plausible match path, not merely a final pair of independently sampled goal counts.

The same path distribution must power all supported output markets. Do not calculate 1X2 from one simulation, Asian handicap from a second inconsistent simulation, and totals from a third.

Scenario outputs must distinguish:

1. **Observed forecast:** the current best estimate given actual evidence.
2. **Conditional scenario:** an explicit assumption such as a red card or a particular substitution.
3. **Sensitivity analysis:** how much the forecast changes when an uncertain input changes.
4. **Counterfactual:** what the forecast might have been under an alternative event path.

A hypothetical scenario must never be presented as a prediction that the event will occur.

### Why GARCH and Merton are not the default

GARCH and Merton jump-diffusion are mathematical tools developed for particular stochastic settings. They are not automatically suitable simply because ELASTICO performs simulations.

For live football, scoring and other match events are naturally represented as discrete, state-dependent event processes. GARCH may be tested for residual or tempo dynamics if evidence supports it. A Merton-style model may be tested as a research comparator if a defensible jump interpretation exists. Neither gets promoted by its name or complexity.

## 7. Market intelligence

Odds snapshots are useful, but bookmaker prices are not a complete market microstructure feed.

ELASTICO should distinguish:

- Opening and closing prices.
- Current pre-match prices.
- In-play prices and their capture timestamps.
- Bookmaker identity.
- Exchange back/lay prices and depth, where an exchange feed is available.
- Actual traded volume, where licensed data makes it available.
- Price movement around news and match events.
- Overround and price availability.

Odds movement alone does not prove sharp money. A line can move because of bookmaker repricing, risk management, a new information release, market-maker action, low liquidity or a change in competing prices.

Market comparison must use a quote captured no later than the forecast's as-of time. For in-play comparison, the model and market need to be aligned to the same match state and a defensible time window.

The key question is not merely whether ELASTICO disagrees with the market. It is whether the difference is persistent, calibrated, available at an executable price and robust after margin and trading costs.

## 8. Agentic intelligence and explanation

The language model belongs above the statistical system as a research orchestrator and explanation layer.

A future investigation flow should be able to:

1. Resolve the user's fixture, team, player or market question.
2. Retrieve the latest canonical match-state snapshot.
3. Inspect event history, tactical features, lineups and market observations.
4. Invoke the relevant statistical and simulation tools.
5. Run conditional scenarios when the user asks what-if questions.
6. Check data quality, missing observations and contradictory providers.
7. Compare current and previous forecasts and identify which inputs moved the result.
8. Return a source-aware explanation with the model version, as-of time and uncertainty.

The LLM must not generate the numerical probability in natural language. It may explain a probability computed by the model, question whether a model is appropriate, request more evidence and orchestrate the tools.

Every explanation should make it clear which claims are observed facts, derived measurements, statistical estimates, interpretations or unknowns.

## 9. Data and runtime requirements

### 9.1 Minimum observation contract

A durable event observation should carry at least:

- Canonical fixture ID.
- Provider and provider fixture ID.
- Provider event ID or source sequence.
- Event type and affected team/player.
- Period, minute and second where supplied.
- Coordinates and structured attributes where supplied.
- Provider event time.
- First observed time and retrieval time.
- Raw provider payload or immutable payload reference.
- Content hash and correction/revision relationship.
- Validation state and identity-resolution status.

A live snapshot should preserve the provider's current score, period, minute, status and available match statistics with the same source and time metadata.

### 9.2 Proposed persistent data concepts

The current Prisma schema does not yet support this full model. The target additions should be designed around:

- **MatchObservation:** immutable provider snapshots, source time, received time, score and state.
- **MatchEventRevision:** immutable event records and correction history.
- **PlayerPositionObservation:** player/ball coordinates, frame time, provider and tracking coverage.
- **MatchFeatureSnapshot:** versioned derived features linked to the underlying observation IDs.
- **LiveForecast:** immutable probability outputs with model version, state snapshot and as-of cutoff.
- **ForecastEvaluation:** final and intermediate outcome evaluation, proper scoring rules and calibration metadata.
- **ModelArtifact / ModelCalibration:** trained parameters, training data versions, validation windows, sample sizes and promotion state.

Schema changes should use reviewed Prisma migrations. Do not make production schema changes by an unreviewed build-time database push.

### 9.3 Live ingestion and deployment shape

The UI must not make one provider request per viewer or per refresh.

Use a shared collector:

1. Discover active fixtures.
2. Subscribe to provider events where available, otherwise poll at a cadence allowed by the provider contract and quota.
3. Persist raw observations once.
4. Deduplicate by provider identity and source sequence.
5. Detect missing sequence ranges and recover/backfill them.
6. Reconcile provider corrections.
7. Rebuild canonical match state.
8. Publish the newest state version for all consumers.

A serverless web route is suitable for a bounded forecast request. It is not a substitute for a durable, low-latency event collector. If the provider only offers polling, the polling schedule must respect the plan and measured feed latency. A paid event stream or webhook plus a queue/worker may become necessary.

The current API-Sports free-plan quota is not a credible basis for a large number of per-user live requests. The repository's current Vercel fixture schedule runs every two hours, which is useful for general fixture maintenance but is not a live observation cadence. The prototype route is therefore administrator-only, rate-limited and intended for controlled research. It must be replaced with shared, quota-aware ingestion before wider use.

## 10. Evaluation: live predictions must earn trust

Pre-match and in-play forecasts require separate evaluation programmes.

### Pre-match evaluation

Use chronological walk-forward splits. At each historical kickoff, reconstruct only what was available at the forecast cutoff.

Compare:

- League base-rate model.
- ELO baseline.
- Independent Poisson and Dixon-Coles.
- Dynamic Bayesian attack/defence.
- Margin-adjusted market baseline.
- Candidate feature-rich models.

### In-play evaluation

Save forecasts at fixed match-time checkpoints, for example 15, 30, 45, 60, 75 and 85 minutes, plus event-triggered checkpoints after material events.

For each forecast, preserve the current state and estimate the final outcome. Score it only after the match has concluded.

Metrics include:

- Multiclass log loss.
- Multiclass Brier score.
- Ranked probability score.
- Outcome-specific reliability diagrams and calibration error.
- Scoreline log score and distribution calibration.
- Time-to-next-goal and event-hazard scoring where appropriate.
- Market comparison on the same fixture and observation window.

Evaluate by league, season, score state, match minute, provider coverage and model version. Report sample counts and uncertainty intervals. Do not hide poorly performing segments inside one aggregate score.

Profitability is a separate test. It requires realistic prices, available limits, execution assumptions, bookmaker margin, exchange fees and variance. A positive model-minus-market probability difference is not, on its own, a profitable edge.

### Promotion gates

A live model cannot be promoted until it has:

- Point-in-time event and feature replay.
- Sufficient observations across leagues, seasons and match states.
- Calibration on held-out chronological windows.
- Performance compared with strong statistical and market baselines.
- Robustness checks for provider outages, missing events and corrections.
- Stable probability outputs and uncertainty coverage.
- Versioned rollback and monitoring.
- A documented reason why it adds useful information.

Passing TypeScript, unit tests or Monte Carlo invariants is not evidence of predictive skill.

## 11. Build sequence

### Stage 1 — Live probability baseline (current implementation)

- Exact score-conditioned Gamma-Poisson update.
- Fresh API-Sports live fixture fetch.
- Point-in-time pre-match prior from the research Bayesian model.
- Regulation-time 1X2, totals, BTTS and scoreline distribution.
- Stale observation and identity checks.
- Explicit candidate status; no staking advice or promotion.

### Stage 2 — Durable real-time observation ledger

- Migrations for immutable observations and event revisions.
- Central fixture collector, quota-aware scheduler and retry queue.
- Provider event reconciliation and idempotency.
- Data-quality monitoring and replay.
- Correct nullable/complete score semantics.

### Stage 3 — Historical in-play replay

- Build a dataset of observations and forecast cutoffs.
- Reconstruct what the system knew at each historical minute.
- Establish score-only baseline metrics.
- Validate whether the score-conditioned model improves on simpler live market and statistical baselines.

### Stage 4 — Multi-signal state model

- Ingest shots, xG, lineups, cards, substitutions and event sequences.
- Add tactical features with source-quality metadata.
- Train state-dependent goal-intensity and event-hazard models.
- Test features through ablation: each new signal must demonstrate incremental value.

### Stage 5 — Full scenario simulation

- Simulate future event paths using learned transition and hazard models.
- Add posterior uncertainty, shared tempo and event dependence.
- Generate all supported markets from one coherent trajectory distribution.
- Evaluate scenario calibration and sensitivity.

### Stage 6 — Intelligence orchestration

- Shared capability registry.
- Match-aware tool selection and evidence retrieval.
- Unified explanations of probability changes.
- Scenario investigation and source conflict handling.
- User-visible audit trail of observations, computations and model versions.

### Stage 7 — Controlled production promotion

- Run in shadow mode beside existing outputs.
- Compare in real time with market and benchmark forecasts.
- Promote only models that pass predeclared gates.
- Keep rollback, model monitoring and customer-facing uncertainty disclosures.

## 12. Current implementation status and honest limitations

The current build branch adds:

- **src/lib/live-probability-engine.ts:** exact score-conditioned Gamma-Poisson posterior predictive engine.
- **src/lib/live-probability-engine.test.ts:** mathematical and input-validation tests.
- **src/app/api/intelligence/live/[matchId]/forecast/route.ts:** administrator-only, rate-limited, no-store live forecast endpoint using API-Sports.
- An API-Sports fetch option so live fixture retrieval bypasses the normal 120-second cache.
- A test-script entry for the new unit suite.

The endpoint takes a pre-kickoff prior from the current Bayesian candidate, fetches the current API-Sports live score/minute and computes a new in-play distribution.

It is not yet a full real-time tactical intelligence system. It does not persist a continuous event stream, use xG pressure, model red cards or substitutions, infer formations, simulate full event paths, or compare in-play bookmaker prices. It is not historically calibrated and is not approved for betting recommendations.

The score prior also inherits an existing data-integrity limitation: the current Match schema uses non-null score fields defaulting to zero, and at least one ingestion path has mapped provider nulls to zero. That must be corrected before the historical prior is trusted for customer-facing use.

The live endpoint makes a fresh provider call on demand. It is a bounded prototype, not the shared collection architecture required for scale. The collector and immutable observation ledger are the next infrastructure stage.

**The governing principle:** ELASTICO should always reason probabilistically about the match as it is now and the futures that may follow. The strength of those probabilities must be earned by the quality of the observations, the validity of the model and measured performance against chronological evidence.
