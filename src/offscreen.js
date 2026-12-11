import { SpectrumMonitor } from "./spectrum-monitor.js";

let session = null;
let state = { mode: "stopped" };
const publish = (patch) => {
  state = { ...state, ...patch };
  chrome.runtime.sendMessage({ target: "badge" }).catch(() => {});
};
async function stop(reason) {
  const s = session;
  const tabId = s?.tabId ?? state.tabId;
  session = null;
  if (s) {
    clearInterval(s.watchdog);
    s.monitor?.dispose();
    s.worker?.terminate();
    s.source?.disconnect();
    s.worklet?.disconnect();
    s.stream?.getTracks().forEach((track) => track.stop());
    await s.context?.close().catch(() => {});
  }
  state = {
    mode: reason ? "error" : "stopped",
    ...(Number.isInteger(tabId) ? { tabId } : {}),
    ...(reason ? { reason } : {}),
  };
  publish({});
}
function bypass(s, reason) {
  if (session !== s) return;
  s.worklet?.port.postMessage({ type: "disable" });
  const now = s.context.currentTime;
  s.dry.gain.cancelScheduledValues(now);
  s.wet.gain.cancelScheduledValues(now);
  s.dry.gain.setTargetAtTime(1, now, 0.005);
  s.wet.gain.setTargetAtTime(0, now, 0.005);
  publish({ mode: "passthrough", reason, addedBufferMs: 0 });
}
async function enable(s) {
  if (session !== s) return;
  if (!s.ready) {
    bypass(s, s.modelError || "Model loading or unavailable");
    return;
  }
  s.worklet.port.postMessage({ type: "enable" });
  // Prime 30 ms dry alignment and the worker before making this path audible.
  await new Promise((resolve) => setTimeout(resolve, 65));
  if (session !== s || !s.wantFilter || s.failed) return;
  const now = s.context.currentTime;
  s.dry.gain.setTargetAtTime(0, now, 0.005);
  s.wet.gain.setTargetAtTime(1, now, 0.005);
  publish({
    mode: "filtering",
    reason: "Experimental RNNoise; vocals may remain",
    addedBufferMs: 30,
  });
}
async function initModel(s) {
  try {
    if (s.context.sampleRate !== 48000)
      throw new Error(
        `Model requires 48000 Hz; context is ${s.context.sampleRate} Hz`,
      );
    await s.context.audioWorklet.addModule("audio-worklet.js");
    if (session !== s) return;
    s.worklet = new AudioWorkletNode(s.context, "dialogue-io", {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: "explicit",
    });
    s.worklet.onprocessorerror = () =>
      stop("AudioWorklet failed; capture released");
    s.worker = new Worker("inference-worker.js", { type: "module" });
    const channel = new MessageChannel();
    s.worklet.port.postMessage({ type: "connect", port: channel.port1 }, [
      channel.port1,
    ]);
    const ready = new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(new Error("Model initialization timed out")),
        12000,
      );
      s.worker.onmessage = ({ data }) => {
        if (data.type === "ready") {
          clearTimeout(timeout);
          resolve();
        }
        if (data.type === "error") {
          clearTimeout(timeout);
          reject(new Error(data.reason));
          s.failed = true;
          bypass(s, data.reason);
        }
        if (data.type === "timing" && session === s)
          publish({ inference: data });
      };
      s.worker.onerror = (event) => {
        clearTimeout(timeout);
        reject(new Error(event.message));
        s.failed = true;
        bypass(s, "Inference worker failed");
      };
    });
    s.worker.postMessage({ type: "init", port: channel.port2 }, [
      channel.port2,
    ]);
    s.worklet.port.onmessage = ({ data }) => {
      if (session !== s) return;
      if (data.type === "health") {
        s.lastHeartbeat = performance.now();
        publish({ io: data });
      }
      if (data.type === "overload") {
        s.failed = true;
        bypass(s, "Inference missed deadlines; restart capture to retry");
      }
    };
    s.source.connect(s.worklet).connect(s.wet);
    await ready;
    if (session !== s) return;
    s.ready = true;
    if (s.wantFilter) await enable(s);
  } catch (error) {
    s.failed = true;
    s.modelError = error.message;
    bypass(s, `Filtering unavailable: ${error.message}`);
    s.worker?.terminate();
  }
}
async function start(message) {
  await stop();
  const s = {
    tabId: message.tabId,
    wantFilter: message.filter,
    lastHeartbeat: performance.now(),
  };
  session = s;
  state = {
    mode: "starting",
    tabId: message.tabId,
    requestedFilter: s.wantFilter,
  };
  publish({});
  try {
    let expired = false;
    let timer;
    const pending = navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: "tab",
          chromeMediaSourceId: message.streamId,
        },
      },
      video: false,
    });
    pending.then(
      (stream) => {
        if (expired || session !== s)
          stream.getTracks().forEach((t) => t.stop());
      },
      () => {},
    );
    try {
      s.stream = await Promise.race([
        pending,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            expired = true;
            reject(new Error("Tab capture timed out"));
          }, 10000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    if (session !== s) {
      s.stream.getTracks().forEach((t) => t.stop());
      return state;
    }
    s.stream.getAudioTracks().forEach((t) =>
      t.addEventListener("ended", () => {
        if (session === s) stop("Capture ended; normal tab playback restored");
      }),
    );
    try {
      s.context = new AudioContext({
        sampleRate: 48000,
        latencyHint: "interactive",
      });
    } catch {
      s.context = new AudioContext({ latencyHint: "interactive" });
    }
    s.context.onstatechange = () => {
      if (session === s && s.context.state !== "running") {
        // A suspended output is silent while capture mutes the tab: release it.
        stop(`Audio context ${s.context.state}; capture released`);
      }
    };
    await s.context.resume();
    s.source = s.context.createMediaStreamSource(s.stream);
    s.dry = s.context.createGain();
    s.wet = s.context.createGain();
    s.wet.gain.value = 0;
    s.source.connect(s.dry).connect(s.context.destination);
    s.wet.connect(s.context.destination);
    publish({
      mode: "passthrough",
      reason: s.wantFilter ? "Loading local model" : "Passthrough selected",
      sampleRate: s.context.sampleRate,
      baseLatencyMs: s.context.baseLatency * 1000,
      outputLatencyMs: (s.context.outputLatency || 0) * 1000,
      addedBufferMs: 0,
    });
    s.watchdog = setInterval(() => {
      if (session !== s) return;
      if (s.monitor && performance.now() - s.monitor.lastSeen > 2000) {
        s.monitor.dispose();
        s.monitor = null;
      }
      if (s.context.state !== "running") {
        stop("Output stopped; capture released");
        return;
      }
      if (s.ready && performance.now() - s.lastHeartbeat > 3000)
        stop("Audio I/O heartbeat lost; capture released");
    }, 1000);
    void initModel(s);
    return state;
  } catch (error) {
    await stop(error.message);
    return state;
  }
}
let queue = Promise.resolve();
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message.target !== "audio") return;
  // Status is intentionally not queued behind a potentially slow getUserMedia.
  if (message.type === "status") {
    reply(state);
    return;
  }
  if (message.type === "spectrum") {
    const s = session;
    if (
      !s?.source ||
      message.tabId !== state.tabId ||
      !["filtering", "passthrough"].includes(state.mode)
    ) {
      reply({ available: false });
      return;
    }
    try {
      s.monitor ??= new SpectrumMonitor(s.context, s.source, s.dry, s.wet);
      reply({
        tabId: state.tabId,
        ...s.monitor.snapshot(
          state.mode === "filtering" ? state.addedBufferMs / 1000 : 0,
        ),
      });
    } catch {
      // A display failure must not interrupt audio playback.
      reply({ available: false });
    }
    return;
  }
  queue = queue
    .then(async () => {
      if (message.type === "start") return start(message);
      if (message.tabId !== state.tabId) {
        return { mode: "stopped", tabId: message.tabId };
      }
      if (message.type === "stop") {
        await stop();
        return state;
      }
      if (message.type === "mode" && session) {
        session.wantFilter = message.filter;
        publish({ requestedFilter: message.filter });
        if (message.filter && !session.failed) await enable(session);
        else
          bypass(
            session,
            message.filter
              ? session.modelError || "Restart capture to retry filtering"
              : "Passthrough selected",
          );
      }
      return state;
    })
    .then(reply, (error) => {
      reply({ mode: "error", reason: error.message });
    });
  return true;
});
