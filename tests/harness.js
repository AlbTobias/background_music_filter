import createRNNoise from "../vendor/rnnoise.js";
import { SpectrumMonitor } from "../dist/spectrum-monitor.js";
const module = await createRNNoise({
  locateFile: (name) => new URL(`../vendor/${name}`, import.meta.url).href,
});
const context = new AudioContext({
  sampleRate: 48000,
  latencyHint: "interactive",
});
await context.resume();
window.environment = {
  userAgent: navigator.userAgent,
  hardwareConcurrency: navigator.hardwareConcurrency,
  sampleRate: context.sampleRate,
  baseLatency: context.baseLatency,
  outputLatency: context.outputLatency,
};
async function decode(name) {
  const buffer = await context.decodeAudioData(
    await (await fetch(`generated/${name}.wav`)).arrayBuffer(),
  );
  return buffer.getChannelData(0);
}
async function save(name, samples) {
  await fetch(`/result/${name}.f32`, { method: "POST", body: samples });
}
window.runQuality = async () => {
  const results = [];
  for (const name of ["clean", "quiet", "loud", "vocals"]) {
    const input = await decode(name);
    const padded = new Float32Array(Math.ceil(input.length / 480) * 480 + 960);
    padded.set(input);
    const output = new Float32Array(padded.length);
    const state = module._rnnoise_create(0),
      pointer = module._malloc(1920),
      base = pointer / 4;
    const times = [];
    for (let start = 0; start < padded.length; start += 480) {
      const clock = performance.now();
      for (let i = 0; i < 480; i++)
        module.HEAPF32[base + i] = padded[start + i] * 32768;
      module._rnnoise_process_frame(state, pointer, pointer);
      for (let i = 0; i < 480; i++)
        output[start + i] = module.HEAPF32[base + i] / 32768;
      times.push(performance.now() - clock);
    }
    module._rnnoise_destroy(state);
    module._free(pointer);
    await save(`${name}-model`, output);
    times.sort((a, b) => a - b);
    results.push({
      name,
      frames: times.length,
      p50Ms: times[Math.floor(times.length * 0.5)],
      p95Ms: times[Math.floor(times.length * 0.95)],
      maxMs: Math.max(...times),
      meanMs: times.reduce((a, b) => a + b) / times.length,
    });
  }
  return results;
};
window.runLive = async (seconds = 15, overload = false) => {
  await context.audioWorklet.addModule("../dist/audio-worklet.js");
  const io = new AudioWorkletNode(context, "dialogue-io", {
    outputChannelCount: [2],
  });
  const worker = new Worker("../dist/inference-worker.js", { type: "module" });
  const channel = new MessageChannel();
  const health = [],
    messages = [];
  io.port.onmessage = ({ data }) => {
    health.push(data);
  };
  io.port.postMessage({ type: "connect", port: channel.port1 }, [
    channel.port1,
  ]);
  await new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => {
      messages.push(data);
      if (data.type === "ready") resolve();
      if (data.type === "error") reject(new Error(data.reason));
    };
    worker.onerror = (e) => reject(new Error(e.message));
    worker.postMessage({ type: "init", port: channel.port2 }, [channel.port2]);
  });
  if (overload) worker.terminate();
  const buffer = context.createBuffer(2, 48000, 48000);
  for (let c = 0; c < 2; c++)
    for (let i = 0; i < 48000; i++)
      buffer.getChannelData(c)[i] =
        0.05 * Math.sin((i * 2 * Math.PI * 220) / 48000);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  // Digital stream sink keeps the real-time graph running without audible test tones.
  const sink = context.createMediaStreamDestination();
  source.connect(io).connect(sink);
  io.port.postMessage({ type: "enable" });
  source.start();
  await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  source.stop();
  source.disconnect();
  io.disconnect();
  worker.terminate();
  sink.stream.getTracks().forEach((t) => t.stop());
  return { health, messages };
};
// Offline fixed-buffer test using an identity model with RNNoise's one-frame delay.
window.testBuffer = async () => {
  const code = await (await fetch("../src/audio-worklet.js")).text();
  let Processor;
  class FakeBase {
    constructor() {
      this.port = { postMessage() {} };
    }
  }
  // This harness runs on localhost, not in the extension's CSP.
  new Function("AudioWorkletProcessor", "registerProcessor", code)(
    FakeBase,
    (_, c) => {
      Processor = c;
    },
  );
  const p = new Processor();
  let previous = new Float32Array(480);
  const fake = {
    postMessage(job) {
      const next = job.samples;
      job.samples = previous;
      previous = next;
      this.onmessage({ data: job });
    },
  };
  p.port.onmessage({ data: { type: "connect", port: fake } });
  p.port.onmessage({ data: { type: "enable" } });
  const input = new Float32Array(48000),
    output = new Float32Array(48000);
  input[3000] = 0.7;
  for (let n = 0; n < input.length; n += 128) {
    const block = input.subarray(n, Math.min(n + 128, input.length));
    const out = [
      new Float32Array(block.length),
      new Float32Array(block.length),
    ];
    p.process([[block, block]], [out]);
    output.set(out[0], n);
  }
  let peak = 0;
  for (let i = 0; i < output.length; i++)
    if (Math.abs(output[i]) > Math.abs(output[peak])) peak = i;
  return {
    inputPeak: 3000,
    outputPeak: peak,
    delaySamples: peak - 3000,
    amplitude: output[peak],
    pending: p.pending.size,
    results: p.results.size,
  };
};
window.testSpectrum = async () => {
  const source = context.createBufferSource();
  const buffer = context.createBuffer(1, 48000, 48000);
  let seed = 42;
  for (let i = 0; i < buffer.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    buffer.getChannelData(0)[i] = (seed / 2147483648) * 0.2;
  }
  source.buffer = buffer;
  source.loop = true;
  const dry = context.createGain(),
    wet = context.createGain();
  const delayed = context.createDelay(0.1);
  delayed.delayTime.value = 0.03;
  const sink = context.createMediaStreamDestination();
  source.connect(dry).connect(sink);
  source.connect(delayed).connect(wet).connect(sink);
  wet.gain.value = 0;
  source.start();
  const monitor = new SpectrumMonitor(context, source, dry, wet);
  const sample = async (alignment) => {
    monitor.snapshot(alignment);
    await new Promise((resolve) => setTimeout(resolve, 220));
    return monitor.snapshot(alignment);
  };
  const passthrough = await sample(0);
  dry.gain.value = 0;
  wet.gain.value = 1;
  const delayedIdentity = await sample(0.03);
  wet.gain.value = 0.5;
  const attenuated = await sample(0.03);
  monitor.dispose();
  // Disposal must leave the main graph connected and producing data.
  const remaining = context.createAnalyser();
  wet.connect(remaining);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const samples = new Float32Array(remaining.fftSize);
  remaining.getFloatTimeDomainData(samples);
  const afterDisposePeak = Math.max(...samples.map(Math.abs));
  source.stop();
  source.disconnect();
  dry.disconnect();
  wet.disconnect();
  delayed.disconnect();
  remaining.disconnect();
  sink.stream.getTracks().forEach((t) => t.stop());
  return { passthrough, delayedIdentity, attenuated, afterDisposePeak };
};
window.ready = true;
