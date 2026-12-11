// Read-only branches: no monitoring node feeds the audible output.
// Subtract aligned audio samples before taking the FFT, not FFT magnitudes.
export class SpectrumMonitor {
  constructor(context, source, dry, wet) {
    Object.assign(this, { context, source, dry, wet });
    this.reference = context.createDelay(0.1);
    this.playback = context.createGain();
    this.negative = context.createGain();
    this.negative.gain.value = -1;
    this.analyzers = ["input", "output", "difference"].map(() => {
      const analyzer = context.createAnalyser();
      analyzer.fftSize = 2048;
      analyzer.smoothingTimeConstant = 0.5;
      analyzer.channelCount = 1;
      analyzer.channelCountMode = "explicit";
      return analyzer;
    });
    source.connect(this.reference);
    this.reference.connect(this.analyzers[0]);
    this.reference.connect(this.analyzers[2]);
    dry.connect(this.playback);
    wet.connect(this.playback);
    this.playback.connect(this.analyzers[1]);
    this.playback.connect(this.negative).connect(this.analyzers[2]);
    this.frequency = new Float32Array(1024);
    this.waveform = new Float32Array(2048);
    this.alignment = -1;
    this.lastSeen = performance.now();
    this.edges = Array.from(
      { length: 65 },
      (_, i) => 50 * (16000 / 50) ** (i / 64),
    );
  }
  snapshot(alignmentSeconds) {
    this.lastSeen = performance.now();
    if (this.alignment !== alignmentSeconds) {
      this.alignment = alignmentSeconds;
      this.reference.delayTime.value = alignmentSeconds;
      this.settlingUntil = this.lastSeen + 150;
      this.analyzers.forEach((a) => {
        a.smoothingTimeConstant = 0;
      });
    }
    if (this.lastSeen < this.settlingUntil)
      return { available: false, settling: true };
    const channels = this.analyzers.map((analyzer) => {
      analyzer.getFloatFrequencyData(this.frequency);
      analyzer.getFloatTimeDomainData(this.waveform);
      const binHz = this.context.sampleRate / analyzer.fftSize;
      const bands = this.edges.slice(0, -1).map((edge, i) => {
        const first = Math.max(1, Math.floor(edge / binHz));
        const end = Math.min(
          this.frequency.length,
          Math.max(first + 1, Math.ceil(this.edges[i + 1] / binHz)),
        );
        let peak = -84;
        for (let bin = first; bin < end; bin++)
          peak = Math.max(peak, this.frequency[bin]);
        return Math.max(-84, Math.min(0, peak));
      });
      const energy =
        this.waveform.reduce((sum, sample) => sum + sample * sample, 0) /
        this.waveform.length;
      const levelDb = Math.max(
        -84,
        Math.min(0, 10 * Math.log10(Math.max(energy, 1e-12))),
      );
      analyzer.smoothingTimeConstant = 0.5;
      return { bands, levelDb };
    });
    return {
      available: true,
      input: channels[0],
      output: channels[1],
      difference: channels[2],
      alignmentMs: this.alignment * 1000,
    };
  }
  dispose() {
    this.source.disconnect(this.reference);
    this.dry.disconnect(this.playback);
    this.wet.disconnect(this.playback);
    [this.reference, this.playback, this.negative, ...this.analyzers].forEach(
      (node) => node.disconnect(),
    );
  }
}
