import {
  RELEASE_MIN_PHOTOS,
  RELEASE_MIN_WALKS,
  RELEASE_PHOTOS_PER_RUN,
  RELEASE_WALKS_PER_RUN,
} from '../contracts'
import type { BuildProfile, Round } from '../contracts'

const MAX_FIXTURE_ROUNDS = RELEASE_PHOTOS_PER_RUN + RELEASE_WALKS_PER_RUN

function nextRandomIndex(maxExclusive: number, rng: () => number): number {
  const value = rng()
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new RangeError(
      `RNG must return a finite number in [0, 1), received ${String(value)}`,
    )
  }
  return Math.floor(value * maxExclusive)
}

function fisherYatesShuffle<T>(items: T[], rng: () => number): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = nextRandomIndex(i + 1, rng)
    const temp = items[i]!
    items[i] = items[j]!
    items[j] = temp
  }
  return items
}

function sampleWithoutReplacement<T>(
  items: readonly T[],
  count: number,
  rng: () => number,
): T[] {
  const pool = [...items]
  for (let i = 0; i < count; i += 1) {
    const j = i + nextRandomIndex(pool.length - i, rng)
    const temp = pool[i]!
    pool[i] = pool[j]!
    pool[j] = temp
  }
  return pool.slice(0, count)
}

/**
 * Selects the ordered round IDs for a run.
 * - Release profile requires at least 8 photo rounds and 2 walk rounds,
 *   draws 4 distinct photos and 1 walk without replacement, then shuffles all 5.
 * - Fixture profile requires at least 1 round and returns all IDs (up to 5),
 *   shuffled only when there is more than 1 round.
 */
export function drawRoundOrder(
  rounds: readonly Round[],
  profile: BuildProfile,
  rng: () => number = Math.random,
): string[] {
  const seenIds = new Set<string>()
  for (const round of rounds) {
    if (seenIds.has(round.id)) {
      throw new Error(`Duplicate round id "${round.id}" in catalog`)
    }
    seenIds.add(round.id)
  }

  if (profile === 'release') {
    const photos = rounds.filter((round) => round.kind === 'photo')
    const walks = rounds.filter((round) => round.kind === 'walk')

    if (
      photos.length < RELEASE_MIN_PHOTOS ||
      walks.length < RELEASE_MIN_WALKS
    ) {
      throw new Error(
        `Release profile requires at least ${RELEASE_MIN_PHOTOS} photo rounds and ${RELEASE_MIN_WALKS} walk rounds; received ${photos.length} photos and ${walks.length} walks`,
      )
    }

    const selectedPhotos = sampleWithoutReplacement(
      photos,
      RELEASE_PHOTOS_PER_RUN,
      rng,
    )
    const selectedWalks = sampleWithoutReplacement(
      walks,
      RELEASE_WALKS_PER_RUN,
      rng,
    )

    const order = [...selectedPhotos, ...selectedWalks].map((round) => round.id)
    return fisherYatesShuffle(order, rng)
  }

  if (rounds.length < 1) {
    throw new Error('Fixture profile requires at least 1 round')
  }

  if (rounds.length === 1) {
    return [rounds[0]!.id]
  }

  const count = Math.min(MAX_FIXTURE_ROUNDS, rounds.length)
  return sampleWithoutReplacement(rounds, count, rng).map((round) => round.id)
}
