import type { HistoricalEloMatch } from '@/lib/rolling-elo'

export interface BayesianForecastTarget {
  fixtureId: string
  competitionCode: string
  forecastedAt: string | Date
  kickoffAt: string | Date
  homeTeamId: string
  awayTeamId: string
}

export interface BayesianAttackDefenceOptions {
  halfLifeDays?: number
  attackPriorShape?: number
  attackPriorMean?: number
  defencePriorShape?: number
  defencePriorMean?: number
  homeAdvantagePriorShape?: number
  homeAdvantagePriorMean?: number
  minimumMatches?: number
  minimumTeamMatches?: number
  maxIterations?: number
  tolerance?: number
}

export interface GammaPosterior {
  shape: number
  rate: number
  mean: number
  variance: number
  meanLog: number
}

export interface BayesianTeamStrength {
  teamId: string
  attack: GammaPosterior
  defensiveSusceptibility: GammaPosterior
  matchesUsed: number
  effectiveMatches: number
}

export interface BayesianAttackDefenceResult {
  method: 'recency-weighted-gamma-poisson-mean-field-v1'
  status: 'candidate' | 'insufficient-data'
  forecastedAt: string
  trainingMatchCount: number
  effectiveSampleWeight: number
  baseGoalRate: number
  homeAdvantage: GammaPosterior
  home: BayesianTeamStrength
  away: BayesianTeamStrength
  expectedGoals: {
    home: number | null
    away: number | null
    homeParameterVariance: number | null
    awayParameterVariance: number | null
  }
  diagnostics: {
    iterations: number
    converged: boolean
    halfLifeDays: number
    minimumMatches: number
    minimumTeamMatches: number
    excludedAfterForecastCount: number
    excludedUnavailableAtForecastCount: number
  }
}

interface WeightedMatch {
  match: HistoricalEloMatch
  weight: number
}

interface FactorState {
  shape: number
  rate: number
}

function timestamp(value: string | Date, field: string): number {
  const parsed = value instanceof Date ? value.getTime() : Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error(`${field} must be a valid timestamp`)
  return parsed
}

/** Digamma approximation with recurrence to the stable asymptotic region. */
function digamma(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error('Digamma input must be a positive finite number')
  }

  let x = value
  let result = 0
  while (x < 8) {
    result -= 1 / x
    x += 1
  }

  const inverse = 1 / x
  const inverse2 = inverse * inverse
  return result
    + Math.log(x)
    - 0.5 * inverse
    - inverse2 * (
      1 / 12
      - inverse2 * (
        1 / 120
        - inverse2 * (
          1 / 252
          - inverse2 * (1 / 240)
        )
      )
    )
}

function gammaPosterior(state: FactorState): GammaPosterior {
  const mean = state.shape / state.rate
  return {
    shape: state.shape,
    rate: state.rate,
    mean,
    variance: state.shape / (state.rate * state.rate),
    meanLog: digamma(state.shape) - Math.log(state.rate),
  }
}

function expFinite(value: number): number {
  const result = Math.exp(value)
  if (!Number.isFinite(result) || result <= 0) {
    throw new Error('Bayesian model numerical overflow; inspect the historical data and priors')
  }
  return result
}

function factorSecondMoment(state: FactorState): number {
  return state.shape * (state.shape + 1) / (state.rate * state.rate)
}

/**
 * Fits a recency-weighted Gamma-Poisson attack/defence model using a
 * mean-field variational approximation.
 *
 * Observation model:
 *   HomeGoals ~ Poisson(mu * attack_home * defence_susceptibility_away * homeAdv)
 *   AwayGoals ~ Poisson(mu * attack_away * defence_susceptibility_home)
 *
 * Every latent factor has a Gamma prior. The likelihood is weighted by an
 * exponential half-life so older matches contribute less. Coordinate updates
 * use E[log(factor)] from each Gamma variational factor.
 *
 * This is a candidate approximation, not the 2026 JRSS model and not an MCMC
 * posterior. Priors, half-life and model choice still require walk-forward
 * validation on ELASTICO's own historical data.
 */
export function fitBayesianAttackDefence(
  history: HistoricalEloMatch[],
  target: BayesianForecastTarget,
  options: BayesianAttackDefenceOptions = {},
): BayesianAttackDefenceResult {
  const forecastTime = timestamp(target.forecastedAt, 'forecastedAt')
  const kickoffTime = timestamp(target.kickoffAt, 'kickoffAt')

  if (!target.fixtureId.trim() || !target.competitionCode.trim()) {
    throw new Error('Target fixtureId and competitionCode are required')
  }
  if (!target.homeTeamId.trim() || !target.awayTeamId.trim()
    || target.homeTeamId === target.awayTeamId) {
    throw new Error('Target must contain two different team IDs')
  }
  if (forecastTime >= kickoffTime) {
    throw new Error('Bayesian pre-match forecast time must be strictly before kickoff')
  }

  const halfLifeDays = options.halfLifeDays ?? 365
  const attackPriorShape = options.attackPriorShape ?? 4
  const attackPriorMean = options.attackPriorMean ?? 1
  const defencePriorShape = options.defencePriorShape ?? 4
  const defencePriorMean = options.defencePriorMean ?? 1
  const homeAdvantagePriorShape = options.homeAdvantagePriorShape ?? 8
  const homeAdvantagePriorMean = options.homeAdvantagePriorMean ?? 1.05
  const minimumMatches = options.minimumMatches ?? 30
  const minimumTeamMatches = options.minimumTeamMatches ?? 3
  const maxIterations = options.maxIterations ?? 100
  const tolerance = options.tolerance ?? 1e-7

  const positiveOptions = [
    ['halfLifeDays', halfLifeDays],
    ['attackPriorShape', attackPriorShape],
    ['attackPriorMean', attackPriorMean],
    ['defencePriorShape', defencePriorShape],
    ['defencePriorMean', defencePriorMean],
    ['homeAdvantagePriorShape', homeAdvantagePriorShape],
    ['homeAdvantagePriorMean', homeAdvantagePriorMean],
    ['tolerance', tolerance],
  ] as const

  for (const [name, value] of positiveOptions) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${name} must be a positive finite number`)
    }
  }
  if (!Number.isInteger(minimumMatches) || minimumMatches < 1) {
    throw new Error('minimumMatches must be a positive integer')
  }
  if (!Number.isInteger(minimumTeamMatches) || minimumTeamMatches < 1) {
    throw new Error('minimumTeamMatches must be a positive integer')
  }
  if (!Number.isInteger(maxIterations) || maxIterations < 1 || maxIterations > 1000) {
    throw new Error('maxIterations must be an integer between 1 and 1000')
  }

  const seenFixtureIds = new Set<string>()
  for (const match of history) {
    if (!match.fixtureId.trim()) throw new Error('Historical fixtureId is required')
    if (seenFixtureIds.has(match.fixtureId)) {
      throw new Error(`Duplicate historical fixtureId: ${match.fixtureId}`)
    }
    seenFixtureIds.add(match.fixtureId)
    if (!match.competitionCode.trim()) throw new Error('Historical competitionCode is required')
    if (!match.homeTeamId.trim() || !match.awayTeamId.trim()
      || match.homeTeamId === match.awayTeamId) {
      throw new Error('Historical matches must have two different team IDs')
    }
    if (!Number.isInteger(match.homeGoals) || match.homeGoals < 0
      || !Number.isInteger(match.awayGoals) || match.awayGoals < 0) {
      throw new Error('Historical goals must be non-negative integers')
    }
    timestamp(match.kickoffAt, 'Historical kickoffAt')
    timestamp(match.availableAt, 'Historical availableAt')
  }

  let excludedAfterForecastCount = 0
  let excludedUnavailableAtForecastCount = 0
  const weightedMatches: WeightedMatch[] = []

  for (const match of history) {
    if (match.fixtureId === target.fixtureId || match.competitionCode !== target.competitionCode) {
      continue
    }

    const matchKickoff = timestamp(match.kickoffAt, 'Historical kickoffAt')
    const availableAt = timestamp(match.availableAt, 'Historical availableAt')

    if (matchKickoff >= forecastTime) {
      excludedAfterForecastCount++
      continue
    }
    if (availableAt > forecastTime) {
      excludedUnavailableAtForecastCount++
      continue
    }

    const ageDays = (forecastTime - matchKickoff) / 86_400_000
    const weight = Math.pow(2, -ageDays / halfLifeDays)
    weightedMatches.push({ match, weight })
  }

  weightedMatches.sort((a, b) => {
    const timeDelta = timestamp(a.match.kickoffAt, 'Historical kickoffAt')
      - timestamp(b.match.kickoffAt, 'Historical kickoffAt')
    return timeDelta || a.match.fixtureId.localeCompare(b.match.fixtureId)
  })

  const effectiveSampleWeight = weightedMatches.reduce((sum, row) => sum + row.weight, 0)
  const totalWeightedGoals = weightedMatches.reduce(
    (sum, row) => sum + row.weight * (row.match.homeGoals + row.match.awayGoals),
    0,
  )
  const baseGoalRate = effectiveSampleWeight > 0
    ? totalWeightedGoals / (2 * effectiveSampleWeight)
    : 0

  if (weightedMatches.length === 0 || baseGoalRate <= 0 || !Number.isFinite(baseGoalRate)) {
    throw new Error('Insufficient historical goals to estimate a league baseline')
  }

  const attackGoals = new Map<string, number>()
  const defenceGoalsConceded = new Map<string, number>()
  const attackExposure = new Map<string, number>()
  const defenceExposure = new Map<string, number>()
  const teamMatches = new Map<string, number>()
  const teamEffectiveMatches = new Map<string, number>()
  let weightedHomeGoals = 0

  const add = (map: Map<string, number>, teamId: string, value: number) => {
    map.set(teamId, (map.get(teamId) ?? 0) + value)
  }

  const teamIds = new Set<string>()
  for (const { match, weight } of weightedMatches) {
    teamIds.add(match.homeTeamId)
    teamIds.add(match.awayTeamId)
    add(attackGoals, match.homeTeamId, weight * match.homeGoals)
    add(attackGoals, match.awayTeamId, weight * match.awayGoals)
    add(defenceGoalsConceded, match.homeTeamId, weight * match.awayGoals)
    add(defenceGoalsConceded, match.awayTeamId, weight * match.homeGoals)
    add(teamMatches, match.homeTeamId, 1)
    add(teamMatches, match.awayTeamId, 1)
    add(teamEffectiveMatches, match.homeTeamId, weight)
    add(teamEffectiveMatches, match.awayTeamId, weight)
    weightedHomeGoals += weight * match.homeGoals
  }

  const attackPriorRate = attackPriorShape / attackPriorMean
  const defencePriorRate = defencePriorShape / defencePriorMean
  const homeAdvantagePriorRate = homeAdvantagePriorShape / homeAdvantagePriorMean

  let attack = new Map<string, FactorState>()
  let defence = new Map<string, FactorState>()
  for (const teamId of teamIds) {
    attack.set(teamId, { shape: attackPriorShape, rate: attackPriorRate })
    defence.set(teamId, { shape: defencePriorShape, rate: defencePriorRate })
  }
  let homeAdvantage: FactorState = {
    shape: homeAdvantagePriorShape,
    rate: homeAdvantagePriorRate,
  }

  let iterations = 0
  let converged = false

  for (let iteration = 1; iteration <= maxIterations; iteration++) {
    iterations = iteration

    // Accumulate all team exposure terms in one pass over matches. This keeps
    // each variational iteration O(number of matches), not O(teams × matches).
    const nextAttackRates = new Map<string, number>()
    const nextDefenceRates = new Map<string, number>()
    for (const teamId of teamIds) {
      nextAttackRates.set(teamId, attackPriorRate)
      nextDefenceRates.set(teamId, defencePriorRate)
    }

    const homeAdvantageLog = gammaPosterior(homeAdvantage).meanLog
    let homeAdvantageExposure = 0

    for (const { match, weight } of weightedMatches) {
      const homeAttackLog = gammaPosterior(attack.get(match.homeTeamId)!).meanLog
      const awayAttackLog = gammaPosterior(attack.get(match.awayTeamId)!).meanLog
      const homeDefenceLog = gammaPosterior(defence.get(match.homeTeamId)!).meanLog
      const awayDefenceLog = gammaPosterior(defence.get(match.awayTeamId)!).meanLog

      add(
        nextAttackRates,
        match.homeTeamId,
        baseGoalRate * weight * expFinite(awayDefenceLog + homeAdvantageLog),
      )
      add(
        nextAttackRates,
        match.awayTeamId,
        baseGoalRate * weight * expFinite(homeDefenceLog),
      )
      add(
        nextDefenceRates,
        match.homeTeamId,
        baseGoalRate * weight * expFinite(awayAttackLog),
      )
      add(
        nextDefenceRates,
        match.awayTeamId,
        baseGoalRate * weight * expFinite(homeAttackLog + homeAdvantageLog),
      )
      homeAdvantageExposure += weight * expFinite(homeAttackLog + awayDefenceLog)
    }

    const nextAttack = new Map<string, FactorState>()
    const nextDefence = new Map<string, FactorState>()
    for (const teamId of teamIds) {
      nextAttack.set(teamId, {
        shape: attackPriorShape + (attackGoals.get(teamId) ?? 0),
        rate: nextAttackRates.get(teamId)!,
      })
      nextDefence.set(teamId, {
        shape: defencePriorShape + (defenceGoalsConceded.get(teamId) ?? 0),
        rate: nextDefenceRates.get(teamId)!,
      })
    }

    const nextHomeAdvantage: FactorState = {
      shape: homeAdvantagePriorShape + weightedHomeGoals,
      rate: homeAdvantagePriorRate + baseGoalRate * homeAdvantageExposure,
    }

    let maxChange = Math.abs(
      gammaPosterior(nextHomeAdvantage).mean - gammaPosterior(homeAdvantage).mean,
    )
    for (const teamId of teamIds) {
      maxChange = Math.max(
        maxChange,
        Math.abs(gammaPosterior(nextAttack.get(teamId)!).mean - gammaPosterior(attack.get(teamId)!).mean),
        Math.abs(gammaPosterior(nextDefence.get(teamId)!).mean - gammaPosterior(defence.get(teamId)!).mean),
      )
    }

    attack = nextAttack
    defence = nextDefence
    homeAdvantage = nextHomeAdvantage

    if (maxChange < tolerance) {
      converged = true
      break
    }
  }

  const posteriorForTeam = (teamId: string): BayesianTeamStrength => ({
    teamId,
    attack: gammaPosterior(attack.get(teamId) ?? { shape: attackPriorShape, rate: attackPriorRate }),
    defensiveSusceptibility: gammaPosterior(
      defence.get(teamId) ?? { shape: defencePriorShape, rate: defencePriorRate },
    ),
    matchesUsed: teamMatches.get(teamId) ?? 0,
    effectiveMatches: teamEffectiveMatches.get(teamId) ?? 0,
  })

  const home = posteriorForTeam(target.homeTeamId)
  const away = posteriorForTeam(target.awayTeamId)
  const homeAdvantagePosterior = gammaPosterior(homeAdvantage)

  const enoughData = weightedMatches.length >= minimumMatches
    && home.matchesUsed >= minimumTeamMatches
    && away.matchesUsed >= minimumTeamMatches

  const homeExpectedGoals = enoughData
    ? baseGoalRate * home.attack.mean * away.defensiveSusceptibility.mean * homeAdvantagePosterior.mean
    : null
  const awayExpectedGoals = enoughData
    ? baseGoalRate * away.attack.mean * home.defensiveSusceptibility.mean
    : null

  const homeLambdaVariance = enoughData
    ? baseGoalRate * baseGoalRate * (
        factorSecondMoment(attack.get(target.homeTeamId)!)
        * factorSecondMoment(defence.get(target.awayTeamId)!)
        * factorSecondMoment(homeAdvantage)
        - Math.pow(
          home.attack.mean * away.defensiveSusceptibility.mean * homeAdvantagePosterior.mean,
          2,
        )
      )
    : null
  const awayLambdaVariance = enoughData
    ? baseGoalRate * baseGoalRate * (
        factorSecondMoment(attack.get(target.awayTeamId)!)
        * factorSecondMoment(defence.get(target.homeTeamId)!)
        - Math.pow(away.attack.mean * home.defensiveSusceptibility.mean, 2)
      )
    : null

  return {
    method: 'recency-weighted-gamma-poisson-mean-field-v1',
    status: enoughData ? 'candidate' : 'insufficient-data',
    forecastedAt: new Date(forecastTime).toISOString(),
    trainingMatchCount: weightedMatches.length,
    effectiveSampleWeight,
    baseGoalRate,
    homeAdvantage: homeAdvantagePosterior,
    home,
    away,
    expectedGoals: {
      home: homeExpectedGoals,
      away: awayExpectedGoals,
      homeParameterVariance: homeLambdaVariance,
      awayParameterVariance: awayLambdaVariance,
    },
    diagnostics: {
      iterations,
      converged,
      halfLifeDays,
      minimumMatches,
      minimumTeamMatches,
      excludedAfterForecastCount,
      excludedUnavailableAtForecastCount,
    },
  }
}
