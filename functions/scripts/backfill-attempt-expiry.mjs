// One Pacific day at a time. Dry runs still read every attempt for that day.
import { parseArgs } from 'node:util'
import { initializeApp } from 'firebase-admin/app'
import { FieldPath, Timestamp, getFirestore } from 'firebase-admin/firestore'
import { isValidDateKey } from '../../shared/daily.ts'

const { values: { day, project, apply } } = parseArgs({
  options: {
    day: { type: 'string' },
    project: { type: 'string' },
    apply: { type: 'boolean', default: false },
  },
})
if (!project || !day || !isValidDateKey(day)) {
  throw new Error('Specify --project <project-id> --day YYYY-MM-DD [--apply]')
}
const db = getFirestore(initializeApp({ projectId: project }))
const attempts = db.collection('days').doc(day).collection('attempts')
  .orderBy(FieldPath.documentId()).select('expiresAtMs', 'expiresAt').limit(250)
let cursor
let scanned = 0
let eligible = 0
let updated = 0
do {
  const page = await (cursor ? attempts.startAfter(cursor) : attempts).get()
  const batch = db.batch()
  let writes = 0
  for (const doc of page.docs) {
    scanned++
    const { expiresAtMs, expiresAt } = doc.data()
    if (expiresAt != null || !Number.isSafeInteger(expiresAtMs) || expiresAtMs <= 0) continue
    eligible++
    if (apply) {
      batch.update(doc.ref, { expiresAt: Timestamp.fromMillis(expiresAtMs) },
        { lastUpdateTime: doc.updateTime })
      writes++
    }
  }
  if (writes) {
    await batch.commit()
    updated += writes
  }
  cursor = page.size === 250 ? page.docs.at(-1) : undefined
} while (cursor)
console.log({ project, day, dryRun: !apply, scanned, eligible, updated })
