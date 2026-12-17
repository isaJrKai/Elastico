import type { BayesianAttackDefenceResult } from '@/lib/bayesian-attack-defence'
import type { PreMatchForecastContext } from '@/lib/forecast-context'

export interface BayesianScoreForecastOptions {
  sampleCount?: number
  seed?: number
}

export interface ProbabilityEstimate {
  probability: number
  monteCarloStandardError: number
}

export interface BayesianScoreForecast {
  model: 'bayesian-posterior-predictive-v1'
  status: 'candidate-baseline'
  fixtureId: string
  asOf: string
  sampleCount: number
  seed: number
  posterior: {
    method: BayesianAttackDefenceResult['method']
    iterations: number
    converged: boolean
    effectiveSampleWeight: number
    homeAttackMean: number
    homeAttackVariance: number
    awayAttackMean: number
    awayAttackVariance: number
    homeDefenceSusceptibilityMean: number
    homeDefenceSusceptibilityVariance: number
    awayDefenceSusceptibilityMean: number
    awayDefenceSusceptibilityVariance: number
    homeAdvantageMean: number
    homeAdvantageVariance: number
  }
  expectedGoals: {
    homeMean: number
    awayMean: number
    homeMean90Interval: [number, number]
    awayMean90Interval: [number, number]
  }
  probabilities: {
    homeWin: ProbabilityEstimate
    draw: ProbabilityEstimate
    awayWin: ProbabilityEstimate
    over2_5: ProbabilityEstimate
    under2_5: ProbabilityEstimate
    bothTeamsToScore: ProbabilityEstimate
  }
  mostLikelyScorelines: Array<{
    home: number
    away: number
    probability: number
  }>
  marketComparison: {
    homeDifference: number
    drawDifference: number
    awayDifference: number
  } | null
  limitations: string[]
}

type Random = () => number

function createSeed(value: string): number {
  let hash = 2166136261
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0 || 0x6d2b79f5
}

function mulberry32(seed: number): Random {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
  }
}

function uniform(random: Random): number {
  return Math.max(Number.MIN_VALUE, random())
}

function standardNormal(random: Random): number {
  const radius = Math.sqrt(-2 * Math.log(uniform(random)))
  return radius * Math.cos(2 * Math.PI * uniform(random))
}

/** Marsaglia–Tsang Gamma(shape, rate) sampler. */
function sampleGamma(shape: number, rate: number, random: Random): number {
  if (!Number.isFinite(shape) || shape <= 0 || !Number.isFinite(rate) || rate <= 0) {
    throw new Error('Gamma posterior shape and rate must be positive and finite')
  }

  if (shape < 1) {
    return sampleGamma(shape + 1, rate, random) * Math.pow(uniform(random), 1 / shape)
  }

  const d = shape - 1 / 3
  const c = 1 / Math.sqrt(9 * d)

  for (let attempt = 0; attempt < 10000; attempt++) {
    const x = standardNormal(random)
    const base = 1 + c * x
    if (base <= 0) continue

    const v = base * base * base
    const u = uniform(random)
    if (u < 1 - 0.0331 * x * x * x * x
      || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
      const sample = d * v / rate
      if (Number.isFinite(sample) && sample > 0) return sample
    }
  }

  throw new Error('Gamma posterior sampler failed to converge')
}

/**
 * Exact Poisson sampling through additivity: large lambda values are split
 * into independent Poisson(lambda / chunks) draws, each using Knuth's method.
 */
function samplePoisson(lambda: number, random: Random): number {
  if (!Number.isFinite(lambda) || lambda < 0 || lambda > 1000) {
    throw new Error('Sampled goal intensity is outside the supported range')
  }
  if (lambda === 0) return 0

  const chunks = Math.max(1, Math.ceil(lambda / 20))
  const chunkLambda = lambda / chunks
  const threshold = Math.exp(-chunkLambda)
  let total = 0

  for (let chunk = 0; chunk < chunks; chunk++) {
    let product = 1
    let count = 0
    do {
      count++
      product *= uniform(random)
    } while (product > threshold)
    total += count - 1
  }
  return total
}

function quantile(values: number[], probability: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const position = (sorted.length - 1) * probability
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]
  const fraction = position - lower
  return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction
}

function probabilityEstimate(count: number, sampleCount: number): ProbabilityEstimate {
  const probability = count / sampleCount
  return {
    probability,
    monteCarloStandardError: Math.sqrt(probability * (1 - probability) / sampleCount),
  }
}

/**
 * Samples posterior latent team strengths and then match outcomes.
 *
 * This is posterior predictive under the supplied mean-field Gamma approximation.
 * It is not an exact MCMC posterior and is not the published 2026 commensurate-prior
 * model. It is an experimental candidate that must be calibrated and backtested.
 */
export function forecastBayesianPosteriorPredictive(
  context: PreMatchForecastContext,
  options: BayesianScoreForecastOptions = {},
): BayesianScoreForecast {
  const posterior = context.bayesianStrength
  if (!posterior || posterior.status !== 'candidate') {
    throw new Error(
      context.bayesianStrengthReason || 'Bayesian attack/defence posterior is unavailable or has insufficient data',
    )
  }

  const sampleCount = options.sampleCount ?? 20_000
  if (!Number.isInteger(sampleCount) || sampleCount < 1_000 || sampleCount > 200_000) {
    throw new Error('sampleCount must be an integer between 1000 and 200000')
  }

  const derivedSeed = options.seed ?? createSeed(
    `${context.match.id}|${context.asOf}|${sampleCount}|${posterior.method}`,
  )
  if (!Number.isInteger(derivedSeed) || derivedSeed < 0 || derivedSeed > 0xffffffff) {
    throw new Error('seed must be an unsigned 32-bit integer')
  }
  const random = mulberry32(derivedSeed)

  const homeLambdaSamples: number[] = []
  const awayLambdaSamples: number[] = []
  const scoreCounts = new Map<string, number>()

  let homeWins = 0
  let draws = 0
  let awayWins = 0
  let over2_5 = 0
  let bothTeamsToScore = 0

  for (let sample = 0; sample < sampleCount; sample++) {
    const homeAttack = sampleGamma(posterior.home.attack.shape, posterior.home.attack.rate, random)
    const awayAttack = sampleGamma(posterior.away.attack.shape, posterior.away.attack.rate, random)
    const homeDefence = sampleGamma(
      posterior.home.defensiveSusceptibility.shape,
      posterior.home.defensiveSusceptibility.rate,
      random,
    )
    const awayDefence = sampleGamma(
      posterior.away.defensiveSusceptibility.shape,
      posterior.away.defensiveSusceptibility.rate,
      random,
    )
    const homeAdvantage = sampleGamma(
      posterior.homeAdvantage.shape,
      posterior.homeAdvantage.rate,
      random,
    )

    const homeLambda = posterior.baseGoalRate * homeAttack * awayDefence * homeAdvantage
    const awayLambda = posterior.baseGoalRate * awayAttack * homeDefence
    const homeGoals = samplePoisson(homeLambda, random)
    const awayGoals = samplePoisson(awayLambda, random)

    homeLambdaSamples.push(homeLambda)
    awayLambdaSamples.push(awayLambda)
    homeGoalsSamples.push(homeGoals)
    awayGoalsSamples.push(awayGoals)

    if (homeGoals > awayGoals) homeWins++
    else if (homeGoals === awayGoals) draws++
    else awayWins++

    if (homeGoals + awayGoals > 2) over2_5++
    if (homeGoals > 0 && awayGoals > 0) bothTeamsToScore++

    const key = `${homeGoals}-${awayGoals}`
    scoreCounts.set(key, (scoreCounts.get(key) ?? 0) + 1)
  }

  const mostLikelyScorelines = [...scoreCounts.entries()]
    .map(([key, count]) => {
      const [home, away] = key.split('-').map(Number)
      return { home, away, probability: count / sampleCount }
    })
    .sort((a, b) => b.probability - a.probability)
    .slice(0, 10)

  const homeWin = probabilityEstimate(homeWins, sampleCount)
  const draw = probabilityEstimate(draws, sampleCount)
  const awayWin = probabilityEstimate(awayWins, sampleCount)
  const over = probabilityEstimate(over2_5, sampleCount)
  const btts = probabilityEstimate(bothTeamsToScore, sampleCount)

  const marketComparison = context.odds
    ? {
        homeDifference: homeWin.probability - context.odds.marginAdjusted.home,
        drawDifference: draw.probability - context.odds.marginAdjusted.draw,
        awayDifference: awayWin.probability - context.odds.marginAdjusted.away,
      }
    : null

  return {
    model: 'bayesian-posterior-predictive-v1',
    status: 'candidate-baseline',
    fixtureId: context.match.id,
    asOf: context.asOf,
    sampleCount,
    seed: derivedSeed,
    posterior: {
      method: posterior.method,
      iterations: posterior.diagnostics.iterations,
      converged: posterior.diagnostics.converged,
      effectiveSampleWeight: posterior.effectiveSampleWeight,
      homeAttackMean: posterior.home.attack.mean,
      homeAttackVariance: posterior.home.attack.variance,
      awayAttackMean: posterior.away.attack.mean,
      awayAttackVariance: posterior.away.attack.variance,
      homeDefenceSusceptibilityMean: posterior.home.defensiveSusceptibility.mean,
      homeDefenceSusceptibilityVariance: posterior.home.defensiveSusceptibility.variance,
      awayDefenceSusceptibilityMean: posterior.away.defensiveSusceptibility.mean,
      awayDefenceSusceptibilityVariance: posterior.away.defensiveSusceptibility.variance,
      homeAdvantageMean: posterior.homeAdvantage.mean,
      homeAdvantageVariance: posterior.homeAdvantage.variance,
    },
    expectedGoals: {
      // Posterior expected goals are the posterior-averaged conditional intensities,
      // not the realized Monte Carlo goal counts (which include match randomness).
      homeMean: homeLambdaSamples.reduce((sum, value) => sum + value, 0) / sampleCount,
      awayMean: awayLambdaSamples.reduce((sum, value) => sum + value, 0) / sampleCount,
      homeMean90Interval: [quantile(homeLambdaSamples, 0.05), quantile(homeLambdaSamples, 0.95)],
      awayMean90Interval: [quantile(awayLambdaSamples, 0.05), quantile(awayLambdaSamples, 0.95)],
    },
    probabilities: {
      homeWin,
      draw,
      awayWin,
      over2_5: over,
      under2_5: probabilityEstimate(sampleCount - over2_5, sampleCount),
      bothTeamsToScore: btts,
    },
    mostLikelyScorelines,
    marketComparison,
    limitations: [
      'Uses a recency-weighted mean-field Gamma-Poisson approximation, not exact MCMC.',
      'Assumes conditional independence of home and away goal counts given sampled latent factors.',
      'No explicit red cards, lineups, injuries, tactical or live event covariates yet.',
      'Monte Carlo standard errors describe simulation noise, not total forecast uncertainty.',
      'Candidate model only; not yet chronologically backtested or empirically calibrated.',
      'Market differences are descriptive, not validated betting edges.',
    ],
  }
}
