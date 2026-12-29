/// <reference types="vite/client" />

declare const __BUILD_PROFILE__: 'fixture' | 'release'
declare const __RELEASE_COVER__: {
  readonly url: string
  readonly alt: string
  readonly credit?: {
    readonly sourceUrl: string
    readonly creator: string
    readonly license: string
    readonly licenseUrl?: string
    readonly edits: string
    readonly verifiedAt: string
  }
} | null
