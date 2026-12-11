// The offscreen document owns the one capture session across worker restarts.
let commands = Promise.resolve();
let badgedTabId = null;
const offscreenURL = chrome.runtime.getURL("offscreen.html");
const validTab = (tabId) => Number.isInteger(tabId) && tabId >= 0;
const capturing = (state) =>
  ["starting", "filtering", "passthrough"].includes(state.mode);

function enqueue(task) {
  const next = commands.then(task);
  commands = next.catch(() => {});
  return next;
}
async function exists() {
  return (
    (
      await chrome.runtime.getContexts({
        contextTypes: ["OFFSCREEN_DOCUMENT"],
        documentUrls: [offscreenURL],
      })
    ).length > 0
  );
}
async function call(type, data = {}) {
  return chrome.runtime.sendMessage({ target: "audio", type, ...data });
}
async function currentState() {
  return (await exists()) ? call("status") : { mode: "stopped" };
}
function forTab(state, tabId) {
  if (state.tabId === tabId) return state;
  // Never send another tab's engine diagnostics or audio levels to this popup.
  return {
    mode: "stopped",
    tabId,
    ...(capturing(state)
      ? {
          captureElsewhere: true,
          reason: "Another tab is being processed. Stop capture there first.",
        }
      : {}),
  };
}
async function clearBadge(tabId) {
  if (validTab(tabId)) {
    // Closing a tab removes its action settings and may race this cleanup.
    await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
  }
}
async function badge(state) {
  // Clear the old extension-wide default, including badges set by older builds.
  await chrome.action.setBadgeText({ text: "" });
  if (badgedTabId !== state.tabId) await clearBadge(badgedTabId);
  const text = {
    filtering: "ON",
    passthrough: "DRY",
    starting: "…",
    stopped: "",
    error: "!",
  }[state.mode] || "";
  badgedTabId = validTab(state.tabId) && text ? state.tabId : null;
  if (!validTab(state.tabId)) return;
  await chrome.action.setBadgeText({ tabId: state.tabId, text }).catch(() => {});
  await chrome.action.setBadgeBackgroundColor({
    tabId: state.tabId,
    color: state.mode === "filtering" ? "#207660" : "#805c28",
  }).catch(() => {});
}
async function handle(message) {
  const { tabId } = message;
  if (!validTab(tabId)) {
    return { mode: "error", reason: "Open the extension on a browser tab." };
  }
  const state = await currentState();
  if (message.type === "status") {
    await badge(state);
    if (state.tabId !== tabId) await clearBadge(tabId);
    return forTab(state, tabId);
  }
  // Controls on another tab cannot stop or change the current capture.
  if (message.type !== "start" && state.tabId !== tabId) {
    return forTab(state, tabId);
  }
  if (message.type === "stop") {
    if (await exists()) {
      await call("stop", { tabId });
      await chrome.offscreen.closeDocument();
    }
    await badge({ mode: "stopped", tabId });
    return { mode: "stopped", tabId };
  }
  if (message.type === "mode") {
    const next = (await exists())
      ? await call("mode", { tabId, filter: message.filter })
      : { mode: "stopped", tabId };
    await badge(next);
    return forTab(next, tabId);
  }
  if (message.type === "start") {
    if (capturing(state)) return forTab(state, tabId);
    if (!(await exists())) {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
        justification:
          "Play captured tab audio through a local speech enhancer.",
      });
    }
    try {
      // Only a toolbar Start gesture requests a capture; changing tabs does not.
      const streamId = await chrome.tabCapture.getMediaStreamId({
        targetTabId: tabId,
      });
      const next = await call("start", {
        streamId,
        tabId,
        filter: message.filter !== false,
      });
      await badge(next);
      return next;
    } catch (error) {
      await call("stop", { tabId }).catch(() => {});
      await chrome.offscreen.closeDocument().catch(() => {});
      const next = { mode: "error", tabId, reason: error.message };
      await badge(next);
      return next;
    }
  }
  throw new Error("Unknown command");
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.target === "badge") {
    // Serialize updates and read the authoritative state, so a late health
    // notification cannot turn a stopped tab's badge back on.
    enqueue(async () => badge(await currentState())).catch(console.error);
    return;
  }
  if (message.target !== "background") return;
  enqueue(() => handle(message)).then(reply, (error) =>
    reply({ mode: "error", tabId: message.tabId, reason: error.message }),
  );
  return true;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(async () => {
    if ((await exists()) && (await call("status")).tabId === tabId) {
      await call("stop", { tabId });
      await chrome.offscreen.closeDocument();
      await badge({ mode: "stopped", tabId });
    }
  }).catch(console.error);
});
// Reconcile the default and captured-tab badge when this worker starts or wakes.
enqueue(async () => badge(await currentState())).catch(console.error);
