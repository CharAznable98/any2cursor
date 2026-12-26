/** Host-side example. The editor and the host consume the same model clip names. */
import {createSession,parseManifest} from './dist/engine/any2cursor.mjs'
import type {Display,Input,Model,Surface,Work} from './dist/engine/any2cursor.mjs'

export function showWork(json: Uint8Array, model: Model, home: Display, radius: number,
  readySurface: Surface, startMs: number) {
  const durations = new Map(model.clips.map(clip => [clip.name,clip.durationMs]))
  const session = createSession(parseManifest(json),durations,home,radius,startMs)
  return {
    input(e: Input) { session.accept(e) },
    render(now: number) {
      const {display,center,playback,yaw} = session.frame(now)
      readySurface.present(display,center,playback,yaw)
    },
    suspend(now: number) { session.reset(now) },
    snapshot: session.inspect
  }
}

export const simpleWork = {
  title:'漂浮',
  model:'model.glb',
  position:{mode:'fixed',x:.5,y:.5},
  events:{idle:'Float'},
  rules:[{
    id:'唤醒', when:{hold:{ms:2000,when:{metric:'distance',op:'<=',value:50}}},
    clip:'Glow', cooldownMs:5000
  }]
} satisfies Work
