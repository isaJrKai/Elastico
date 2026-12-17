import type { PreMatchForecastContext } from '@/lib/forecast-context'

export interface XgPoissonForecast {
  model: 'independent-poisson-xg-v1'
  status: 'candidate-baseline'
  evidenceStatus: 'ready' | 'partial'
  asOf: string
  fixtureId: string
  kickoffAt: string
  inputs: {
    homeXgPerGame: number
    homeXgaPerGame: number
    awayXgPerGame: number
    awayXgaPerGame: number
    homeLambda: number
    awayLambda: number
    method: 'geometric-mean-of-team-xg-and-opponent-xga'
  }
  probabilities: {
    homeWin: number
    draw: number
    awayWin: number
    over2_5: number
    under2_5: number
    bothTeamsToScore: number
  }
  mostLikelyScore: { home: number; away: number; probability: number }
  scoreDistribution: number[][]
  truncation: {
    maxGoalsPerTeam: number
    omittedProbabilityMass: number
    normalized: boolean
  }
  marketComparison: {
    homeDifference: number
    drawDifference: number
    awayDifference: number
  } | null
  limitations: string[]
}

const MAX_GOALS = 30
const MAX_SUPPORTED_LAMBDA = 8

function poissonPmf(lambda: number, maxGoals: number): number[] {
  const values = new Array<number>(maxGoals + 1)
  values[0] = Math.exp(-lambda)

  for (let goals = 1; goals <= maxGoals; goals++) {
    values[goals] = values[goals - 1] * lambda / goals
  }

  return values
}

/**
 * Candidate pre-match baseline using season-level Understat xG and xGA.
 *
 * Lambda is the geometric mean of a team's observed xG per game and the
 * opponent's xGA per game. This is a transparent baseline hypothesis, not
 * a trained or calibrated model and not a claim of positive betting edge.
 */
export function forecastWithIndependentPoissonXg(
  context: PreMatchForecastContext,
): XgPoissonForecast {
  const requiredFeatures = [
    ['home.xgPerGame', context.home.xgPerGame],
    ['home.xgaPerGame', context.home.xgaPerGame],
    ['away.xgPerGame', context.away.xgPerGame],
    ['away.xgaPerGame', context.away.xgaPerGame],
  ] as const

  const unavailableFeatures = requiredFeatures.filter(([, feature]) =>
    feature.value === null
    || !Number.isFinite(feature.value)
    || feature.value < 0
    || !['REAL', 'DERIVED'].includes(feature.truthClass),
  )

  if (unavailableFeatures.length > 0) {
    throw new Error(
      `Required xG/xGA evidence unavailable: ${unavailableFeatures.map(([name]) => name).join(', ')}`,
    )
  }

  const validatedInputs = {
    homeXgPerGame: context.home.xgPerGame.value as number,
    homeXgaPerGame: context.home.xgaPerGame.value as number,
    awayXgPerGame: context.away.xgPerGame.value as number,
    awayXgaPerGame: context.away.xgaPerGame.value as number,
  }

  const homeXg = validatedInputs.homeXgPerGame
  const homeXga = validatedInputs.homeXgaPerGame
  const awayXg = validatedInputs.awayXgPerGame
  const awayXga = validatedInputs.awayXgaPerGame

  const homeLambda = Math.sqrt(homeXg * awayXga)
  const awayLambda = Math.sqrt(awayXg * homeXga)

  if (homeLambda > MAX_SUPPORTED_LAMBDA || awayLambda > MAX_SUPPORTED_LAMBDA) {
    throw new Error('Derived goal intensity exceeds the supported baseline range')
  }

  const homePmf = poissonPmf(homeLambda, MAX_GOALS)
  const awayPmf = poissonPmf(awayLambda, MAX_GOALS)

  const rawMatrix = homePmf.map(homeProbability =>
    awayPmf.map(awayProbability => homeProbability * awayProbability),
  )
  const retainedMass = rawMatrix.reduce(
    (sum, row) => sum + row.reduce((rowSum, probability) => rowSum + probability, 0),
    0,
  )

  if (!Number.isFinite(retainedMass) || retainedMass <= 0) {
    throw new Error('Poisson score distribution could not be normalized')
  }

  const scoreDistribution = rawMatrix.map(row =>
    row.map(probability => probability / retainedMass),
  )

  let homeWin = 0
  let draw = 0
  let awayWin = 0
  let over2_5 = 0
  let bothTeamsToScore = 0
  let mostLikelyScore = { home: 0, away: 0, probability: 0 }

  for (let homeGoals = 0; homeGoals <= MAX_GOALS; homeGoals++) {
    for (let awayGoals = 0; awayGoals <= MAX_GOALS; awayGoals++) {
      const probability = scoreDistribution[homeGoals][awayGoals]

      if (homeGoals > awayGoals) homeWin += probability
      else if (homeGoals === awayGoals) draw += probability
      else awayWin += probability

      if (homeGoals + awayGoals > 2) over2_5 += probability
      if (homeGoals > 0 && awayGoals > 0) bothTeamsToScore += probability

      if (probability > mostLikelyScore.probability) {
        mostLikelyScore = { home: homeGoals, away: awayGoals, probability }
      }
    }
  }

  const marketComparison = context.odds
    ? {
        homeDifference: homeWin - context.odds.marginAdjusted.home,
        drawDifference: draw - context.odds.marginAdjusted.draw,
        awayDifference: awayWin - context.odds.marginAdjusted.away,
      }
    : null

  const omittedProbabilityMass = Math.max(0, Math.min(1, 1 - retainedMass))

  return {
    model: 'independent-poisson-xg-v1',
    status: 'candidate-baseline',
    evidenceStatus: context.status === 'ready' ? 'ready' : 'partial',
    asOf: context.asOf,
    fixtureId: context.match.id,
    kickoffAt: context.match.kickoffAt,
    inputs: {
      ...validatedInputs,
      homeLambda,
      awayLambda,
      method: 'geometric-mean-of-team-xg-and-opponent-xga',
    },
    probabilities: {
      homeWin,
      draw,
      awayWin,
      over2_5,
      under2_5: 1 - over2_5,
      bothTeamsToScore,
    },
    mostLikelyScore,
    scoreDistribution,
    truncation: {
      maxGoalsPerTeam: MAX_GOALS,
      omittedProbabilityMass,
      normalized: true,
    },
    marketComparison,
    limitations: [
      'Independent goal counts; no low-score correlation adjustment.',
      'No explicit home-advantage, lineup, injury, rest, weather or tactical covariates.',
      'Season aggregates do not expose match-level xG sample counts in the current database schema.',
      'Candidate baseline only; not chronologically backtested or empirically calibrated yet.',
      'Market differences are descriptive comparisons, not validated betting edges.',
    ],
  }
}
