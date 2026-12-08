"use strict";

const ORIGIN = "https://moodle-app2.let.ethz.ch";
const LOGIN = `${ORIGIN}/auth/shibboleth/login.php`;
const DEFAULTS = { enabled: true, keepAlive: true, autoSubmit: true, startupLogin: true, showLogin: true };
let queue = Promise.resolve();

function serialized(task) {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
}

async function settings() {
  return browser.storage.local.get(DEFAULTS);
}

async function configureAlarm() {
  const config = await settings();
  if (config.enabled && config.keepAlive) {
    await browser.alarms.create("refresh-moodle", { periodInMinutes: 5 });
  } else {
    await browser.alarms.clear("refresh-moodle");
  }
  await browser.action.setBadgeText({ text: config.enabled ? "" : "OFF" });
  await browser.action.setBadgeBackgroundColor({ color: "#825316" });
}

browser.runtime.onInstalled.addListener(configureAlarm);
browser.runtime.onStartup.addListener(async () => {
  await browser.storage.local.set({ attempts: {}, credentialAttempts: {} });
  await configureAlarm();
  const config = await settings();
  if (config.enabled && config.startupLogin) {
    await serialized(() => openHelper());
  }
});

async function openHelper(source) {
  const config = await settings();
  if (!config.enabled) return;
  const store = source?.cookieStoreId || "firefox-default";
  const { recoveries = {} } = await browser.storage.session.get("recoveries");
  const previous = recoveries[store];
  if (previous?.tabId) {
    try { await browser.tabs.get(previous.tabId); return previous.tabId; } catch { /* closed */ }
  }
  if (previous && Date.now() - previous.started < 600000) return;
  const [active] = await browser.tabs.query({ active: true, currentWindow: true });
  const tab = await browser.tabs.create({
    url: LOGIN, active: false, cookieStoreId: store,
    ...(source?.windowId ? { windowId: source.windowId } : {})
  });
  recoveries[store] = { tabId: tab.id, started: Date.now(), previousTabId: active?.id };
  await browser.storage.session.set({ recoveries });
  return tab.id;
}

async function finishHelper(tab) {
  const { recoveries = {} } = await browser.storage.session.get("recoveries");
  const store = tab.cookieStoreId || "firefox-default";
  const job = recoveries[store];
  if (job?.tabId !== tab.id) return;
  delete recoveries[store];
  await browser.storage.session.set({ recoveries });
  const tabs = await browser.tabs.query({ url: `${ORIGIN}/*`, cookieStoreId: store });
  // Those tabs report refresh results back through this serialized queue.
  // Dispatch without awaiting their replies, so the queue can handle them.
  void Promise.allSettled(tabs.filter(t => t.id !== tab.id).map(t =>
    browser.tabs.sendMessage(t.id, { type: "session-restored" }, { frameId: 0 })
  ));
  // Restore focus only if the helper itself is still selected.
  const current = await browser.tabs.get(tab.id);
  if (current.active && job.previousTabId) {
    try { await browser.tabs.update(job.previousTabId, { active: true }); } catch { /* closed */ }
  }
  await browser.tabs.remove(tab.id);
}
browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.enabled || changes.keepAlive)) {
    void configureAlarm();
  }
});

browser.alarms.onAlarm.addListener(async alarm => {
  if (alarm.name !== "refresh-moodle") return;
  const config = await settings();
  if (!config.enabled || !config.keepAlive) return;
  const tabs = await browser.tabs.query({ url: `${ORIGIN}/*` });
  // Run inside each tab: Firefox supplies that tab's container/private cookies.
  await Promise.allSettled(tabs.map(tab =>
    browser.tabs.sendMessage(tab.id, { type: "refresh" }, { frameId: 0 })
  ));
});

browser.tabs.onRemoved.addListener(tabId => {
  void serialized(async () => {
    const { attempts = {}, credentialAttempts = {} } = await browser.storage.local.get({ attempts: {}, credentialAttempts: {} });
    delete attempts[tabId];
    delete credentialAttempts[tabId];
    await browser.storage.local.set({ attempts, credentialAttempts });
  });
});

browser.runtime.onMessage.addListener((message, sender) => {
  const extensionPage = sender.id === browser.runtime.id && !sender.tab &&
    sender.url === browser.runtime.getURL("popup.html");
  const moodlePage = sender.id === browser.runtime.id && sender.tab &&
    sender.frameId === 0 && sender.url && new URL(sender.url).origin === ORIGIN;
  const ethPage = sender.id === browser.runtime.id && sender.tab && sender.frameId === 0 &&
    sender.url && new URL(sender.url).origin === "https://access.ethz.ch" &&
    new URL(sender.url).pathname.startsWith("/idpauthapp/");
  if (!extensionPage && !moodlePage && !ethPage) return undefined;

  return serialized(async () => {
    if (extensionPage) {
      if (message.type === "openLogin") {
        await browser.storage.local.set({ enabled: true, attempts: {}, credentialAttempts: {} });
        // A new tab avoids replacing unsaved work in an existing Moodle tab.
        await browser.tabs.create({ url: LOGIN });
        return { ok: true };
      }
      return undefined;
    }

    if (ethPage) {
      const config = await settings();
      const { attempts = {}, credentialAttempts = {} } = await browser.storage.local.get({ attempts: {}, credentialAttempts: {} });
      const { recoveries = {} } = await browser.storage.session.get("recoveries");
      const job = Object.values(recoveries).find(value => value.tabId === sender.tab.id);
      const fromMoodle = job || (attempts[sender.tab.id] || []).some(t => Date.now() - t < 600000);
      if (!config.enabled || !config.autoSubmit || !fromMoodle) return { allowed: false };
      if (message.type === "ethContext") return { allowed: true };
      if (message.type === "credentialClaim") {
        if (credentialAttempts[sender.tab.id] && Date.now() - credentialAttempts[sender.tab.id] < 600000) {
          return { allowed: false };
        }
        credentialAttempts[sender.tab.id] = Date.now();
        await browser.storage.local.set({ credentialAttempts });
        return { allowed: true };
      }
      if (message.type === "loginNeedsAttention") {
        await browser.action.setBadgeText({ tabId: sender.tab.id, text: "!" });
        if (job && config.showLogin) await browser.tabs.update(sender.tab.id, { active: true });
        return { ok: true };
      }
      return undefined;
    }

    if (message.type === "logout") {
      await browser.storage.local.set({ enabled: false });
      const { recoveries = {} } = await browser.storage.session.get("recoveries");
      await browser.storage.session.set({ recoveries: {} });
      await Promise.allSettled(Object.values(recoveries).map(job => browser.tabs.remove(job.tabId)));
      return { ok: true };
    }
    if (message.type === "recover") {
      await openHelper(sender.tab);
      return { ok: true };
    }
    if (message.type === "claimLogin") {
      const config = await settings();
      if (!config.enabled) return { allowed: false };
      const { attempts = {} } = await browser.storage.local.get("attempts");
      const recent = (attempts[sender.tab.id] || []).filter(t => Date.now() - t < 600000);
      // Stop repeated SSO failures, including across page reloads.
      if (recent.length >= 2) return { allowed: false };
      attempts[sender.tab.id] = [...recent, Date.now()];
      await browser.storage.local.set({ attempts });
      return { allowed: true };
    }
    if (message.type === "status") {
      const text = message.state === "login-required" ? "!" :
        message.state === "network-error" ? "?" : "";
      await browser.action.setBadgeText({ tabId: sender.tab.id, text });
      if (message.state === "signed-in") {
        const { attempts = {}, credentialAttempts = {} } = await browser.storage.local.get({ attempts: {}, credentialAttempts: {} });
        delete attempts[sender.tab.id];
        delete credentialAttempts[sender.tab.id];
        await browser.storage.local.set({ attempts, credentialAttempts });
        await finishHelper(sender.tab);
      }
      // Keep only a timestamp; no URLs, page contents, or user identifiers.
      if (message.refreshed && message.state === "signed-in") {
        await browser.storage.local.set({ lastRefresh: Date.now() });
      }
      return { ok: true };
    }
    return undefined;
  });
});
