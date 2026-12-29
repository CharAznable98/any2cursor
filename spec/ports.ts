/** Any2Cursor public work format, engine entry points and native host contracts. */
export type Point = Readonly<{ x: number; y: number }>
export type Position =
  | { mode: 'attach' }
  | { mode: 'follow'; speed: number; distance: number; clearance?: {ratio: number; margin: number} }
  | { mode: 'fixed'; x: number; y: number }

export type Button = 'left' | 'right' | 'middle'
export type ButtonEdge = `${Button}${'Down' | 'Up'}`
export type Loop = 'idle' | 'move' | 'inactive' | 'drag' | 'systemBusy'
export type Trigger =
  | ButtonEdge | 'stop' | 'wake' | 'wheel' | 'wheelUp' | 'wheelDown'
  | 'fastOrbit' | `${Button}${'Click' | 'DoubleClick' | 'LongPress'}` | 'dragStart' | 'dragEnd'
  | 'volumeChanged' | 'typing' | 'animationEnd'
export type EventName = Loop | Trigger
export type Signal = EventName | 'motion' | 'scroll' | 'chasing' | 'freeChase'
  | 'gentleShake' | 'strongShake' | 'scrolling' | 'scrollFrame' | 'frame' | 'propPresent' | 'propHeld'
export type Mappings = { idle: string } & Partial<Record<Exclude<EventName, 'idle'>, string>>
export type Metric =
  | 'speed' | 'acceleration' | 'direction' | 'turnAngle' | 'distance' | 'radiusRatio'
  | 'chaseLag' | 'chaseTravel' | 'actorSpeed'
  | 'offsetX' | 'offsetY' | 'x' | 'y' | 'dx' | 'dy' | 'velocityX' | 'velocityY'
  | 'idleMs' | 'stillMs' | 'movingMs' | 'chasingMs' | 'leftMs' | 'rightMs'
  | 'middleMs' | 'stateMs' | 'orbitDegrees' | 'wheelY' | 'wheelX' | 'volume' | 'quietMs' | 'timeMs' | 'clipMs' | 'propSpeed' | 'propDistance'
  | 'beforeMoveDistance' | 'beforeMoveRadiusRatio'

export type Orbit = {
  degrees?: number
  withinMs?: number
  minRadius?: number
  maxRadius?: number
  unit?: 'radius' | 'dip'
  direction?: 'either' | 'cw' | 'ccw'
  consistency?: number
  maxGapMs?: number
  rearmMs?: number
  maxStep?: number
  allowButtons?: boolean
}
export type Recognition = {
  stopAfterMs?: number
  chaseGapMs?: number
  inactiveAfterMs?: number
  doubleClickMs?: number
  longPressMs?: number
  dragDistance?: number
  dragButton?: Button
  dragClock?: 'input' | 'frame'
  dragThreshold?: 'atLeast' | 'above'
  dragMode?: 'auto' | 'always'
  idleResetOn?: ('motion' | 'press' | 'release' | 'wheel')[]
  idleDistance?: number
  idleClock?: 'input' | 'frame'
  inactiveBlockedBy?: Button[]
  doubleClickDistance?: number
  entryPriorityUntil?: 'event' | 'frame'
  singleClick?: 'wait' | 'immediate'
  wheelMode?: 'direction' | 'both'
  dragCancelPriority?: number
  releaseMode?: 'gesture' | 'both'
  clickPosition?: 'press' | 'release'
  wheelAxis?: 'x' | 'y' | 'both'
  wheelUnits?: 'steps' | 'legacy'
  busyTimeoutMs?: number
  busyReleaseMs?: number
  volumeThreshold?: number
  wheelGapMs?: number
  orbit?: Orbit
  orbitCooldownMs?: number
  shake?: {
    clock?: 'input' | 'frame'
    blockedBy?: Button[]
    axis?: 'x' | 'y'
    distance?: number
    strokeMs?: number
    count?: number
    withinMs?: number
    cooldownMs?: number
    fastSpeed?: number
  }
}
/** Reference square from top left (0,0) to bottom right (1,1).
 * x/y denote the centre, width/height the full extent of the shape. */
export type Region = Readonly<{node?: string; shape: 'rect' | 'ellipse'; x: number; y: number; width: number; height: number}>
export type Interval = [number, number]
export type Schedule = {
  clock: 'idleMs' | 'quietMs' | 'timeMs' | 'stateMs'
  afterMs: Interval
  initialMs?: number
  repeatMs?: Interval
  blockedBy?: Array<Loop | 'chasing' | 'freeChase' | 'scrolling' | 'scrollFrame' | 'propPresent' | 'propHeld'>
} & (
  | {durationMs: Interval; initialDurationMs?: number; defer?: false}
  | {durationMs?: never; initialDurationMs?: never; defer?: boolean}
)
export type Condition =
  | { schedule: Schedule }
  | { playing: string }
  | { finished: string }
  | { region: Region }
  | { event: Signal }
  | { metric: Metric; op: '>=' | '>' | '<=' | '<' | '==' | '!='; value: number }
  | { pressed: Button }
  | { state: string }
  | { all: [Condition, ...Condition[]] }
  | { any: [Condition, ...Condition[]] }
  | { not: Condition }
  | { hold: { ms: number; when: Condition } }
  | { count: { times: number; withinMs: number; when: Condition } }
  | { sequence: { withinMs: number; steps: [Condition, Condition, ...Condition[]] } }
  | { orbit: Orbit }
  | { script: string }

export type WorkCursor = string | {file: string; hotspot?: [number, number]}
export type Sound = {overlap?: boolean; delayMs?: number; gain?: number; cooldownMs?: number} & (
  | {file: string}
  | {notes: number[]; noteMs: number; wave?: 'sine' | 'triangle'}
)
export type ClipOptions = {
  previewOnly?: boolean
  cursor?: WorkCursor
  layer?: 1 | 2 | 3 | 4
  interruptDistance?: number
  /** Short instruction shown on this work's interaction card. */
  hint?: string
  /** Applies when this clip plays once. Each root includes child joints. */
  interrupt?: 'input' | 'move' | 'chase'
  bones?: string[]
  nodes?: string[]
  sound?: Sound
}
export type Stride = {
  /** Rate bounds are required unless a shared gait owns the cadence. */
  length: number; minRate?: number; maxRate?: number
  /** Distances in body lengths, thresholds in body lengths per second. */
  walk?: {clip: string; length: number; runAt: number; walkAt: number}
}
export type Policy = {
  priority?: number
  activePriority?: number
  order?: number
  retry?: 'active' | 'whileTrue' | 'drop'
  cooldownMs?: number
  rest?: boolean
  blockOrbit?: boolean
  cancelOn?: ('input' | 'motion' | 'chase' | 'dragStart' | 'release')[]
  restart?: 'always' | 'finish' | 'higher'
  setState?: string
  facing?: 'pointer' | 'heading' | 'front' | 'mirror'
}
export type Rule = Policy & {
  id: string
  enabled?: boolean
  when: Condition
  cancelClips?: string[]
} & (
  | ({ clip: string; choices?: string[] } & (
      | { play?: 'once'; holdPosition?: boolean; stride?: never }
      | { play: 'loop'; holdPosition?: false; stride?: Stride }
    ))
  | ({ clip?: never; play?: 'once'; stride?: never; choices?: never; facing?: never } & ({setState: string} | {cancelClips: string[]}))
)
export type Yaw = number | { left: number; right: number }
export type FollowMotion = {
  target?: 'radius' | 'trail'
  speedMode?: 'limit' | 'response'
  pointerYaw?: number
  turnPath?: 'shortest' | 'front'
  reverseAngle?: number
  reverseTarget?: number
  reverseMid?: number
  response?: number
  damping?: number
  dragGain?: number
  leash?: number | { length: number; referenceSize: number }
  snapDistance?: number
  leashTolerance?: number
  depth?: number
  projection?: number
  offsetY?: number
  initialYaw?: number
  restYaw?: Yaw
  restTolerance?: number
  restClock?: 'input' | 'frame'
  lockRadiusClock?: 'input' | 'frame'
  restAfterMs?: number
  turnRate?: number
  turnResponse?: number
  moveAt?: number
  lagAt?: number
}
export type ClipMotion = {
  clock?: 'time' | 'stride' | 'wheel' | 'step' | 'frame'
  holdAtMs?: number
  holdButton?: Button | 'trigger' | 'any'
  loopFromMs?: number
  reenterMs?: number
  overlayMs?: number
  blendMs?: number
  lockRadius?: number
  entryYaw?: Yaw
  wheelBase?: number
  wheelGain?: number
  wheelLimit?: number
  springGain?: number
  reflectX?: {nodes: string[]; side: 'left' | 'right'}
  exitShrink?: {nodes: string[]; response: number}
  strideSync?: { nodes: string[]; periodMs: number; untilMs?: number }
}
export type MotionChannels = {nodes: string[]; clips?: string[]}
/** First matching transition supplies a velocity change in local units per second. */
export type MotionImpulse = {
  from?: string[]
  to?: string[]
} & ({rotate?: MotionVector; translate?: MotionVector; scale?: MotionVector})
  & ({rotate: MotionVector} | {translate: MotionVector} | {scale: MotionVector})
export type MotionSpring = MotionChannels & {
  impulses?: MotionImpulse[]
  scaleRange?: [number, number]
  response: number
  damping: number
  limit?: number
  channels?: ('rotation' | 'translation' | 'scale')[]
}
export type MotionVector = [number, number, number]
export type MotionDriver = MotionChannels & {
  source: 'turn' | 'acceleration' | 'push' | 'brake' | 'speed' | 'view'
    | 'side' | 'screenYaw' | 'lookX' | 'lookY' | 'wave' | 'stride' | 'constant' | 'volume'
  /** side only. Compare the horizontal heading sin(yaw) to this value. */
  threshold?: number
  gain?: number
  frequency?: number
  phase?: number
  rotate?: MotionVector
  translate?: MotionVector
  scale?: MotionVector
} & ({rotate: MotionVector} | {translate: MotionVector} | {scale: MotionVector})
/** Optional work-defined motion. Angles in degrees, turnRate in rad/s. */
export type WorkMotion = {
  context?: {menuScale?: number; menuResponse?: number; fadeResponse?: number; menuOpacity?: number; typingOpacity?: number}
  feedback?: {turnResponse?: number; accelerationResponse?: number; accelerationLimit?: number}
  transition?: {blendMs?: number; restartMs?: number; overlayMs?: number; strideMs?: number; mixRun?: number; mixWalk?: number}
  follow?: FollowMotion
  view?: {center?: MotionVector; size?: number; tilt?: number}
  gait?: {rule: string; useRateLimits?: boolean; minHz: number; maxHz: number; runMinHz: number; runMaxHz: number}
  clips?: Record<string, ClipMotion>
  springs?: MotionSpring[]
  drivers?: MotionDriver[]
}
export type WorkProp = {
  label: string; file: string; backdrop?: string; size: number; radius: number
  grabButton?: 'left' | 'right' | 'middle'; dismissButton?: 'left' | 'right' | 'middle'
  launchX?: [number,number]; launchY?: [number,number]; spinFactor?: number
  damping?: number; bounce?: number; stopSpeed?: number; dragGain?: number; maxSpeed?: number
  hitMargin?: number; hitSpeed?: number; hitGain?: number; hitLimit?: number; hitBias?: number
}
export type PropReading = Readonly<{held: boolean; speed: number; distance: number}>
export type Work = {
  title: string
  model: 'model.glb'
  position: Position
  events: Mappings
  eventOptions?: Partial<Record<EventName, Policy>>
  clipLabels?: Record<string, string>
  clipOptions?: Record<string, ClipOptions>
  recognition?: Recognition
  prop?: WorkProp
  motion?: WorkMotion
  initialState?: string
  rules?: Rule[]
  cursor?: WorkCursor
}
export type Issue = Readonly<{
  code: 'SPEC' | 'SCHEMA' | 'RULE' | 'LIMIT' | 'RESOURCE' | 'GLTF' | 'CLIP' | 'INPUT' | 'RENDER' | 'STYLE'
  path: string
  message: string
}>
export type Result<T> = { ok: true; value: T } | { ok: false; issue: Issue }
export type Model = Readonly<{
  handle: string
  clips: readonly { name: string; durationMs: number }[]
}>

export type Playback = Readonly<{
  event: string // Preset key or custom rule ID
  clip: string
  loop: boolean
  startedMs: number
  rate?: number
  elapsedMs?: number // Accumulated clip time, including previous playback rates
  phase?: number // Normalised contact phase for matched walk/run clips
  partner?: string // Companion gait sharing the same contact phase
  partnerWeight?: number // 0..1, used to match actual cycle length
  bones?: string[]
  nodes?: string[]
  layers?: (Playback | undefined)[]
  faceFront?: boolean
  underlay?: Playback // Continuous animation below the one-shot
  holdPosition?: boolean
  facePointer?: boolean
  keepHeading?: boolean
  mirrorX?: boolean
}>
export type Reaction = Readonly<{ id: string; atMs: number; clip?: string; state: string }>
export type Progress = Readonly<{kind: 'hold' | 'count' | 'sequence'; value: number; total: number}>
export type RuleStatus = Readonly<{
  id: string
  held: boolean
  waiting: boolean
  cooldownLeftMs: number
  progress: readonly Progress[]
}>
export type Diagnostics = Readonly<{
  state: string
  metrics: Readonly<Partial<Record<Metric, number>>>
  lastRule: Reaction | null
  log: readonly Reaction[]
  rules: readonly RuleStatus[]
}>
/** Optional reference size in DIP for regions, follow distance and stride. Defaults to twice the orbit radius. */
export type Anchors = Readonly<Record<string, Point>> // Node offsets from centre divided by reference size, Y down.
export type Target = Readonly<{ center: Point; radius: number; size?: number; anchors?: Anchors }>
export type PlayerSample = Readonly<{
  prop?: PropReading | null
  point?: Point
  wheelY?: number
  wheelX?: number
  value?: number
  buttons?: number
  // Explicitly pass null for an attached model or a pointer on another screen.
  target?: Target | null
}>
export interface EventPlayer {
  readonly trailYaw: number | undefined
  travel(atMs: number, center: Point, pointer: Point, viewport: {width: number; height: number}, dtMs: number, size?: number): Point
  input(type: Input['type'], atMs: number, sample?: PlayerSample): void
  tick(atMs: number, sample?: PlayerSample): Playback
  inspect(): Diagnostics
  clearOrbit(): void
  rebase(atMs: number): void
  // Signed turns. Omit index to query the preset rather than an independent rule.
  orbitProgress(atMs: number, index?: number): number
  orbitOptions(): Required<Orbit>[]
  usesOrbit(): boolean
  usesRegions(): boolean
}

export type Display = Readonly<{ id: string; width: number; height: number }>
export type Input = Readonly<{
  seq: number
  atMs: number
} & (
  | { type: 'typing' }
  | { type: 'busy' | 'volume' | 'volumeInit'; value: number }
  | ({
  display: Display
  point: Point
  buttons?: number
} & (
  | { type: 'motion' | ButtonEdge | 'cancel' }
  | { type: 'wheel'; wheelY: number }
  | { type: 'wheelX'; wheelX: number }
)))>
export type ScreenFrame = Readonly<{ display: Display; center: Point; playback: Playback; yaw: number }>
export interface DesktopSession {
  accept(event: Input): void
  frame(atMs: number, anchors?: Anchors, prop?: PropReading | null): ScreenFrame
  inspect(): Diagnostics
  relocate(display: Display, atMs: number): void
  reset(atMs: number): void
}

// Runtime exports. Work validation also checks clip references and condition semantics.
export declare const eventNames: readonly EventName[]
export declare const signalNames: readonly Signal[]
export declare const metricNames: readonly Metric[]
export declare function parseManifest(bytes: Uint8Array): unknown
export declare function serializeManifest(work: Work): string
export declare function bindWork(source: unknown, names: readonly string[]): Work
export declare function createPlayer(work: unknown, durations: ReadonlyMap<string, number>, startMs?: number, seed?: number): EventPlayer
export declare function createSession(work: unknown, durations: ReadonlyMap<string, number>,
  display: Display, radius: number, startMs?: number, origin?: Point, seed?: number): DesktopSession
export declare function step(position: Position, previous: Point, pointer: Point,
  viewport: Pick<Display, 'width' | 'height'>, dtMs: number, size?: number): Point
export declare function followDistance(position: Extract<Position, {mode: 'follow'}>, size?: number): number
export declare function initialPoint(position: Position, home: Pick<Display, 'width' | 'height'>, pointer: Point, radius: number): Point
export declare function windowsPoint(pointPx: Point, originPx: Point, scale: number): Point
export declare function macPoint(pointPt: Point, screenMinX: number, screenMaxY: number): Point

// Host responsibilities. These ports are implemented by the application, never by a work.
export interface Importer {
  inspect(bytes: Uint8Array, signal: AbortSignal): Promise<Result<Model>>
  bind(work: unknown, model: Model): Result<Work>
  release(handle: string): void
}
export interface MouseSource {
  subscribe(send: (e: Input) => void, lost: (issue: Issue) => void): () => void
}
export interface Surface {
  prepare(model: Model, signal: AbortSignal): Promise<Result<void>>
  present(display: Display, center: Point, animation: Playback, yaw?: number): void
  dispose(): void
}
export interface CursorStyle {
  apply(preset: WorkCursor): Promise<Result<void>>
  restore(): Promise<Result<void>>
}
