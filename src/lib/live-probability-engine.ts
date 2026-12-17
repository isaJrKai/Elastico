/**
 * ELASTICO — real-time, score-conditioned probabilistic baseline.
 *
 * This is an in-play inference layer, not a claim of a validated live model.
 * It updates pre-match Gamma priors for each side's 90-minute goal intensity
 * with the goals observed so far, then integrates the posterior predictive
 * distribution over goals remaining in regulation time.
 *
 * Observation model:
 *   G_t | lambda ~ Poisson(lambda * t / 90)
 *   lambda ~ Gamma(shape, rate)
 *
 * Posterior after observing g goals by minute t:
 *   lambda | G_t=g ~ Gamma(shape + g, rate + t / 90)
 *
 * Future goals over exposure r=(90-t)/90 follow the exact
 * Gamma-Poisson / negative-binomial posterior predictive distribution.
 *
 * Assumptions and limitations are returned with every forecast. In particular,
 * the baseline assumes a constant latent scoring intensity during regulation,
 * conditionally independent home/away goal processes, and no explicit tactical,
 * lineup, red-card, xG-pressure, or score-state adaptation effects.
 */

export type LiveMatchPeriod = 'first-half' | 'half-time' | 'second-half'

export interface GammaGoalRatePrior {
  fixtureId: string
  teamId: string
  shape: number
  rate: number
  asOf: string
  sourceModel: string
  calibrationStatus: 'candidate' | 'validated'
}

export interface LiveMatchObservation {
  fixtureId: string
  provider: string
  providerFixtureId: string
  capturedAt: string
  period: LiveMatchPeriod
  minute: number
  homeGoals: number
  awayGoals: number
}

export interface LiveProbabilityInput {
  fixtureId: string
  kickoffAt: string
  asOf: string
  homeTeamId: string
  awayTeamId: string
  homePrior: GammaGoalRatePrior
  awayPrior: GammaGoalRatePrior
  observation: LiveMatchObservation
  maxFutureGoals?: number
  maxObservationAgeMs?: number
}

export interface OutcomeProbabilities {
  home: number
  draw: number
  away: number
}

export interface GammaRateSummary {
  shape: number
  rate: number
  meanGoalsPer90: number
  varianceGoalsPer90: number
}

export interface PredictiveGoalSummary {
  mean: number
  variance: number
  lower90: number
  upper90: number
}

export interface LiveProbabilityForecast {
  model: 'gamma-poisson-inplay-score-only-v1'
  status: 'candidate'
  promotionEligible: false
  fixtureId: string
  asOf: string
  kickoffAt: string
  observation: {
    provider: string
    providerFixtureId: string
    capturedAt: string
    period: LiveMatchPeriod
    minute: number
    score: { home: number; away: number }
    ageMs: number
  }
  posterior: {
    home: GammaRateSummary
    away: GammaRateSummary
  }
  regulationGoalsRemaining: {
    home: PredictiveGoalSummary
    away: PredictiveGoalSummary
  }
  probabilities: {
    atKickoff: OutcomeProbabilities
    live: OutcomeProbabilities
    changeSinceKickoff: OutcomeProbabilities
    over2_5: number
    under2_5: number
    bothTeamsToScore: number
  }
  mostLikelyFinalScores: Array<{
    home: number
    away: number
    probability: number
  }>
  numericalDiagnostics: {
    maxFutureGoalsPerSide: number
    omittedTailMassUpperBound: number
    posteriorPredictiveMethod: 'exact-negative-binomial'
  }
  assumptions: string[]
  notYetModeled: string[]
  warnings: string[]
}

export interface GammaPriorMoments {
  mean: number
  variance: number
}

/**
 * Moment-matches a Gamma distribution to a positive mean/variance pair.
 * This is useful when the upstream model exposes posterior moments rather
 * than a direct Gamma distribution. It is an approximation to that upstream
 * distribution and must be labelled as such.
 */
export function gammaRatePriorFromMoments(
  moments: GammaPriorMoments,
): { shape: number; rate: number } {
  if (!Number.isFinite(moments.mean) || moments.mean <= 0) {
    throw new Error('Goal-rate prior mean must be positive and finite')
  }
  if (!Number.isFinite(moments.variance) || moments.variance <= 0) {
    throw new Error('Goal-rate prior variance must be positive and finite')
  }

  return {
    shape: (moments.mean * moments.mean) / moments.variance,
    rate: moments.mean / moments.variance,
  }
}

function timestamp(value: string, field: string): number {
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error(field + ' must be a valid ISO timestamp')
  return parsed
}

function validatePrior(
  prior: GammaGoalRatePrior,
  fixtureId: string,
  teamId: string,
  kickoffMs: number,
  label: string,
): void {
  if (prior.fixtureId !== fixtureId) throw new Error(label + ' prior belongs to a different fixture')
  if (prior.teamId !== teamId) throw new Error(label + ' prior belongs to a different team')
  if (!prior.sourceModel.trim()) throw new Error(label + ' prior must identify its source model')
  if (!Number.isFinite(prior.shape) || prior.shape <= 0
    || !Number.isFinite(prior.rate) || prior.rate <= 0) {
    throw new Error(label + ' Gamma prior parameters must be positive and finite')
  }
  if (prior.calibrationStatus !== 'candidate' && prior.calibrationStatus !== 'validated') {
    throw new Error(label + ' prior calibration status is invalid')
  }
  if (timestamp(prior.asOf, label + ' prior asOf') > kickoffMs) {
    throw new Error(label + ' prior must have been available no later than kickoff')
  }
}

function validateInput(input: LiveProbabilityInput): {
  kickoffMs: number
  asOfMs: number
  capturedAtMs: number
  elapsedExposure: number
  remainingExposure: number
  observationAgeMs: number
  maxFutureGoals: number
} {
  if (!input.fixtureId.trim()) throw new Error('fixtureId is required')
  if (!input.homeTeamId.trim() || !input.awayTeamId.trim()
    || input.homeTeamId === input.awayTeamId) {
    throw new Error('Two different team IDs are required')
  }

  const kickoffMs = timestamp(input.kickoffAt, 'kickoffAt')
  const asOfMs = timestamp(input.asOf, 'asOf')
  const capturedAtMs = timestamp(input.observation.capturedAt, 'observation capturedAt')

  if (kickoffMs > asOfMs) throw new Error('Live forecast cannot precede kickoff')
  if (capturedAtMs > asOfMs) throw new Error('Observation cannot be captured after the forecast asOf time')
  if (input.observation.fixtureId !== input.fixtureId) {
    throw new Error('Live observation belongs to a different fixture')
  }
  if (!input.observation.provider.trim() || !input.observation.providerFixtureId.trim()) {
    throw new Error('Live observation must identify its provider and provider fixture ID')
  }

  const maxObservationAgeMs = input.maxObservationAgeMs ?? 120_000
  if (!Number.isFinite(maxObservationAgeMs) || maxObservationAgeMs < 0) {
    throw new Error('maxObservationAgeMs must be a non-negative finite number')
  }
  const observationAgeMs = asOfMs - capturedAtMs
  if (observationAgeMs > maxObservationAgeMs) {
    throw new Error('Live observation is stale for the configured freshness window')
  }

  const minute = input.observation.minute
  if (!Number.isInteger(minute) || minute < 0 || minute > 90) {
    throw new Error('This baseline supports regulation-time minutes from 0 through 90 only')
  }
  if (input.observation.period === 'first-half' && minute > 60) {
    throw new Error('First-half stoppage-time observation exceeds the supported minute range')
  }
  if (input.observation.period === 'half-time' && minute !== 45) {
    throw new Error('Half-time observation must be captured at minute 45')
  }
  if (input.observation.period === 'second-half' && minute < 45) {
    throw new Error('Second-half observation minute cannot precede minute 45')
  }

  for (const [label, goals] of [
    ['homeGoals', input.observation.homeGoals],
    ['awayGoals', input.observation.awayGoals],
  ] as const) {
    if (!Number.isInteger(goals) || goals < 0 || goals > 30) {
      throw new Error(label + ' must be an integer between 0 and 30')
    }
  }

  validatePrior(input.homePrior, input.fixtureId, input.homeTeamId, kickoffMs, 'Home')
  validatePrior(input.awayPrior, input.fixtureId, input.awayTeamId, kickoffMs, 'Away')

  const maxFutureGoals = input.maxFutureGoals ?? 40
  if (!Number.isInteger(maxFutureGoals) || maxFutureGoals < 10 || maxFutureGoals > 100) {
    throw new Error('maxFutureGoals must be an integer between 10 and 100')
  }

  const elapsedExposure = minute / 90
  return {
    kickoffMs,
    asOfMs,
    capturedAtMs,
    elapsedExposure,
    remainingExposure: Math.max(0, 1 - elapsedExposure),
    observationAgeMs,
    maxFutureGoals,
  }
}

/**
 * Exact Gamma-Poisson posterior predictive PMF.
 *
 * If lambda ~ Gamma(shape, rate) and Y | lambda ~ Poisson(lambda * exposure),
 * then Y is negative-binomial with:
 *   P(Y=0) = (rate / (rate + exposure))^shape
 *   P(Y=k+1) = P(Y=k) * (shape+k)/(k+1) * exposure/(rate+exposure)
 */
function negativeBinomialPmf(
  shape: number,
  rate: number,
  exposure: number,
  maxGoals: number,
): { probabilities: number[]; tailMass: number } {
  if (exposure === 0) {
    return {
      probabilities: [1, ...new Array(maxGoals).fill(0)],
      tailMass: 0,
    }
  }

  const denominator = rate + exposure
  const zeroProbability = Math.pow(rate / denominator, shape)
  const continuation = exposure / denominator
  const probabilities = new Array<number>(maxGoals + 1)
  probabilities[0] = zeroProbability

  for (let goals = 0; goals < maxGoals; goals++) {
    probabilities[goals + 1] = probabilities[goals]
      * ((shape + goals) / (goals + 1))
      * continuation
  }

  const capturedMass = probabilities.reduce((sum, value) => sum + value, 0)
  return {
    probabilities,
    tailMass: Math.max(0, 1 - capturedMass),
  }
}

function rateSummary(shape: number, rate: number): GammaRateSummary {
  return {
    shape,
    rate,
    meanGoalsPer90: shape / rate,
    varianceGoalsPer90: shape / (rate * rate),
  }
}

function quantileFromPmf(probabilities: number[], quantile: number): number {
  let cumulative = 0
  for (let index = 0; index < probabilities.length; index++) {
    cumulative += probabilities[index]
    if (cumulative >= quantile) return index
  }
  return probabilities.length - 1
}

function predictiveGoalSummary(
  shape: number,
  rate: number,
  exposure: number,
  maxGoals: number,
): PredictiveGoalSummary {
  const pmf = negativeBinomialPmf(shape, rate, exposure, maxGoals)
  return {
    mean: exposure * shape / rate,
    variance: (exposure * shape / rate)
      + (exposure * exposure * shape / (rate * rate)),
    lower90: quantileFromPmf(pmf.probabilities, 0.05),
    upper90: quantileFromPmf(pmf.probabilities, 0.95),
  }
}

function scoreProbabilities(
  homePmf: number[],
  awayPmf: number[],
  currentHomeGoals: number,
  currentAwayGoals: number,
  maxTailMass: number,
): {
  outcomes: OutcomeProbabilities
  over2_5: number
  bothTeamsToScore: number
  scorelines: Array<{ home: number; away: number; probability: number }>
  omittedTailMassUpperBound: number
} {
  const homeMass = homePmf.reduce((sum, value) => sum + value, 0)
  const awayMass = awayPmf.reduce((sum, value) => sum + value, 0)
  const omittedTailMassUpperBound = Math.min(1, maxTailMass)
  if (omittedTailMassUpperBound > 1e-8) {
    throw new Error('Predictive distribution tail exceeds the supported numerical tolerance')
  }

  const representedMass = homeMass * awayMass
  if (!Number.isFinite(representedMass) || representedMass <= 0) {
    throw new Error('Predictive score distribution has no representable probability mass')
  }

  let home = 0
  let draw = 0
  let away = 0
  let over2_5 = 0
  let bothTeamsToScore = 0
  const scorelines: Array<{ home: number; away: number; probability: number }> = []

  for (let futureHome = 0; futureHome < homePmf.length; futureHome++) {
    for (let futureAway = 0; futureAway < awayPmf.length; futureAway++) {
      const rawProbability = homePmf[futureHome] * awayPmf[futureAway]
      if (rawProbability === 0) continue
      const probability = rawProbability / representedMass
      const finalHome = currentHomeGoals + futureHome
      const finalAway = currentAwayGoals + futureAway

      if (finalHome > finalAway) home += probability
      else if (finalHome === finalAway) draw += probability
      else away += probability

      if (finalHome + finalAway > 2) over2_5 += probability
      if (finalHome > 0 && finalAway > 0) bothTeamsToScore += probability
      scorelines.push({ home: finalHome, away: finalAway, probability })
    }
  }

  scorelines.sort((a, b) => b.probability - a.probability)

  return {
    outcomes: { home, draw, away },
    over2_5,
    bothTeamsToScore,
    scorelines: scorelines.slice(0, 10),
    omittedTailMassUpperBound,
  }
}

/**
 * Computes the current regulation-time outcome distribution from a live score.
 * The returned probabilities are research candidates, not validated betting
 * advice. Historical backtesting and calibration of this live update rule are
 * required before customer-facing promotion.
 */
export function forecastLiveMatch(
  input: LiveProbabilityInput,
): LiveProbabilityForecast {
  const validated = validateInput(input)
  const minute = input.observation.minute
  const currentHomeGoals = input.observation.homeGoals
  const currentAwayGoals = input.observation.awayGoals

  // Conjugate update with the observed score as a count-process observation.
  const homePosteriorShape = input.homePrior.shape + currentHomeGoals
  const awayPosteriorShape = input.awayPrior.shape + currentAwayGoals
  const posteriorRate = input.homePrior.rate + validated.elapsedExposure
  const awayPosteriorRate = input.awayPrior.rate + validated.elapsedExposure

  // Kickoff distribution: pre-match priors, full 90-minute exposure, 0-0 score.
  const kickoffHome = negativeBinomialPmf(
    input.homePrior.shape,
    input.homePrior.rate,
    1,
    validated.maxFutureGoals,
  )
  const kickoffAway = negativeBinomialPmf(
    input.awayPrior.shape,
    input.awayPrior.rate,
    1,
    validated.maxFutureGoals,
  )
  const kickoffDistribution = scoreProbabilities(
    kickoffHome.probabilities,
    kickoffAway.probabilities,
    0,
    0,
    kickoffHome.tailMass + kickoffAway.tailMass,
  )

  // Live distribution: posterior intensity after observed goals, for remaining time.
  const remainingHome = negativeBinomialPmf(
    homePosteriorShape,
    posteriorRate,
    validated.remainingExposure,
    validated.maxFutureGoals,
  )
  const remainingAway = negativeBinomialPmf(
    awayPosteriorShape,
    awayPosteriorRate,
    validated.remainingExposure,
    validated.maxFutureGoals,
  )
  const liveDistribution = scoreProbabilities(
    remainingHome.probabilities,
    remainingAway.probabilities,
    currentHomeGoals,
    currentAwayGoals,
    remainingHome.tailMass + remainingAway.tailMass,
  )

  const live = liveDistribution.outcomes
  const atKickoff = kickoffDistribution.outcomes
  const changeSinceKickoff = {
    home: live.home - atKickoff.home,
    draw: live.draw - atKickoff.draw,
    away: live.away - atKickoff.away,
  }

  return {
    model: 'gamma-poisson-inplay-score-only-v1',
    status: 'candidate',
    promotionEligible: false,
    fixtureId: input.fixtureId,
    asOf: new Date(validated.asOfMs).toISOString(),
    kickoffAt: new Date(validated.kickoffMs).toISOString(),
    observation: {
      provider: input.observation.provider,
      providerFixtureId: input.observation.providerFixtureId,
      capturedAt: new Date(validated.capturedAtMs).toISOString(),
      period: input.observation.period,
      minute,
      score: { home: currentHomeGoals, away: currentAwayGoals },
      ageMs: validated.observationAgeMs,
    },
    posterior: {
      home: rateSummary(homePosteriorShape, posteriorRate),
      away: rateSummary(awayPosteriorShape, awayPosteriorRate),
    },
    regulationGoalsRemaining: {
      home: predictiveGoalSummary(
        homePosteriorShape,
        posteriorRate,
        validated.remainingExposure,
        validated.maxFutureGoals,
      ),
      away: predictiveGoalSummary(
        awayPosteriorShape,
        awayPosteriorRate,
        validated.remainingExposure,
        validated.maxFutureGoals,
      ),
    },
    probabilities: {
      atKickoff: atKickoff,
      live,
      changeSinceKickoff,
      over2_5: liveDistribution.over2_5,
      under2_5: 1 - liveDistribution.over2_5,
      bothTeamsToScore: liveDistribution.bothTeamsToScore,
    },
    mostLikelyFinalScores: liveDistribution.scorelines,
    numericalDiagnostics: {
      maxFutureGoalsPerSide: validated.maxFutureGoals,
      omittedTailMassUpperBound: liveDistribution.omittedTailMassUpperBound,
      posteriorPredictiveMethod: 'exact-negative-binomial',
    },
    assumptions: [
      'The pre-match Gamma priors represent each side goal intensity over 90 regulation minutes.',
      'Observed goals update the prior through a Poisson count-process likelihood.',
      'Conditional home and away goal processes are independent.',
      'The latent scoring intensities remain constant during the remaining regulation time.',
      'The forecast covers regulation time only and does not include extra time or penalties.',
    ],
    notYetModeled: [
      'Red-card and player-availability effects.',
      'Lineup and substitution effects.',
      'Rolling shot quality, xG, xGOT and chance-generation intensity.',
      'Pressing, territory, possession transitions and tactical adaptation.',
      'Score-state-dependent attacking and defensive behaviour.',
      'Referee, weather, fatigue and stoppage-time effects.',
      'In-play bookmaker prices and executable market liquidity.',
    ],
    warnings: [
      'Research candidate only: this live update rule has not yet passed a chronological in-play backtest.',
      'The current historical Match schema does not guarantee complete score provenance; null provider scores have previously been mapped to zero.',
      'A fresh provider capture timestamp is not the same as the provider event timestamp; upstream feed latency is not measured here.',
      'Monte Carlo is not used: probabilities are derived from the exact truncated posterior predictive distribution.',
    ],
  }
}
