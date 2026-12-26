declare module 'pannellum/build/pannellum.js' {}
declare module 'pannellum/build/pannellum.css' {}

interface PannellumHotSpot {
  readonly pitch: number
  readonly yaw: number
  readonly type: 'custom' | 'info' | 'scene'
  readonly text?: string
  readonly cssClass?: string
  readonly createTooltipFunc?: (
    hotSpotDiv: HTMLElement,
    args?: unknown,
  ) => void
  readonly createTooltipArgs?: unknown
  readonly clickHandlerFunc?: (event: Event, args?: unknown) => void
  readonly clickHandlerArgs?: unknown
}

interface PannellumSceneConfig {
  readonly title?: string
  readonly type: 'equirectangular'
  readonly panorama: string
  readonly yaw?: number
  readonly pitch?: number
  readonly hfov?: number
  readonly minHfov?: number
  readonly maxHfov?: number
  readonly autoLoad?: boolean
  readonly hotSpots?: readonly PannellumHotSpot[]
}

interface PannellumTourConfig {
  readonly default: {
    readonly firstScene: string
    readonly sceneFadeDuration?: number
    readonly autoLoad?: boolean
    readonly showControls?: boolean
    readonly showZoomCtrl?: boolean
    readonly showFullscreenCtrl?: boolean
    readonly compass?: boolean
    readonly keyboardZoom?: boolean
    readonly mouseZoom?: boolean
    readonly doubleClickZoom?: boolean
    readonly disableKeyboardCtrl?: boolean
    readonly capturedKeyNumbers?: readonly number[]
    readonly crossOrigin?: string
    readonly hfov?: number
    readonly minHfov?: number
    readonly maxHfov?: number
  }
  readonly scenes: Readonly<Record<string, PannellumSceneConfig>>
}

type PannellumEventType =
  | 'load'
  | 'error'
  | 'errorcleared'
  | 'scenechange'
  | 'scenechangefadedone'
  | 'mousedown'
  | 'mouseup'
  | 'touchstart'
  | 'touchend'
  | 'zoomchange'
  | 'animatefinished'

type PannellumEventListener = (...args: unknown[]) => void

interface PannellumViewerInstance {
  destroy: () => void
  loadScene: (
    sceneId: string,
    pitch?: number | 'same',
    yaw?: number | 'same' | 'sameAzimuth',
    hfov?: number | 'same',
  ) => PannellumViewerInstance
  lookAt: (
    pitch?: number,
    yaw?: number,
    hfov?: number,
    animated?: number | boolean,
    callback?: (args?: unknown) => void,
    callbackArgs?: unknown,
  ) => PannellumViewerInstance
  getScene: () => string
  getYaw: () => number
  getPitch: () => number
  on: (
    type: PannellumEventType,
    listener: PannellumEventListener,
  ) => PannellumViewerInstance
  off: (
    type?: PannellumEventType,
    listener?: PannellumEventListener,
  ) => PannellumViewerInstance
}

interface PannellumStatic {
  viewer: (
    container: HTMLElement | string,
    config: PannellumTourConfig,
  ) => PannellumViewerInstance
}

interface Window {
  pannellum?: PannellumStatic
}
