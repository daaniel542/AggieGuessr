import { getApp, getApps, initializeApp } from 'firebase-admin/app'
import type { App } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { Firestore } from 'firebase-admin/firestore'

const DEFAULT_PROJECT_ID = 'demo-aggieguessr'

function getFirebaseApp(): App {
  return getApps().length > 0 ? getApp() : initializeApp()
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function readProjectIdFromFirebaseConfig(): string | undefined {
  const raw = readNonEmptyString(process.env.FIREBASE_CONFIG)
  if (!raw || !raw.startsWith('{')) return undefined
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null && 'projectId' in parsed) {
      return readNonEmptyString((parsed as { projectId?: unknown }).projectId)
    }
  } catch {
    return undefined
  }
  return undefined
}

/** Returns the default Admin Firestore instance, initializing the app once if needed. */
export function getDb(): Firestore {
  return getFirestore(getFirebaseApp())
}

/** Returns the authoritative server wall-clock time in UTC epoch milliseconds. */
export function getServerNowMs(): number {
  return Date.now()
}

/** Resolves the active Firebase/GCP project ID for the current runtime. */
export function getProjectId(): string {
  return (
    readNonEmptyString(process.env.GCLOUD_PROJECT) ??
    readNonEmptyString(process.env.GOOGLE_CLOUD_PROJECT) ??
    readNonEmptyString(process.env.FIREBASE_PROJECT_ID) ??
    readProjectIdFromFirebaseConfig() ??
    readNonEmptyString(getFirebaseApp().options.projectId) ??
    DEFAULT_PROJECT_ID
  )
}
