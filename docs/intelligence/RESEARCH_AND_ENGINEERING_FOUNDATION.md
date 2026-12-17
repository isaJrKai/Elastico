# ELASTICO Intelligence Foundation — Research and Engineering Direction

**Status:** Research foundation / executable candidate models (CI-validated; not production-promoted)  
**Repository baseline:** `main` at the December 17, 2026 review  
**Scope:** Football forecasting, live match inference, market analysis, crash-game probability/fairness research, and quantum-computing claims  
**Rule:** No new model is promoted to production until it beats a chronological baseline on held-out data and is acceptably calibrated.

---

## 1. The problem we are solving

ELASTICO should become a football intelligence system, not a collection of prediction screens and an LLM chat box.

Its intelligence must come from a traceable pipeline:

```
Observe → Resolve → Retrieve → Estimate → Simulate → Validate → Explain → Learn
```

The language model is the analyst interface and orchestrator. It must not invent probabilities or substitute fluent text for statistical computation. Numeric forecasts are produced by versioned analytical engines, accompanied by input snapshots, provenance, uncertainty, and evaluation history.

Football forecasting and crash-game analysis are related through probability, stochastic processes, expected value, and risk. They are not the same prediction problem and must not be collapsed into one model.

## 2. Current-code audit: what exists and what is not yet joined up

The following findings were checked against the repository files on the reviewed `main` branch.

| Area | Current implementation | Assessment |
|---|---|---|
| Data providers | ESPN, API-Sports, Understat and The Odds API clients / sync routes | Real provider integrations exist; coverage and freshness vary. |
| Canonical identities | `CanonicalTeam`, `SourceIdentity`, `canonical-entity.ts`, `entity-resolution.ts` | A useful foundation exists; identity-linking paths still need correctness review. |
| xG | Understat service and `TeamAnalytic` storage; match xG fields carry source/truth labels | Partially integrated, not a complete shot-level event warehouse. |
| AI retrieval | `evidence-builder.ts` retrieves match, team, analytics, news, standings, odds and H2H | Better than the earlier no-retrieval version, but mostly fixed lookup logic and string-based entity extraction. |
| AI orchestration | `api/chat/route.ts` injects evidence into a plain chat-completion request | No proper model-directed tool loop that selects and executes analytical tools. |
| Prediction engine | ELO/goal-intensity inputs, GARCH scaling, Merton-style jumps, Poisson sampling, Monte Carlo, Kelly and market-movement helpers | Computational components exist; the full method has not been demonstrated to outperform simpler models. |
| Forecast inputs | `MatchInput` is submitted to `/api/prediction-engine/simulate` by the caller | The endpoint does not independently assemble a verified point-in-time dataset for the requested fixture. |
| Evaluation | Unit tests cover input validation and mathematical invariants | The current tests do not establish historical forecast skill, calibration or profitability. |
| Learning | User prediction records and actual outcomes exist | This is not yet a validated model-feedback and retraining loop. |

### Specific methodological concerns

1. **Finance-style diffusion is not automatically a football scoring model.** The current simulator perturbs expected-goal intensities through lognormal diffusion and Poisson jumps, then samples goals from Poisson distributions. GARCH and Merton jump-diffusion are candidates to test, not evidence of predictive skill. Football scores are discrete counts; live goals and other events have match-state-dependent intensities. They need a model designed and tested for those data.

2. **The current GARCH and jump parameters are weakly identified.** The code falls back to fixed jump parameters when residual histories are short. A default parameter is an assumption, not learned evidence. Every fallback prior must be explicit, versioned and tested for sensitivity.

3. **The confidence label is not calibrated confidence.** The simulator labels a forecast according to whether the largest 1X2 outcome probability crosses fixed thresholds. A 60% outcome probability is not proof that forecasts labelled “high” are correct 60% of the time. Confidence needs empirical calibration and uncertainty intervals.

4. **The volatility score is a heuristic.** It is derived from a small set of random goal draws and a hand-set transformation. It should not be presented as a validated match-risk measure.

5. **The Asian-handicap calculation is not the same simulation as the main result calculation.** Its internal resampling omits parts of the jump process used by the 1X2 simulation. Market probabilities should be derived consistently from one coherent predictive score distribution.

6. **The system needs a proper market baseline.** Odds are time-stamped and persisted, which is good. Forecast comparisons must use the odds available at the exact forecast timestamp, remove bookmaker margin when estimating market probabilities, and avoid using closing prices for a forecast supposedly made earlier.

7. **The chat layer does not call the engine.** It retrieves evidence and gives it to an LLM, but the LLM cannot currently choose a validated operation such as resolve fixture → retrieve point-in-time features → run forecast → compare market → inspect calibration.

8. **The existing unit tests are not a backtest.** A simulation can produce normalized probabilities and pass unit tests while being a poor predictor. Historical rolling-origin tests are a release gate, not an optional analytics report.

The current API-Sports client reads `API_SPORTS_KEY` server-side. Reconfiguring that key will improve access to API-Sports data, but it will not solve these architectural or statistical problems. Do not expose provider keys in the browser or commit them to Git.



### Additional verified finding: persisted ELO is not a trustworthy dynamic rating

A second pass traced `src/app/api/predictions/compute/route.ts`, `src/lib/predictions.ts`, and the prior product-truth audit:

- The compute route checks that team aggregate history appears recent and sourced, but then reads `Team.eloRating` directly. That does not prove the rating itself was calculated from the same point-in-time history.
- The August 2026 product-truth audit states that the stored team ELO values originated as hand-crafted seed values and had no live rating-update process. The current `prisma/seed.ts` has since been reduced to application defaults, but existing database rows may still contain legacy ratings.
- `calculateElo()` returns `homeEloNew` and `awayEloNew` as though the home team won. That is only a hypothetical update and must never be persisted as an actual rating without the observed match result.
- The compute endpoint labels output as a statistical baseline not trained or independently validated. Preserve that disclosure.

A new pure helper, `src/lib/rolling-elo.ts`, reconstructs same-competition ratings chronologically from historical results. It excludes a result if its kickoff was at/after the forecast timestamp or if ELASTICO only ingested it after that timestamp. It is a testable baseline, not yet wired into the production endpoint. Its first release must compare its rolling forecasts against the old rating and market baselines before replacing anything.

## 3. Research foundation (2020–2026)

These are the first research anchors for the implementation. They are selected for direct relevance to football scoring, live forecasting, market comparison, crash-game expected value, and probabilistic computation.

### A. Dynamic Bayesian football forecasts

**Macrì-Demartino, Egidi and Torelli (2026), “Bayesian weighted discrete-time dynamic models for association football prediction.”** *Journal of the Royal Statistical Society: Series C: Applied Statistics*, DOI [10.1093/jrsssc/qlag032](https://doi.org/10.1093/jrsssc/qlag032). The paper models changing attack and defence strengths with period-specific commensurate priors and adaptive shrinkage. The important implication is that team strength should evolve over time and adapt when performance changes, rather than remain a static rating or be overreactive to the last few matches. [Publisher record](https://academic.oup.com/jrsssc/advance-article/doi/10.1093/jrsssc/qlag032/8704597).

**Divekar, Deb and Roy (2024), “Real-time forecasting within soccer matches through a Bayesian lens.”** *Journal of the Royal Statistical Society: Series A*, 187(2), 513–540, DOI [10.1093/jrsssa/qnad136](https://doi.org/10.1093/jrsssa/qnad136). The paper uses sequential match events and a Bayesian multinomial-probit framework to update match-result forecasts as the game evolves. This is a direct reference for an in-play inference engine, not just a pre-match predictor. [Open article](https://academic.oup.com/jrsssa/article/187/2/513/7512935).

**Ribeiro et al. (2025), “A Bayesian approach to predict performance in football: a case study.”** *Frontiers in Sports and Active Living*, DOI [10.3389/fspor.2025.1486928](https://doi.org/10.3389/fspor.2025.1486928). The study evaluates ten Poisson regression variants, including hierarchical structures, overdispersion and time-varying parameters, using previous-season information as priors. Its reported best model was a dynamic zero-inflated Poisson specification for the studied 2022 Brazilian Serie A data. This supports testing dynamic and zero-inflated count models rather than assuming one universal distribution. [Full article](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2025.1486928/full).

### B. Match events as stochastic processes

**Maia, Pennanen, da Silva and Targino (2025), “Stochastic modelling of football matches using dynamic regressors.”** *International Journal of Forecasting*, DOI [10.1016/j.ijforecast.2025.10.006](https://doi.org/10.1016/j.ijforecast.2025.10.006). The paper models goals and other events as Cox processes (doubly stochastic Poisson processes). Their event intensities respond to match state and other observed events. This is a mathematically more natural candidate for live football than treating a match as a continuously traded asset price. The reported effects of score state and red cards show why the in-game model must condition on the evolving state. [Publisher abstract](https://www.sciencedirect.com/science/article/abs/pii/S0169207025001025).

### C. Shot quality and event data

**Anzer and Bauer (2021), “A Goal Scoring Probability Model for Shots Based on Synchronized Positional and Event Data in Football (Soccer).”** *Frontiers in Sports and Active Living*, DOI [10.3389/fspor.2021.624475](https://doi.org/10.3389/fspor.2021.624475). Their xG work uses 105,627 Bundesliga shots with synchronized position and event information. The lesson is important for ELASTICO: shot quality depends on the situation and geometry; shots-on-target multiplied by a constant is not an acceptable xG substitute. [Full article](https://www.frontiersin.org/journals/sports-and-active-living/articles/10.3389/fspor.2021.624475/full).

### D. Betting markets as a benchmark, not an enemy to ignore

**Hegarty and Whelan (2025), “Forecasting soccer matches with betting odds: A tale of two markets.”** *International Journal of Forecasting*, 41(2), 803–820, DOI [10.1016/j.ijforecast.2024.06.013](https://doi.org/10.1016/j.ijforecast.2024.06.013). The paper finds differences between traditional 1X2 and Asian-handicap market forecasting properties and shows the importance of mapping prices into probabilities correctly. ELASTICO must benchmark against the market and must not treat raw odds as fair probabilities without accounting for margin. [Research record](https://ideas.repec.org/a/eee/intfor/v41y2025i2p803-820.html).

### E. Crash-game probability and expected value

**Scott, Sher and Daigle (2026), “Cash or Crash: Return to Player Percentages and Expected Value of Crash Games.”** *UNLV Gaming Research & Review Journal*, 30(1), DOI [10.9741/2327-8455.1509](https://doi.org/10.9741/2327-8455.1509). This is directly relevant to crash games: it derives expected values and analyses RTP and player behaviour using data from two crash games. It should be used to construct a crash-game probability and expected-value laboratory, not to imply that a past multiplier predicts the next one. [Research article and download](https://oasis.library.unlv.edu/grrj/vol30/iss1/1/).

### F. Quantum algorithms: a real but separate research track

**An, Linden, Liu, Montanaro, Shao and Wang (2021), “Quantum-accelerated multilevel Monte Carlo methods for stochastic differential equations in mathematical finance.”** *Quantum*, 5, 481, DOI [10.22331/q-2021-06-24-481](https://doi.org/10.22331/q-2021-06-24-481). The paper presents theoretical quantum algorithms with a quadratic speed-up for multilevel Monte Carlo estimation in specified settings, including financial SDE examples. This is a genuine mathematical result, but it does not provide a quantum football predictor, crack cryptographic randomness, or create information that is absent from the data. The implementation depends on quantum-oracle/circuit assumptions and appropriate quantum hardware. [Full research page](https://quantum-journal.org/papers/q-2021-06-24-481/).

## 4. Open-source and data references to evaluate

These are reference implementations and datasets, not dependencies to copy wholesale.

- **[footBayes](https://github.com/LeoEgidi/footBayes)** — Bayesian and maximum-likelihood football models, static/dynamic attack-defence abilities, posterior predictive checks, and model comparison. It now documents dynamic weighted models including the 2026 approach. Its package is GPL-2: inspect and benchmark it, but do not copy its implementation into ELASTICO without a deliberate licence review.
- **[StatsBomb Open Data](https://github.com/hudl/open-data)** — publicly available competitions, matches, events, lineups and selected 360 data. This is useful for validating event/shot feature extraction and spatial analysis. Respect its attribution and use conditions.
- **[socceraction](https://github.com/ML-KULeuven/socceraction)** — open-source conversion of provider event data to SPADL and implementations of possession-value frameworks such as VAEP. It can inform event normalization and tactical-value research; it is not a drop-in forecast engine. Its repository is MIT-licensed.
- **Hugging Face** — use model and dataset cards to assess football-news classification, entity extraction, multilingual name resolution and document retrieval. Do not use an LLM or a generic language model to invent match probabilities. Any model used must have a documented dataset, licence, evaluation method, and inference cost.
- **Reddit, X/Twitter and analyst communities** — use only as hypothesis and source-discovery channels. Community beliefs, tipster records and screenshots are not ground truth. Verify every useful claim against match records, odds snapshots, published methodology or reproducible analysis.

## 5. Mathematical blueprint

The following equations define candidate model families. They are not yet production parameters. Each family must be estimated from ELASTICO's verified data and tested through the evaluation constitution below.

### A. Dynamic attack and defence state

For team \(i\) at time \(t\), maintain latent attack strength \(a_{i,t}\) and defensive strength \(d_{i,t}\). A simple dynamic prior is:

\[
a_{i,t} = a_{i,t-1} + \epsilon^{(a)}_{i,t}, \qquad
d_{i,t} = d_{i,t-1} + \epsilon^{(d)}_{i,t}
\]

with \(\epsilon^{(a)}_{i,t}\sim\mathcal{N}(0,\sigma^2_{a,i}\Delta t)\) and analogous defence noise. The innovation variance determines how quickly the model can adapt; it must be estimated or validated, not chosen to make the latest results look important.

A candidate pre-match goal intensity is:

\[
\log \lambda_{H,t} = \mu + h_t + a_{H,t} - d_{A,t} + \beta^T x_t
\]
\[
\log \lambda_{A,t} = \mu + a_{A,t} - d_{H,t} + \gamma^T x_t
\]

where \(h_t\) is home advantage and \(x_t\) contains only point-in-time covariates (rest, venue, competition, verified lineups, shot-quality aggregates, and so on). A hierarchical prior can partially pool teams and leagues, especially when a team has little current-season data.

The score model is then estimated from a portfolio of count distributions: Poisson, bivariate Poisson / low-score adjusted variants, negative-binomial and zero-inflated alternatives. We select the distribution with the best held-out predictive scores and residual diagnostics—not the most elaborate formula.

### B. Posterior predictive probabilities

A Bayesian forecast integrates over uncertainty in the model parameters:

\[
p(y_{t+1}\mid D_t) =
\int p(y_{t+1}\mid\theta,D_t)\,p(\theta\mid D_t)\,d\theta
\]

In practice, draw \(\theta^{(m)}\) from the posterior, draw a scoreline from the conditional goal model, and aggregate the sampled outcomes. This captures both match randomness and uncertainty about the underlying team strengths. The Monte Carlo standard error for an estimated event probability \(\hat p\) from \(N\) independent samples is approximately \(\sqrt{\hat p(1-\hat p)/N}\); this is simulation error only, not total forecast uncertainty.

### C. Live event intensity

For in-play forecasting, define a history \(\mathcal{F}_t\) containing events observed up to minute \(t\). A candidate home-goal intensity is:

\[
\lambda_H(t\mid\mathcal{F}_t)=
\exp\!\left(
\beta_0 + \beta_1 a_H - \beta_2 d_A
+ \beta_3 s_t + \beta_4 r_{H,t} + \beta_5 r_{A,t}
+ f(t) + \beta^T z_t
\right)
\]

where \(s_t\) is the current score state, \(r_{H,t},r_{A,t}\) encode red-card state, \(f(t)\) captures time dependence, and \(z_t\) contains other verified live covariates. Conditional event counts over a small interval can be modelled as Poisson with rate \(\lambda_H(t)\Delta t\); allowing the intensity itself to evolve stochastically gives a Cox-process formulation. The away process is modelled separately, with dependence introduced only where data supports it.

### D. Shot-level expected goals

For shot \(j\), estimate:

\[
xG_j = P(\text{goal}_j=1\mid\text{shot context}_j)
\]

using features such as distance, angle, body part, play pattern, pressure, goalkeeper/defender locations when available, and match state. Team xG is \(\sum_j xG_j\). The model is calibrated on temporally held-out shots and compared with provider labels. A provider's xG remains provider data; an ELASTICO-trained model is separately labelled. Shots-on-target multiplied by a constant is not xG.

### E. Probability scoring and calibration

For outcome probabilities \(p_H,p_D,p_A\) and one-hot actual outcome \(o\), use:

\[
\text{LogLoss}=-\log p_{\text{actual}}, \qquad
\text{Brier}=\sum_{k\in\{H,D,A\}}(p_k-o_k)^2
\]

For the ordered goal-difference outcomes away < draw < home, the ranked probability score compares cumulative probabilities:

\[
\text{RPS}=\frac{1}{2}\sum_{k=1}^{2}
\left(F_p(k)-F_o(k)\right)^2
\]

Calibration is assessed one-vs-rest for each outcome: within a probability bin, compare mean forecast probability with the observed outcome frequency. Empty bins are unavailable, not zero.

### F. Market probabilities and expected value

For decimal odds \(o_H,o_D,o_A\), raw implied probabilities are \(q_i=1/o_i\). A simple proportional de-vig transform is:

\[
q_i^{\text{fair}}=\frac{q_i}{q_H+q_D+q_A}
\]

Other margin-removal methods may be tested, especially for markets with known favourite-longshot effects. Compare model probabilities with normalized market probabilities for forecast skill. At a quoted decimal price \(o\), the expected net return per unit stake under model probability \(p\) is:

\[
EV = p\,o - 1
\]

This is distinct from the probability difference \(p-q^{\text{fair}}\). Do not describe one as the other. Portfolio sizing must account for uncertainty and dependence between positions; until a validated joint-risk model exists, the product should avoid presenting independent Kelly fractions as an optimized portfolio.

### G. Crash-game cash-out expectation

For a game with crash multiplier \(M\) and a fixed cash-out threshold \(x\), if the published rules pay \(x\) on survival and zero otherwise, the expected net return per unit stake is:

\[
EV(x)=x\,P(M\ge x)-1
\]

The survival distribution \(P(M\ge x)\) must come from that exact game's disclosed result-generation formula and observed/verified records. A different operator or game can use a different formula and house edge. Historical streaks are not a substitute for the hidden seed and do not make the next round “due.”

### H. Quantum Monte Carlo scope

Quantum amplitude-estimation methods can, under suitable oracle and circuit assumptions, improve the query complexity of some expectation-estimation problems from classical Monte Carlo's \(O(\varepsilon^{-2})\) sampling dependence to a quantum \(O(\varepsilon^{-1})\)-type dependence. This is an algorithmic complexity result, not a claim that ELASTICO can currently get a better match prediction by calling a quantum model. Data encoding, oracle construction, hardware, noise and total end-to-end runtime must be included in any future comparison.

---

## 6. Target architecture

```
PROVIDER + HISTORICAL DATA
  ESPN / API-Sports / Understat / StatsBomb / Odds
                 │
                 ▼
       Canonical identity resolution
                 │
                 ▼
       Point-in-time feature snapshots
       (what was knowable at forecast time)
                 │
                 ▼
          INTELLIGENCE ORCHESTRATOR
       intent → tools → evidence plan
                 │
        ┌────────┼───────────┐
        ▼        ▼           ▼
   Bayesian   Goal/event   Market & news
   team state  processes    context
        │        │           │
        └────────┼───────────┘
                 ▼
       Posterior predictive simulation
                 │
                 ▼
      Calibration + uncertainty + checks
                 │
                 ▼
       Market benchmark / edge analysis
                 │
                 ▼
       Structured forecast with provenance
                 │
                 ▼
       Outcome evaluation and model updates
```

### Model portfolio — hypotheses to test

1. **Dynamic team-strength model:** latent attacking and defensive strengths with Bayesian evolution over time. New observations update the posterior, with adaptive shrinkage so noisy short runs do not overrule long-term strength.
2. **Goal-distribution models:** compare independent Poisson, bivariate Poisson/Dixon–Coles, negative-binomial, zero-inflated and Bayesian hierarchical variants. Select by held-out predictive performance, not reputation.
3. **xG / shot-quality model:** use source xG with provenance where available. For event-data competitions, test a calibrated shot model using location, angle, body part, assist type, defensive pressure and match context. Keep provider xG distinct from ELASTICO-derived xG.
4. **In-play event model:** model goal/card/substitution intensities conditionally on minute, score, red cards, lineups and other available match events. Cox-process and sequential Bayesian updates are candidates.
5. **Posterior predictive engine:** sample model parameters and match outcomes to obtain scoreline distributions, 1X2, totals, BTTS and handicap probabilities. Report Monte Carlo error and predictive uncertainty separately.
6. **Market model:** retain timestamped odds, calculate margin-adjusted market probabilities, evaluate line movement only with correctly ordered snapshots, and compare every ELASTICO model to the market available at the same timestamp.
7. **News and lineup evidence:** classify and extract facts from sourced documents. These become timestamped model inputs only after validation; an LLM summary is not a fact source.

No fixed ensemble weights should be hand-picked. Use rolling-origin validation to learn or reject combinations. The model portfolio must be allowed to conclude that the market is better.

## 8. Aviator / crash games: what we can legitimately model

Crash games need a separate subsystem, tentatively **Crash Probability & Fairness Lab**.

For a game that uses a properly implemented provably-fair cryptographic scheme, the round result is derived from secret and client seed material using a cryptographic hash. The operator may publish a commitment to a future server seed before the round and reveal the seed afterwards. The commitment allows ex-post verification; it does not reveal the hidden seed. Spribe's public explanation describes a pre-round server-seed hash and a combined SHA-512 value used to derive the round result. Exact Aviator verification must follow the specific documented game version and inputs, not assumptions about another crash game's implementation. [Spribe provably-fair explanation](https://spribee.com/provably-fair/).

**What we can build:**
- An independent verifier for completed rounds when the required disclosed seed inputs and exact algorithm are available.
- A distribution and expected-value calculator for stated crash-point formulas and cash-out policies.
- Statistical diagnostics for observed histories: goodness-of-fit, empirical survival curves, tail-frequency checks, independence/autocorrelation tests, regime/change-point checks and sample-size-aware confidence intervals.
- A fairness report that distinguishes “consistent with the claimed distribution” from “cryptographically verified.”
- A clear warning when the data is insufficient, truncated, selected, or not independently verifiable.

**What we must not claim:** a streak of low multipliers does not imply a high multiplier is “due.” A fitted distribution does not reveal a future secret seed. Statistical tests can detect some forms of bias or dependence; passing them does not prove future outcomes are predictable.

The crash model must never feed the football model. A football match is a physical event with observable covariates and evolving state. A crash game's next result may be cryptographically precommitted and intentionally independent of prior outcomes.

## 9. Quantum probability: use the mathematics honestly

Quantum amplitude estimation is worth keeping as a research note because it can reduce the query complexity of certain Monte Carlo expectation-estimation problems. However, it is not an upgrade switch for ELASTICO's current TypeScript Monte Carlo code. It needs a suitable quantum circuit/oracle representation and hardware; loading classical sports data and model state into that representation is itself a major cost.

The near-term ELASTICO priority is to improve the classical probabilistic model, validate it, and measure uncertainty. Quantum work is an isolated future benchmark: choose a well-defined expectation-estimation problem, estimate end-to-end circuit and data-loading costs, and compare with optimized classical Monte Carlo. No “quantum-enhanced prediction” claim before a reproducible advantage is demonstrated.

## 10. Evaluation constitution

Every model release must pass all of the following:

- **Chronological split:** train only on information available before each forecast timestamp; validate on later matches; never randomly split across time.
- **Point-in-time integrity:** lineups, injuries, odds, news and match statistics must not leak information from after kickoff or after the prediction timestamp.
- **Baselines:** compare with naive league/base-rate forecasts, simple Poisson, dynamic Bayesian goal models, and margin-adjusted market probabilities.
- **Proper scoring:** log loss and Brier score for 1X2; ranked probability score for ordered outcomes; distributional score / calibration checks for scorelines and totals.
- **Calibration:** reliability plots and calibration error by league, season and probability band; use a separate calibration period or nested validation.
- **Uncertainty:** distinguish aleatoric uncertainty (football randomness) from epistemic uncertainty (limited data/model uncertainty); show intervals and sample sizes.
- **Robustness:** evaluate by competition, home/away, favourites/underdogs, season, data completeness and provider.
- **Ablations:** remove one data source or feature family at a time to establish whether it contributes signal.
- **Market comparison:** report performance versus the market at the same forecast timestamp; use closing-line information only as a later diagnostic.
- **No fabricated performance:** no accuracy, ROI, edge, “sharp money,” or confidence claim without a reproducible sample, evaluation dates, baseline and uncertainty.

## 11. Implementation sequence

**Stage 0 — Research and audit (this document).** Freeze the methodology questions and establish the current code/data contract. Do not change production probabilities in this stage.

**Stage 1 — Forecast evidence contract.** Define a typed, point-in-time match feature snapshot with canonical fixture/team IDs, source and timestamp on every feature, missingness, freshness, truth class and validation status. Build a single server-side loader from the database. Ensure the simulation endpoint no longer relies on unverified client-supplied analytical inputs for canonical forecasts.

**Stage 2 — Backtest harness.** Build a deterministic, reproducible rolling-origin evaluation harness using historical match results and timestamped odds. Generate score distributions from current engine and baseline models. Publish model-vs-market scores before changing the production engine.

**Stage 3 — Bayesian dynamic core.** Implement or integrate a dynamic Bayesian attack/defence model, benchmark it against current ELO and goal-intensity approaches, and persist model version / forecast provenance.

**Stage 4 — Live event intelligence.** Add a match-state engine using sequential events and Cox-process candidates when the event stream supports them.

**Stage 5 — AI orchestration.** Add a constrained tool registry: resolve fixture/team/player, retrieve verified evidence, run selected models, compare markets, inspect historical performance and generate a cited explanation. The LLM may choose tools but cannot fabricate their results.

**Stage 6 — Learning and calibration.** Evaluate settled forecasts, monitor calibration drift, and retrain/recalibrate only under versioned, reproducible jobs.

**Parallel research — Crash Probability & Fairness Lab.** Implement only as a separate verifier/diagnostic package after the target game's documented algorithm and data access are established.

## 12. First engineering decisions

- Keep the existing Next.js, Prisma/PostgreSQL, provider and canonical-entity architecture. Do not create a second prediction database or duplicate engines.
- Do not port GPL-2 source files from footBayes into the application. Reimplement validated methods from published mathematics or keep the GPL tool isolated as a research benchmark after licence review.
- Do not make GARCH or Merton jump-diffusion mandatory. Keep them behind experiments until they outperform appropriate count/event-process baselines in walk-forward tests.
- Do not add quantum dependencies or market-facing “quantum” claims.
- Do not use the LLM as the numerical forecasting engine.
- Do not execute schema changes or production data mutations until the feature snapshot and forecast-audit model are designed and migration safety is reviewed.

**The standard is not “more advanced mathematics.” The standard is a more accurate, calibrated, explainable forecast on genuinely unseen matches.**




## 13. Executable foundation added on the research branch — December 17, 2026

The following code exists on `research/intelligence-foundation-2026`. The latest branch head `f5717e0416dafbbf060b50b5e64626fbd1942ddc` passed CI run #675 (unit tests, lint, type-check and production build). It is deliberately isolated from the production prediction experience.

| Component | What it does | What it does not claim |
|---|---|---|
| `forecast-evaluation.ts` | Log loss, multiclass Brier, ranked probability score, calibration bins, matched model/market comparison, and guards against duplicate fixtures, mixed model versions and future market snapshots | It is not yet a historical backtest runner; it scores supplied, already-settled forecasts. |
| `rolling-elo.ts` | Reconstructs ratings chronologically from completed, same-competition results available before the forecast cutoff | It is not a calibrated probability model and does not trust stored `Team.eloRating`. |
| `forecast-context.ts` | Read-only, point-in-time fixture evidence assembled from PostgreSQL: result history, source-matched Understat xG/xGA, timestamped odds, recent goals-conceded rates, reconstructed ELO and the Bayesian strength fit | Existing tables are not a complete immutable event/odds warehouse. A later overwrite can make an old historic snapshot unavailable; the cutoff guard excludes rows whose current last-sync timestamp is later than the forecast. |
| `bayesian-attack-defence.ts` | Recency-weighted Gamma-Poisson mean-field approximation for attack, defensive susceptibility and home advantage; exposes posterior means, variances, effective sample weight and data sufficiency | It is **not** an exact MCMC posterior, and is **not** an implementation of the 2026 paper's adaptive commensurate-prior / spike-and-slab method. |
| `bayesian-score-forecast.ts` | Samples the Gamma latent factors and then home/away Poisson scores; returns posterior-predictive 1X2, totals, BTTS, scorelines, goal-intensity intervals and Monte Carlo standard errors | It assumes conditionally independent goal counts and has no live event covariates or calibrated link to betting profitability. |
| `xg-poisson-baseline.ts` | Transparent independent-Poisson benchmark using team xG and opponent xGA | It is a simple baseline, not a discovered edge. |
| `/api/intelligence/forecast/[matchId]/context` | Authenticated, rate-limited, read-only evidence endpoint | It does not write forecast snapshots or mutate the production engine. |
| `/api/intelligence/forecast/[matchId]` | Authenticated independent-Poisson candidate endpoint | It does not create a user prediction or replace the existing API. |
| `/api/intelligence/forecast/[matchId]/bayesian` | Authenticated Bayesian posterior-predictive candidate endpoint | It is research output, not a recommended bet or production-promoted forecast. |

The current implementation purposely returns unavailable or insufficient status when the needed data is absent. The Understat team-analytic table does not persist the number of matches used to create its xG/xGA averages, so the context marks that sample size as unknown instead of inventing it.

### Test and deployment gate

The CI suite now includes unit coverage for forecast scoring and calibration, chronological ELO filtering, point-in-time feature transformations, xG-based score distributions, Bayesian posterior fitting and reproducible posterior-predictive simulation. A green CI build demonstrates type correctness and packaging; it does **not** demonstrate forecast skill. No production migration, database writes, key changes, live deployment or replacement of existing prediction probabilities has been made.

### What remains before we can say “intelligent”

1. A durable immutable forecast ledger is required. Current user `Prediction` rows do not preserve the full 1X2 probability vector, model version, data/market snapshot and calibration metadata needed for rigorous outcome evaluation.
2. Build a rolling-origin backtest runner over point-in-time fixture and market snapshots, with benchmark scores and calibration reports by league/season.
3. Compare independent Poisson, current engine, rolling ELO, Bayesian posterior-predictive and de-vigged market forecasts on exactly the same fixtures.
4. Only after evaluation should we decide whether to add Dixon–Coles dependence correction, negative-binomial/zero-inflated goal distributions, dynamic Bayesian priors or in-play Cox-process state updates.
5. Add a constrained AI tool loop after the numerical interfaces are stable: resolve entity/fixture, retrieve evidence, run forecast, inspect calibration, compare markets, then explain the result with evidence and missingness.

### Hugging Face dataset candidates — inspected December 17, 2026

These are discovery candidates. None should be loaded into the production database until file integrity, source provenance, point-in-time fields, upstream permissions and entity coverage have been validated.

- **[StatsBomb Open Data Shots](https://huggingface.co/datasets/Ojogor/statsbomb-open-data-shots)** — the dataset card exposes 88,023 shot examples, shot geometry/context fields and StatsBomb xG labels; the viewer shows 70.4k training rows and the declared licence is CC BY-SA 4.0. This is the strongest initial candidate for a controlled xG-method benchmark, but it is a third-party transformation. Reconcile match IDs, shots, labels and split methodology against [StatsBomb's official open-data repository](https://github.com/hudl/open-data) before use. Respect the share-alike licence for redistributed derived datasets.
- **[World Football Database — openly licensed results subset](https://huggingface.co/datasets/mattcrawford/world-football-match-results)** — the card describes 114,654 completed results across 57 competitions, built November 21, 2026, under CC BY 4.0. It deliberately excludes football-data.co.uk and commercial API-Football rows, and documents source provenance per row. This is a promising independent results baseline. The Hugging Face preview currently fails CSV feature extraction, so the raw files, checksums and row counts must be validated before adopting it.
- **[English Football Analytics Open Data / Matchday Nightly](https://huggingface.co/datasets/nightlydata/english-football-analytics-open-data)** — CC BY 4.0, last card update December 15, 2026, covering the Premier League and EFL Championship with 43 tables including ratings, xG, results and the publisher's prediction record. Use as an external comparison and schema reference only after auditing its methodology. It is a recently published self-maintained dataset, not independent ground truth, and its own forecasts must not be treated as evidence of skill without reproducing its backtest.
- **[Global Football Data Lake](https://huggingface.co/datasets/eatpizzanot/soccer-dataset)** — the card advertises 673,966 fixtures and a `known_at` field/QA process, but also states that its xG field is a coarse provider estimate rather than real per-shot xG. It combines API-Football and football-data.co.uk material, so both field provenance and upstream usage rights require review. It must not be used as a shot-level xG training target, and future or unplayed rows must be excluded from any historical backtest.

A useful negative finding: the Hugging Face **Club Football Match Data 2000–2025** page currently reports a dataset-generation cast error because CSV files do not share a consistent schema. Do not treat its attractive headline row count as usable evidence until the raw files are normalized and independently validated.

For predictive validation, prefer the user's own timestamped match/odds snapshots plus independently verified, licensed historical results. External public datasets are for reproducible benchmarking and feature research—not for silently replacing ELASTICO's source-of-truth records.
