// The offscreen document is the authority; service-worker suspension loses no session.
let commands = Promise.resolve();
const offscreenURL = chrome.runtime.getURL("offscreen.html");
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
async function badge(state) {
  const label =
    {
      filtering: "ON",
      passthrough: "DRY",
      starting: "…",
      stopped: "",
      error: "!",
    }[state.mode] || "";
  await chrome.action.setBadgeText({ text: label });
  await chrome.action.setBadgeBackgroundColor({
    color: state.mode === "filtering" ? "#207660" : "#805c28",
  });
}
async function handle(message) {
  if (message.type === "status") {
    const state = (await exists()) ? await call("status") : { mode: "stopped" };
    await badge(state);
    return state;
  }
  if (message.type === "stop") {
    if (await exists()) {
      await call("stop");
      await chrome.offscreen.closeDocument();
    }
    await badge({ mode: "stopped" });
    return { mode: "stopped" };
  }
  if (message.type === "mode")
    return (await exists())
      ? call("mode", { filter: message.filter })
      : { mode: "stopped" };
  if (message.type === "start") {
    if (await exists()) {
      const state = await call("status");
      if (state.mode !== "stopped" && state.mode !== "error") return state;
    } else {
      await chrome.offscreen.createDocument({
        url: "offscreen.html",
        reasons: ["USER_MEDIA", "AUDIO_PLAYBACK"],
        justification:
          "Play captured tab audio through a local speech enhancer.",
      });
    }
    try {
      // Called only in response to the toolbar popup's Start button gesture.
      const streamId = await chrome.tabCapture.getMediaStreamId({
        targetTabId: message.tabId,
      });
      const state = await call("start", {
        streamId,
        tabId: message.tabId,
        filter: message.filter !== false,
      });
      await badge(state);
      return state;
    } catch (error) {
      await call("stop").catch(() => {});
      await chrome.offscreen.closeDocument().catch(() => {});
      const state = { mode: "error", reason: error.message };
      await badge(state);
      return state;
    }
  }
  throw new Error("Unknown command");
}
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message.target === "badge") {
    badge(message.state).catch(console.error);
    return;
  }
  if (message.target !== "background") return;
  const next = commands.then(() => handle(message));
  commands = next.catch(() => {});
  next.then(reply, (error) => reply({ mode: "error", reason: error.message }));
  return true;
});
chrome.tabs.onRemoved.addListener((tabId) => {
  commands = commands
    .then(async () => {
      if ((await exists()) && (await call("status")).tabId === tabId) {
        await call("stop");
        await chrome.offscreen.closeDocument();
        await badge({ mode: "stopped" });
      }
    })
    .catch(console.error);
});
// Track 'ended' in the offscreen document handles capture loss. Do not stop a
// new session in response to a delayed onStatusChanged event from an old one.
