import createRNNoise from "./vendor/rnnoise.js";
let model, pointer, handle, epoch;
let count = 0,
  total = 0,
  max = 0,
  measurements = [];
self.onmessage = async ({ data }) => {
  if (data.type !== "init") return;
  try {
    model = await createRNNoise({
      locateFile: (name) => new URL(`vendor/${name}`, import.meta.url).href,
    });
    handle = model._rnnoise_create(0);
    pointer = model._malloc(480 * 4);
    if (!handle || !pointer) throw new Error("RNNoise allocation failed");
    data.port.onmessage = ({ data: job }) => {
      try {
        const start = performance.now();
        if (epoch !== job.epoch) {
          model._rnnoise_destroy(handle);
          handle = model._rnnoise_create(0);
          if (!handle) throw new Error("RNNoise state allocation failed");
          epoch = job.epoch;
        }
        const base = pointer >>> 2;
        for (let i = 0; i < 480; i++)
          model.HEAPF32[base + i] = job.samples[i] * 32768;
        model._rnnoise_process_frame(handle, pointer, pointer);
        for (let i = 0; i < 480; i++) {
          const value = model.HEAPF32[base + i] / 32768;
          if (!Number.isFinite(value))
            throw new Error("Non-finite model output");
          job.samples[i] = Math.max(-1, Math.min(1, value));
        }
        const elapsed = performance.now() - start;
        count++;
        total += elapsed;
        max = Math.max(max, elapsed);
        measurements.push(elapsed);
        data.port.postMessage(job, [job.samples.buffer]);
        if (count % 100 === 0) {
          measurements.sort((a, b) => a - b);
          self.postMessage({
            type: "timing",
            frames: count,
            meanMs: total / count,
            maxMs: max,
            recentP95Ms: measurements[Math.floor(measurements.length * 0.95)],
          });
          measurements = [];
        }
      } catch (error) {
        self.postMessage({ type: "error", reason: error.message });
        data.port.close();
      }
    };
    self.postMessage({ type: "ready" });
  } catch (error) {
    self.postMessage({ type: "error", reason: error.message });
  }
};
