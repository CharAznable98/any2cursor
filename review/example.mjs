import {createSession} from './any2cursor.mjs'

const display = {id: 'main', width: 1280, height: 720}
const work = {
  title: '漂浮', model: 'model.glb',
  position: {mode: 'fixed', x: 0.5, y: 0.5},
  events: {idle: 'Float'},
  rules: [{id: '点亮', when: {event: 'leftDown'}, clip: 'Glow'}]
}
const durations = new Map([['Float', 1000], ['Glow', 400]])
const session = createSession(work, durations, display, 80, 0)
session.accept({
  seq: 1, atMs: 25, type: 'leftDown', point: {x: 660, y: 360}, display
})
console.log(session.frame(25).playback.clip)  // Glow
console.log(session.frame(425).playback.clip) // Float
