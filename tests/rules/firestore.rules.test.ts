import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  assertFails,
  initializeTestEnvironment,
} from '@firebase/rules-unit-testing'
import type { RulesTestEnvironment } from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
} from 'firebase/firestore'
import { afterAll, beforeAll, describe, it } from 'vitest'

const PROJECT_ID = 'demo-aggieguessr'
const TEST_DAY = '2026-12-29'
const TEST_UID = 'anon-player-1'

const PROTECTED_PATHS = [
  `days/${TEST_DAY}`,
  `days/${TEST_DAY}/attempts/${TEST_UID}`,
  `days/${TEST_DAY}/stats/summary`,
  'arbitrary/secret-doc',
] as const

describe('firestore.rules', () => {
  let testEnv: RulesTestEnvironment

  beforeAll(async () => {
    const rules = readFileSync(resolve(process.cwd(), 'firestore.rules'), 'utf8')
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: { rules },
    })

    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore()
      for (const path of PROTECTED_PATHS) {
        await setDoc(doc(db, path), { seeded: true, updatedAtMs: 1_700_000_000_000 })
      }
    })
  })

  afterAll(async () => {
    await testEnv?.cleanup()
  })

  it('denies unauthenticated clients all direct reads and writes', async () => {
    const db = testEnv.unauthenticatedContext().firestore()

    for (const path of PROTECTED_PATHS) {
      const ref = doc(db, path)
      await assertFails(getDoc(ref))
      await assertFails(setDoc(ref, { forged: true }))
      await assertFails(updateDoc(ref, { forged: true }))
      await assertFails(deleteDoc(ref))
    }

    await assertFails(getDocs(collection(db, 'days')))
    await assertFails(getDocs(collection(db, `days/${TEST_DAY}/attempts`)))
    await assertFails(getDocs(collection(db, `days/${TEST_DAY}/stats`)))
  })

  it('denies authenticated clients all direct reads and writes, including own attempt', async () => {
    const db = testEnv.authenticatedContext(TEST_UID).firestore()

    for (const path of PROTECTED_PATHS) {
      const ref = doc(db, path)
      await assertFails(getDoc(ref))
      await assertFails(setDoc(ref, { forged: true, totalScore: 5000 }))
      await assertFails(updateDoc(ref, { status: 'completed', totalScore: 5000 }))
      await assertFails(deleteDoc(ref))
    }

    await assertFails(getDocs(collection(db, 'days')))
    await assertFails(getDocs(collection(db, `days/${TEST_DAY}/attempts`)))
    await assertFails(getDocs(collection(db, `days/${TEST_DAY}/stats`)))
  })
})
