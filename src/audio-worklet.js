// Fixed 480-sample model frames; no unbounded audio queue or catch-up playback.
const FRAME = 480,
  WAIT = 960,
  DRY_DELAY = 1440,
  SIZE = 4096;
class DialogueIO extends AudioWorkletProcessor {
  constructor() {
    super();
    this.rings = [new Float32Array(SIZE), new Float32Array(SIZE)];
    this.block = new Float32Array(FRAME);
    this.results = new Map();
    this.pending = new Set();
    this.position = 0;
    this.enabled = false;
    this.epoch = 0;
    this.misses = 0;
    this.totalMisses = 0;
    this.late = 0;
    this.peakPending = 0;
    this.inputEnergy = 0;
    this.energySamples = 0;
    this.port.onmessage = ({ data }) => {
      if (data.type === "connect") {
        this.infer = data.port;
        this.infer.onmessage = ({ data: result }) => {
          if (result.epoch !== this.epoch) return;
          this.pending.delete(result.seq);
          if (result.seq * FRAME + WAIT < this.position) {
            this.late++;
            return;
          }
          if (result.samples?.length === FRAME && this.results.size < 4)
            this.results.set(result.seq, result.samples);
        };
      }
      if (data.type === "enable" || data.type === "disable") {
        this.enabled = data.type === "enable";
        this.epoch++;
        this.results.clear();
        this.pending.clear();
        this.misses = 0;
        this.activatedAt = this.position;
      }
    };
  }
  process(inputs, outputs) {
    const input = inputs[0],
      output = outputs[0];
    const begin = this.position;
    for (let i = 0; i < output[0].length; i++, this.position++) {
      const n = this.position,
        offset = n % FRAME,
        seq = Math.floor(n / FRAME);
      const left = input[0]?.[i] || 0,
        right = input[1]?.[i] ?? left;
      this.inputEnergy += (left * left + right * right) * 0.5;
      this.energySamples++;
      this.rings[0][n % SIZE] = left;
      this.rings[1][n % SIZE] = right;
      this.block[offset] = (left + right) * 0.5;
      const read = n - WAIT,
        outSeq = Math.floor(read / FRAME),
        outOffset = ((read % FRAME) + FRAME) % FRAME;
      if (outOffset === 0) {
        this.current = this.results.get(outSeq);
        this.results.delete(outSeq);
        if (this.enabled && read >= this.activatedAt + FRAME * 2) {
          if (!this.current) {
            this.misses++;
            this.totalMisses++;
          } else this.misses = 0;
          if (this.misses === 3) {
            this.enabled = false;
            this.port.postMessage({ type: "overload" });
          }
        }
      }
      for (let c = 0; c < output.length; c++) {
        const dry = n >= DRY_DELAY ? this.rings[c][(n - DRY_DELAY) % SIZE] : 0;
        // RNNoise's overlap/add output is one frame behind its input.
        // Preserve a little aligned original to protect quiet syllables.
        output[c][i] =
          this.current && this.enabled
            ? 0.85 * this.current[outOffset] + 0.15 * dry
            : dry;
      }
      if (offset === FRAME - 1 && this.enabled && this.infer) {
        // Late jobs count against capacity until a reply arrives. Never build backlog.
        if (this.pending.size < 3) {
          const samples = this.block.slice();
          this.pending.add(seq);
          this.peakPending = Math.max(this.peakPending, this.pending.size);
          this.infer.postMessage({ seq, epoch: this.epoch, samples }, [
            samples.buffer,
          ]);
        }
      }
    }
    if (Math.floor(begin / 24000) !== Math.floor(this.position / 24000)) {
      this.port.postMessage({
        type: "health",
        frames: this.position,
        misses: this.totalMisses,
        late: this.late,
        pending: this.pending.size,
        peakPending: this.peakPending,
        bufferMs: 30,
        inputRms: Math.sqrt(this.inputEnergy / this.energySamples),
      });
      this.inputEnergy = 0;
      this.energySamples = 0;
    }
    return true;
  }
}
registerProcessor("dialogue-io", DialogueIO);
