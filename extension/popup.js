"use strict";

const enabled = document.getElementById("enabled");
const keepAlive = document.getElementById("keepAlive");
const status = document.getElementById("status");
const extraSettings = ["autoSubmit", "startupLogin", "showLogin"];

async function render() {
  const config = await browser.storage.local.get({ enabled: true, keepAlive: true, autoSubmit: true, startupLogin: true, showLogin: true, lastRefresh: 0 });
  enabled.checked = config.enabled;
  keepAlive.checked = config.keepAlive;
  for (const key of extraSettings) document.getElementById(key).checked = config[key];
  status.textContent = config.enabled ? "Automatic Moodle login enabled" : "Paused — resume to reconnect";
  document.getElementById("lastRefresh").textContent = config.lastRefresh
    ? `Last successful refresh: ${new Date(config.lastRefresh).toLocaleString()}`
    : "No successful refresh yet.";
}
enabled.addEventListener("change", async () => {
  await browser.storage.local.set({ enabled: enabled.checked });
  await render();
});
keepAlive.addEventListener("change", async () => {
  await browser.storage.local.set({ keepAlive: keepAlive.checked });
  await render();
});
for (const key of extraSettings) {
  document.getElementById(key).addEventListener("change", async event => {
    await browser.storage.local.set({ [key]: event.target.checked });
    await render();
  });
}
document.getElementById("login").addEventListener("click", async () => {
  try {
    await browser.runtime.sendMessage({ type: "openLogin" });
    window.close();
  } catch { status.textContent = "Could not open Moodle. Try again."; }
});
void render();
