"use strict";

(() => {
  const ORIGIN = "https://moodle-app2.let.ethz.ch";
  const LOGIN_PATH = "/auth/shibboleth/login.php";
  const ETH_IDP = "https://aai-logon.ethz.ch/idp/shibboleth";
  let refreshing = false;
  let expired = false;
  let loggingOut = false;

  function signedIn(doc) {
    return !doc.body?.classList.contains("notloggedin") &&
      Boolean(doc.querySelector('a[href*="/login/logout.php"]'));
  }

  async function report(state, refreshed = false) {
    await browser.runtime.sendMessage({ type: "status", state, refreshed });
  }

  function isLogout(url) {
    try {
      const target = new URL(url, location.href);
      return target.origin === ORIGIN && target.pathname === "/login/logout.php";
    } catch { return false; }
  }

  // Pause before a logout navigation, including keyboard-activated links/forms.
  function pauseForLogout() {
    loggingOut = true;
    void browser.runtime.sendMessage({ type: "logout" });
  }
  document.addEventListener("click", event => {
    const link = event.target.closest?.("a[href]");
    if (link && isLogout(link.href)) pauseForLogout();
  }, true);
  document.addEventListener("submit", event => {
    if (isLogout(event.target.action)) pauseForLogout();
  }, true);

  async function refresh() {
    if (refreshing || expired || loggingOut || !signedIn(document)) return;
    const config = await browser.storage.local.get({ enabled: true, keepAlive: true });
    if (!config.enabled || !config.keepAlive) return;
    refreshing = true;
    try {
      // No SSO redirects or reloads; leave coursework and unsaved forms alone.
      const response = await fetch(`${ORIGIN}/my/`, {
        credentials: "same-origin", cache: "no-store", redirect: "manual",
        signal: AbortSignal.timeout(20000)
      });
      if (loggingOut) return;
      if (response.type === "opaqueredirect" || response.status === 401 || response.status === 403) {
        expired = true;
        await report("login-required");
        await browser.runtime.sendMessage({ type: "recover" });
      } else if (!response.ok) {
        await report("network-error");
      } else {
        const doc = new DOMParser().parseFromString(await response.text(), "text/html");
        if (signedIn(doc)) await report("signed-in", true);
        else {
          expired = true;
          await report("login-required");
          await browser.runtime.sendMessage({ type: "recover" });
        }
      }
    } catch {
      if (!loggingOut) await report("network-error");
    } finally {
      refreshing = false;
    }
  }

  browser.runtime.onMessage.addListener(message => {
    if (message.type === "refresh") return refresh();
    if (message.type === "session-restored") {
      expired = false;
      return refresh();
    }
    return undefined;
  });

  async function start() {
    if (location.pathname === "/login/logout.php") {
      pauseForLogout();
      return;
    }
    if (signedIn(document)) {
      await report("signed-in");
      return;
    }
    if (["/", "/index.php", "/my/", "/my/index.php"].includes(location.pathname) &&
        document.body?.classList.contains("notloggedin")) {
      const { allowed } = await browser.runtime.sendMessage({ type: "claimLogin" });
      if (allowed) location.assign(`${ORIGIN}${LOGIN_PATH}`);
      return;
    }
    const loginPaths = [LOGIN_PATH, "/auth/shibboleth/index.php", "/login/index.php"];
    if (!loginPaths.includes(location.pathname)) return;
    await report("login-required");
    // Never auto-submit a password, MFA prompt, policy, or consent form.
    const select = document.querySelector('select[name="idp"]');
    const form = select?.closest("form");
    if (form) {
      const action = new URL(form.action, location.href);
      if (action.origin !== ORIGIN || action.pathname !== LOGIN_PATH ||
          !Array.from(select.options).some(option => option.value === ETH_IDP)) return;
      const { allowed } = await browser.runtime.sendMessage({ type: "claimLogin" });
      if (!allowed) return;
      select.value = ETH_IDP;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      form.requestSubmit();
    } else if (location.pathname === "/login/index.php") {
      const link = Array.from(document.querySelectorAll("a[href]")).find(a => {
        const url = new URL(a.href, location.href);
        return url.origin === ORIGIN &&
          [LOGIN_PATH, "/auth/shibboleth/index.php"].includes(url.pathname);
      });
      if (link) {
        const { allowed } = await browser.runtime.sendMessage({ type: "claimLogin" });
        if (allowed) location.assign(link.href);
      }
    }
  }
  void start().catch(() => {});
})();
