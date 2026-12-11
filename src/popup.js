const $ = (id) => document.getElementById(id);
let state = {},
  busy = false,
  visualizing = false,
  paused = false;
let viewTabId = null;
const send = (type, data = {}) =>
  chrome.runtime.sendMessage({
    target: "background",
    type,
    tabId: viewTabId,
    ...data,
  });
const active = () =>
  ["filtering", "passthrough", "starting"].includes(state.mode);
const labels = {
  filtering: ["Conversation, in focus", "FILTERING", "Filtering this tab"],
  passthrough: [
    "Original sound, untouched",
    "PASSTHROUGH",
    "Capturing this tab",
  ],
  starting: ["Finding your audio…", "CONNECTING", "Starting capture…"],
  stopped: ["Ready when you are", "READY", "Start on this tab"],
  error: ["Let’s try that again", "STOPPED", "Try again"],
};
function render(next) {
  state = next;
  const [title, tag, button] = labels[state.mode] || labels.stopped;
  document.body.dataset.mode = state.mode || "stopped";
  if ($("status").textContent !== title) $("status").textContent = title;
  $("mode-tag").textContent = tag;
  $("start-label").textContent = state.captureElsewhere
    ? "Active in another tab"
    : button;
  $("reason").textContent =
    state.reason || "Play a video, then bring the conversation forward.";
  if (!busy && state.requestedFilter !== undefined)
    $("filter").checked = state.requestedFilter;
  $("start").disabled =
    busy || active() || state.captureElsewhere || viewTabId === null;
  $("stop").disabled = busy || !active();
  $("filter").disabled = busy;
  $("pause-viz").disabled = !active();
  $("health-label").textContent =
    state.mode === "filtering"
      ? `${state.sampleRate / 1000} kHz · local model`
      : active()
        ? "Original audio"
        : "Not capturing";
  $("diagnostics").textContent = JSON.stringify(
    { ...state, userAgent: navigator.userAgent },
    null,
    2,
  );
  if (!active()) {
    paused = false;
    $("pause-viz").setAttribute("aria-pressed", "false");
    $("pause-viz").setAttribute("aria-label", "Pause visualizer");
    $("pause-viz").textContent = "Pause view";
    drawSpectra(null);
    setVizStatus(
      state.captureElsewhere
        ? "NO CAPTURE ON THIS TAB"
        : "START CAPTURE TO SEE AUDIO",
    );
  }
}
async function command(type, data) {
  busy = true;
  render(state);
  try {
    state = await send(type, data);
  } catch (error) {
    state = { mode: "error", reason: error.message };
  } finally {
    busy = false;
    render(state);
  }
}
$("start").onclick = async () => {
  await command("start", { filter: $("filter").checked });
};
$("stop").onclick = () => command("stop");
$("filter").onchange = () => {
  // While stopped, this is only the local preference for the next Start.
  if (active()) void command("mode", { filter: $("filter").checked });
};
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("diagnostics").textContent);
    $("copy").textContent = "Copied";
  } catch {
    $("copy").textContent = "Select and copy the text above";
  }
};
function setVizStatus(text, live = false) {
  $("viz-status").replaceChildren(
    Object.assign(document.createElement("span"), { className: "live-dot" }),
    document.createTextNode(text),
  );
  document.body.dataset.vizLive = String(live);
}
const scopeColors = {
  input: "#81bde9",
  output: "#a6f0c5",
  difference: "#e4b985",
};
function drawSpectra(data) {
  const canvas = $("spectrum"),
    context = canvas.getContext("2d");
  const { width, height } = canvas;
  const plot = { left: 64, right: width - 18, top: 28, bottom: height - 38 };
  const x = (hz) =>
    plot.left +
    (Math.log(hz / 50) / Math.log(16000 / 50)) * (plot.right - plot.left);
  const y = (db) =>
    plot.top +
    (-Math.max(-84, Math.min(0, db)) / 84) * (plot.bottom - plot.top);
  context.clearRect(0, 0, width, height);
  context.font = '18px "Segoe UI", system-ui, sans-serif';
  context.textBaseline = "middle";
  context.lineWidth = 1;
  context.setLineDash([]);
  for (let db = 0; db >= -84; db -= 12) {
    context.strokeStyle = db === -84 ? "#81988a50" : "#ffffff10";
    context.beginPath();
    context.moveTo(plot.left, y(db));
    context.lineTo(plot.right, y(db));
    context.stroke();
    context.fillStyle = "#9bafa2";
    context.textAlign = "right";
    context.fillText(String(db).replace("-", "−"), plot.left - 12, y(db));
  }
  context.fillStyle = "#9bafa2";
  context.textAlign = "left";
  context.font = '16px "Segoe UI", system-ui, sans-serif';
  context.fillText("dBFS", 0, 10);
  context.font = '18px "Segoe UI", system-ui, sans-serif';
  for (const [hz, label] of [
    [50, "50 Hz"],
    [250, "250"],
    [1000, "1k"],
    [4000, "4k"],
    [16000, "16k Hz"],
  ]) {
    context.strokeStyle = "#ffffff0b";
    context.beginPath();
    context.moveTo(x(hz), plot.top);
    context.lineTo(x(hz), plot.bottom);
    context.stroke();
    context.fillStyle = "#9bafa2";
    context.textAlign = hz === 50 ? "left" : hz === 16000 ? "right" : "center";
    context.fillText(label, x(hz), height - 12);
  }
  context.strokeStyle = "#81988a50";
  context.beginPath();
  context.moveTo(plot.left, plot.top);
  context.lineTo(plot.left, plot.bottom);
  context.stroke();
  context.save();
  context.beginPath();
  context.rect(
    plot.left,
    plot.top,
    plot.right - plot.left,
    plot.bottom - plot.top,
  );
  context.clip();
  for (const [name, color] of Object.entries(scopeColors)) {
    const channel = data?.[name];
    if (channel) {
      context.strokeStyle = color;
      // The wider input remains visible underneath an identical output line.
      context.lineWidth = name === "input" ? 4 : 2.5;
      context.lineJoin = "round";
      context.setLineDash(name === "difference" ? [8, 5] : []);
      context.beginPath();
      channel.bands.forEach((db, i, bands) => {
        // Logarithmic bands are plotted at their geometric center frequencies.
        const px =
          plot.left + ((i + 0.5) / bands.length) * (plot.right - plot.left);
        if (i === 0) context.moveTo(px, y(db));
        else context.lineTo(px, y(db));
      });
      context.stroke();
    }
    $(`${name}-level`).textContent = channel
      ? channel.levelDb <= -84
        ? "< −84 dBFS"
        : `${channel.levelDb.toFixed(1)} dBFS`
      : "— dBFS";
  }
  context.restore();
}
$("pause-viz").onclick = () => {
  paused = !paused;
  $("pause-viz").setAttribute("aria-pressed", String(paused));
  $("pause-viz").setAttribute(
    "aria-label",
    paused ? "Resume visualizer" : "Pause visualizer",
  );
  $("pause-viz").textContent = paused ? "Resume view" : "Pause view";
  if (paused) setVizStatus("VIEW PAUSED · AUDIO CONTINUES");
};
async function refreshSpectrum() {
  if (visualizing || paused || document.hidden || !active()) return;
  visualizing = true;
  try {
    const data = await chrome.runtime.sendMessage({
      target: "audio",
      type: "spectrum",
      tabId: viewTabId,
    });
    if (!active() || paused) return;
    if (!data?.available || data.tabId !== viewTabId) {
      setVizStatus(data?.settling ? "ALIGNING AUDIO…" : "WAITING FOR AUDIO");
      return;
    }
    drawSpectra(data);
    const audible = data.input.levelDb > -70;
    setVizStatus(
      audible ? "LIVE FREQUENCIES" : "LISTENING · QUIET INPUT",
      audible,
    );
  } catch {
    setVizStatus("VISUALIZER UNAVAILABLE");
  } finally {
    visualizing = false;
  }
}
async function refresh() {
  if (!busy && viewTabId !== null) {
    try {
      render(await send("status"));
    } catch {}
  }
}
drawSpectra(null);
render({ mode: "stopped" });
// Bind this popup to the tab it was opened from, including its window.
void (async () => {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!Number.isInteger(tab?.id)) throw new Error("No browser tab is selected.");
    viewTabId = tab.id;
    await refresh();
  } catch (error) {
    render({ mode: "error", reason: error.message });
  }
})();
setInterval(refresh, 1000);
setInterval(refreshSpectrum, 80);
