export interface MusicReactionFrame {
  beat: number;     // 0..1 punchy beat pulse
  energy: number;   // 0..1 overall music energy
  beatSide: number; // -1..+1 smooth alternating left/right groove on each beat
}

export class SystemAudioBeatDetector {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private freqData: Uint8Array<ArrayBuffer> | null = null;
  private sinkVideo: HTMLVideoElement | null = null;
  private rafId = 0;
  private running = false;
  private lowAvg = 0.03;
  private lastKickAt = 0;
  private beatPulse = 0;
  private smoothEnergy = 0;
  private targetSide = 1;
  private smoothSide = 0;
  private lastFrameMs = 0;
  private onMusic: (frame: MusicReactionFrame) => void;
  private onStateChange?: (active: boolean) => void;

  constructor(onMusic: (frame: MusicReactionFrame) => void, onStateChange?: (active: boolean) => void) {
    this.onMusic = onMusic;
    this.onStateChange = onStateChange;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public async start(): Promise<{ ok: boolean; error?: string }> {
    if (this.running) return { ok: true };
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { width: 16, height: 16, frameRate: 2 },
        audio: true
      });

      const audioTracks = stream.getAudioTracks();
      // On macOS a missing Screen & System Audio Recording permission (or a
      // missing NSAudioCaptureUsageDescription) yields an ended audio track
      // rather than an error. Treat that as no audio instead of showing "ON".
      if (audioTracks.length === 0 || audioTracks.some((t) => t.readyState === 'ended')) {
        stream.getTracks().forEach((t) => t.stop());
        return { ok: false, error: 'システム音声トラックを取得できませんでした' };
      }

      const video = document.createElement('video');
      video.muted = true;
      video.srcObject = stream;
      video.play().catch(() => {});
      this.sinkVideo = video;

      ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.45;
      // Analysis only — never route to ctx.destination
      source.connect(analyser);

      this.stream = stream;
      this.audioCtx = ctx;
      this.analyser = analyser;
      this.freqData = new Uint8Array(analyser.frequencyBinCount);
      this.running = true;
      this.lastFrameMs = performance.now();

      audioTracks[0].addEventListener('ended', () => this.stop());
      this.onStateChange?.(true);
      this.loop();
      return { ok: true };
    } catch (err) {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (this.sinkVideo) {
        this.sinkVideo.srcObject = null;
        this.sinkVideo = null;
      }
      if (ctx) void ctx.close().catch(() => {});
      return { ok: false, error: `音反応の開始に失敗しました: ${String(err)}` };
    }
  }

  public stop(): void {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.sinkVideo) {
      this.sinkVideo.srcObject = null;
      this.sinkVideo = null;
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    this.analyser = null;
    this.freqData = null;
    this.beatPulse = 0;
    this.smoothEnergy = 0;
    this.smoothSide = 0;
    this.onMusic({ beat: 0, energy: 0, beatSide: 0 });
    this.onStateChange?.(false);
  }

  private avgRange(minHz: number, maxHz: number): number {
    if (!this.freqData || !this.audioCtx || !this.analyser) return 0;
    const binHz = this.audioCtx.sampleRate / this.analyser.fftSize;
    const start = Math.max(0, Math.floor(minHz / binHz));
    const end = Math.min(this.freqData.length - 1, Math.ceil(maxHz / binHz));
    if (end <= start) return 0;
    let sum = 0;
    for (let i = start; i <= end; i++) sum += this.freqData[i];
    return sum / ((end - start + 1) * 255);
  }

  private paused = false;
  public pauseAnalysis(value: boolean) {
    if (value === this.paused) return;
    this.paused = value;
    if (value) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    } else this.loop();
  }

  private loop = (): void => {
    if (this.paused) return;
    if (!this.running || !this.analyser || !this.freqData || !this.audioCtx) return;
    this.rafId = requestAnimationFrame(this.loop);

    const now = performance.now();
    const dt = this.lastFrameMs ? Math.min((now - this.lastFrameMs) / 1000, 0.05) : 0.016;
    this.lastFrameMs = now;

    this.analyser.getByteFrequencyData(this.freqData);

    const bass = this.avgRange(40, 220);
    const mid = this.avgRange(220, 3200);
    const rawEnergy = Math.min(1, (bass * 0.55 + mid * 0.45) * 3.8);

    // Smooth music presence envelope
    const eRate = rawEnergy > this.smoothEnergy ? 1 - Math.exp(-dt * 10) : 1 - Math.exp(-dt * 3.5);
    this.smoothEnergy += (rawEnergy - this.smoothEnergy) * eRate;

    // Sensitive adaptive bass beat detector (works even at low Windows volume)
    this.lowAvg += (bass - this.lowAvg) * Math.min(1, dt * 1.6);
    const threshold = Math.max(0.025, this.lowAvg * 1.18);
    if (bass > threshold && now - this.lastKickAt > 260) {
      this.lastKickAt = now;
      this.beatPulse = Math.min(1, 0.55 + (bass - this.lowAvg) * 5.0);
      this.targetSide = -this.targetSide;
    }

    // Decay beat pulse smoothly
    this.beatPulse *= Math.exp(-dt * 7.5);

    // Drive smooth left-right groove (follows beat flips, plus gentle fallback groove when music plays steadily)
    const activeSideGoal =
      this.smoothEnergy > 0.06
        ? this.targetSide * Math.min(1, this.smoothEnergy * 1.35)
        : 0;
    this.smoothSide += (activeSideGoal - this.smoothSide) * (1 - Math.exp(-dt * 6.5));

    this.onMusic({
      beat: this.beatPulse,
      energy: this.smoothEnergy,
      beatSide: this.smoothSide
    });
  };
}
