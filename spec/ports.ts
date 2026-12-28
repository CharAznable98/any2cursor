/** Any2Cursor public work format, engine entry points and native host contracts. */
export type Point = Readonly<{ x: number; y: number }>
export type Position =
  | { mode: 'attach' }
  | { mode: 'follow'; speed: number; distance: number; clearance?: {ratio: number; margin: number} }
  | { mode: 'fixed'; x: number; y: number }

export type Button = 'left' | 'right' | 'middle'
export type ButtonEdge = `${Button}${'Down' | 'Up'}`
export type Loop = 'idle' | 'move' | 'inactive' | 'drag'
export type Trigger =
  | ButtonEdge | 'stop' | 'wake' | 'wheel' | 'wheelUp' | 'wheelDown'
  | 'fastOrbit' | 'leftClick' | 'leftDoubleClick' | 'leftLongPress' | 'dragStart' | 'dragEnd'
export type EventName = Loop | Trigger
export type Signal = EventName | 'motion' | 'scroll' | 'chasing' | 'freeChase'
  | 'gentleShake' | 'strongShake' | 'scrolling'
export type Mappings = { idle: string } & Partial<Record<Exclude<EventName, 'idle'>, string>>
export type Metric =
  | 'speed' | 'acceleration' | 'direction' | 'turnAngle' | 'distance' | 'radiusRatio'
  | 'chaseLag' | 'chaseTravel' | 'actorSpeed'
  | 'offsetX' | 'offsetY' | 'x' | 'y' | 'dx' | 'dy' | 'velocityX' | 'velocityY'
  | 'idleMs' | 'stillMs' | 'movingMs' | 'chasingMs' | 'leftMs' | 'rightMs'
  | 'middleMs' | 'stateMs' | 'orbitDegrees' | 'wheelY'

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
}
export type Recognition = {
  stopAfterMs?: number
  chaseGapMs?: number
  inactiveAfterMs?: number
  doubleClickMs?: number
  longPressMs?: number
  dragDistance?: number
  wheelGapMs?: number
  orbit?: Orbit
  orbitCooldownMs?: number
  shake?: {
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
export type Region = Readonly<{shape: 'rect' | 'ellipse'; x: number; y: number; width: number; height: number}>
export type Condition =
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

export type ClipOptions = {
  /** Short instruction shown on this work's interaction card. */
  hint?: string
  /** Applies when this clip plays once. Each root includes child joints. */
  interrupt?: 'input' | 'move' | 'chase'
  bones?: string[]
  sound?: {notes: number[]; noteMs: number; delayMs?: number; gain?: number; wave?: 'sine' | 'triangle'}
}
export type Stride = {
  length: number; minRate: number; maxRate: number
  /** Distances in body lengths, thresholds in body lengths per second. */
  walk?: {clip: string; length: number; runAt: number; walkAt: number}
}
export type Rule = {
  id: string
  enabled?: boolean
  when: Condition
  priority?: number
  cooldownMs?: number
} & (
  | ({ clip: string; setState?: string; facing?: 'pointer' | 'heading' | 'mirror' } & (
      | { play?: 'once'; holdPosition?: boolean; stride?: never }
      | { play: 'loop'; holdPosition?: false; stride?: Stride }
    ))
  | { clip?: never; play?: 'once'; setState: string; stride?: never }
)
export type FollowMotion = {
  target?: 'radius' | 'trail'
  response?: number
  damping?: number
  dragGain?: number
  leash?: number
  depth?: number
  projection?: number
  offsetY?: number
  initialYaw?: number
  restYaw?: number
  restTolerance?: number
  restAfterMs?: number
  turnRate?: number
  turnResponse?: number
  moveAt?: number
  lagAt?: number
}
export type ClipMotion = {
  clock?: 'time' | 'stride' | 'wheel' | 'step'
  holdAtMs?: number
  blendMs?: number
  lockRadius?: number
  entryYaw?: number
  wheelBase?: number
  wheelGain?: number
  wheelLimit?: number
  springGain?: number
  strideSync?: { nodes: string[]; periodMs: number; untilMs?: number }
}
export type MotionChannels = {nodes: string[]; clips?: string[]}
export type MotionSpring = MotionChannels & {
  response: number
  damping: number
  limit?: number
  channels?: ('rotation' | 'translation' | 'scale')[]
}
export type MotionVector = [number, number, number]
export type MotionDriver = MotionChannels & {
  source: 'turn' | 'acceleration' | 'push' | 'brake' | 'speed' | 'view'
    | 'side' | 'lookX' | 'lookY' | 'wave' | 'stride' | 'constant'
  gain?: number
  frequency?: number
  phase?: number
  rotate?: MotionVector
  translate?: MotionVector
  scale?: MotionVector
} & ({rotate: MotionVector} | {translate: MotionVector} | {scale: MotionVector})
/** Optional work-defined motion. Angles in degrees, turnRate in rad/s. */
export type WorkMotion = {
  follow?: FollowMotion
  view?: {center?: MotionVector; size?: number; tilt?: number}
  gait?: {rule: string; minHz: number; maxHz: number; runMinHz: number; runMaxHz: number}
  clips?: Record<string, ClipMotion>
  springs?: MotionSpring[]
  drivers?: MotionDriver[]
}
export type Work = {
  title: string
  model: 'model.glb'
  position: Position
  events: Mappings
  clipLabels?: Record<string, string>
  clipOptions?: Record<string, ClipOptions>
  recognition?: Recognition
  motion?: WorkMotion
  initialState?: string
  rules?: Rule[]
  cursor?: string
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
export type Target = Readonly<{ center: Point; radius: number; size?: number }>
export type PlayerSample = Readonly<{
  point?: Point
  wheelY?: number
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
  display: Display
  point: Point
  buttons?: number
} & (
  | { type: 'motion' | ButtonEdge | 'cancel' }
  | { type: 'wheel'; wheelY: number }
)>
export type ScreenFrame = Readonly<{ display: Display; center: Point; playback: Playback; yaw: number }>
export interface DesktopSession {
  accept(event: Input): void
  frame(atMs: number): ScreenFrame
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
export declare function createPlayer(work: unknown, durations: ReadonlyMap<string, number>, startMs?: number): EventPlayer
export declare function createSession(work: unknown, durations: ReadonlyMap<string, number>,
  display: Display, radius: number, startMs?: number, origin?: Point): DesktopSession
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
  apply(preset: string): Promise<Result<void>>
  restore(): Promise<Result<void>>
}
