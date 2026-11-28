/**
 * Sample-accurate audio scheduling for streamed speech.
 *
 * Each generated chunk is scheduled on one AudioContext clock with the
 * previous chunk's end plus a deliberate pause, so joins are seamless: no
 * HTMLAudio element reload gap, no click, and interruption stops every
 * scheduled source at once.
 */

export class SpeechPlayer {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private nextTime = 0;
  private outstanding = 0;
  private volume = 1;
  private idleWaiters: Array<() => void> = [];

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  setVolume(value: number): void {
    this.volume = Math.min(1, Math.max(0, value));
    if (this.gain) this.gain.gain.value = this.volume;
  }

  /** Must be called from a user gesture the first time (autoplay policy). */
  async resume(): Promise<void> {
    const ctx = this.context();
    if (ctx.state === 'suspended') await ctx.resume();
  }

  get scheduledUntil(): number {
    return this.nextTime;
  }

  /**
   * Queue a chunk with a pause after it. Returns immediately; playback is
   * driven by the audio clock, not by JavaScript timers.
   */
  schedule(samples: Float32Array, sampleRate: number, pauseAfterMs = 0): void {
    if (!samples.length || !Number.isFinite(sampleRate)) return;
    // A buffer may legally be created for any rate in this range; the browser
    // resamples it to the device rate on playback, so duration and pitch stay
    // correct. Anything outside it is a bug upstream, not audio to play.
    if (sampleRate < 8000 || sampleRate > 96000) return;
    const ctx = this.context();
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    // copyToChannel's typing rejects SharedArrayBuffer-backed views; set()
    // accepts any Float32Array and copies the samples into the buffer.
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // Always unity: the clip was synthesised at the requested speed already.
    source.playbackRate.value = 1;
    if (this.gain) source.connect(this.gain);

    const startAt = Math.max(ctx.currentTime + 0.03, this.nextTime);
    source.start(startAt);
    this.nextTime = startAt + buffer.duration + Math.max(0, pauseAfterMs) / 1000;
    this.outstanding += 1;

    const finished = () => {
      this.outstanding -= 1;
      if (this.outstanding <= 0) this.releaseIdle();
    };
    source.onended = finished;
  }

  private releaseIdle(): void {
    this.outstanding = 0;
    const waiters = this.idleWaiters;
    this.idleWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /** Resolves when everything queued so far has finished playing. */
  drain(): Promise<void> {
    if (this.outstanding <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => this.idleWaiters.push(resolve));
  }

  /** Pause playback in place; scheduled chunks stay queued on the clock. */
  pause(): void {
    void this.ctx?.suspend().catch(() => undefined);
  }

  resumePlayback(): void {
    void this.ctx?.resume().catch(() => undefined);
  }

  /** Immediate stop, used by interruption and by "stop speaking". */
  stop(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => undefined);
    }
    this.ctx = null;
    this.gain = null;
    this.nextTime = 0;
    this.releaseIdle();
  }
}

export const speechPlayer = new SpeechPlayer();
