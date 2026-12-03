'use client'
// The app's alarm sound: a two-tone chime and a phone buzz. Shared by the prep
// wait alarm and the temp / checklist alarm tray. Never throws.

let audioCtx: AudioContext | null = null
function getAudio(): AudioContext | null {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Ctx) return null
    audioCtx = audioCtx ?? new Ctx()
    return audioCtx
  } catch { return null }
}
/** iPhones (and Chrome before any tap) only let a page make sound after a tap:
 *  create + resume the audio on the first touch and play one silent sample, so
 *  the alarm's later chime is allowed. */
export function unlockAudio() {
  try {
    const ctx = getAudio()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    const src = ctx.createBufferSource()
    src.buffer = ctx.createBuffer(1, 1, 22050)
    src.connect(ctx.destination)
    src.start(0)
  } catch { /* sound unavailable */ }
}
export function chime(soft = false) {
  try {
    const ctx = getAudio()
    if (!ctx) return
    if (ctx.state === 'suspended') void ctx.resume().catch(() => {})
    const tone = (freq: number, at: number) => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.type = 'sine'
      osc.frequency.value = freq
      gain.gain.setValueAtTime(soft ? 0.08 : 0.2, ctx.currentTime + at)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + at + 0.15)
      osc.connect(gain).connect(ctx.destination)
      osc.start(ctx.currentTime + at)
      osc.stop(ctx.currentTime + at + 0.16)
    }
    tone(880, 0)
    tone(660, 0.18)
  } catch { /* sound unavailable — the banner still shows */ }
}

export function buzz() {
  try { navigator.vibrate?.([200, 100, 200]) } catch { /* no vibration */ }
}

