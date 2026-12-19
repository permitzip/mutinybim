import type { MonoWave } from '@permitzip/bim-pack-architecture'

// Three short, repeatable bursts for a first listen without a microphone or speech file.
export function testSound(): MonoWave {
  const rateHz = 24000
  const samples = new Float32Array(2 * rateHz)
  let seed = 1
  for (let n = 0; n < 3; n++) {
    for (let i = 0; i < 4800; i++) {
      seed = (1664525 * seed + 1013904223) >>> 0
      samples[n * 14400 + i] = (seed / 2147483648 - 1) * Math.exp(-i / (400 + n * 220))
    }
  }
  return { rateHz, samples }
}

// Render first so an unusually hot imported IR cannot clip unnoticed. Playback level
// is fixed across all takes. Web Audio resamples the dry source to the impulse rate.
export async function renderListeningClip(dry: MonoWave, ir: MonoWave) {
  const frames = Math.ceil(dry.samples.length * ir.rateHz / dry.rateHz) + ir.samples.length
  if (frames > 4000000) throw new Error('Use a shorter clip or lower sample rate.')
  const studio = new OfflineAudioContext(1, frames, ir.rateHz)
  const buffer = (wave: MonoWave) => {
    const result = studio.createBuffer(1, wave.samples.length, wave.rateHz)
    result.getChannelData(0).set(wave.samples)
    return result
  }
  const voice = studio.createBufferSource()
  voice.buffer = buffer(dry)
  const room = studio.createConvolver()
  room.normalize = false
  room.buffer = buffer(ir)
  const volume = studio.createGain()
  volume.gain.value = 0.5
  voice.connect(room).connect(volume).connect(studio.destination)
  voice.start()
  const clip = await studio.startRendering()
  if (clip.getChannelData(0).some((x) => !Number.isFinite(x) || Math.abs(x) >= 1)) {
    throw new Error('Playback would clip. Lower the dry source for both takes.')
  }
  return clip
}

// Start on one clock and crossfade with complementary linear weights. This keeps
// the level constant for the control case where both impulses are identical.
export async function listeningLoop(context: AudioContext, dry: MonoWave, a: MonoWave, b: MonoWave, first: 0 | 1) {
  const clips = await Promise.all([renderListeningClip(dry, a), renderListeningClip(dry, b)])
  if (context.state === 'closed') return
  if (clips[0].length !== clips[1].length || clips[0].sampleRate !== clips[1].sampleRate) throw new Error('Use matched impulse lengths and rates.')
  const channels = clips.map((clip, i) => {
    const source = context.createBufferSource()
    source.loop = true
    source.buffer = clip
    const gain = context.createGain()
    gain.gain.value = i === first ? 1 : 0
    source.connect(gain).connect(context.destination)
    return { source, gain: gain.gain }
  })
  const start = context.currentTime + 0.025
  for (const { source } of channels) source.start(start)
  let from = Number(first), to = Number(first), at = start
  return (index: 0 | 1) => {
    const now = context.currentTime
    from += (to - from) * Math.min(1, Math.max(0, (now - at) / 0.02))
    to = index
    at = now
    channels.forEach(({ gain }, i) => {
      gain.cancelScheduledValues(now)
      gain.setValueAtTime(i === 1 ? from : 1 - from, now)
      gain.linearRampToValueAtTime(i === to ? 1 : 0, now + 0.02)
    })
  }
}
