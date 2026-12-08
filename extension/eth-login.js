"use strict";

(() => {
  const PREFIX = "com.siemens.dxa.applications.web.authn.challenging.";
  let stopped = false;
  let checking = false;
  let timer;
  let attentionTimer;

  function loginForm() {
    const form = document.getElementById("dataForm");
    if (!form || form.method.toLowerCase() !== "post") return null;
    const action = new URL(form.action, location.href);
    if (action.origin !== "https://access.ethz.ch" || action.pathname !== "/idpauthapp/") return null;
    const username = form.querySelector(`input[name="${PREFIX}username"]`);
    const password = form.querySelector(`input[name="${PREFIX}response"][type="password"]`);
    const submit = form.querySelector('button[type="submit"]');
    if (!username || !password || !submit || password.autocomplete === "new-password") return null;
    return { form, username, password, submit };
  }

  function stop() {
    stopped = true;
    clearInterval(timer);
    clearTimeout(attentionTimer);
    document.removeEventListener("input", check, true);
    document.removeEventListener("change", check, true);
    document.removeEventListener("visibilitychange", check);
  }

  async function attention() {
    if (stopped) return;
    await browser.runtime.sendMessage({ type: "loginNeedsAttention" });
  }

  async function check() {
    if (stopped || checking) return;
    const fields = loginForm();
    // Read only whether the two required fields are filled. Never copy their values.
    if (!fields || !fields.username.value || !fields.password.value || fields.submit.disabled) return;
    // Never submit a partly typed password. Firefox marks its own autofill fields.
    if (!fields.username.matches(":autofill") || !fields.password.matches(":autofill")) return;
    if (!fields.form.checkValidity()) return;
    checking = true;
    try {
      const { allowed } = await browser.runtime.sendMessage({ type: "credentialClaim" });
      if (stopped) return;
      stop();
      if (!allowed) {
        await browser.runtime.sendMessage({ type: "loginNeedsAttention" });
        return;
      }
      // Use ETH's own button/validation/submission handler, including hidden state.
      fields.submit.click();
    } catch {
      stop();
    } finally {
      checking = false;
    }
  }

  async function start() {
    const { allowed } = await browser.runtime.sendMessage({ type: "ethContext" });
    if (!allowed) return;
    document.addEventListener("input", check, true);
    document.addEventListener("change", check, true);
    document.addEventListener("visibilitychange", check);
    // User-initiated submission must not cause a second automatic submission.
    document.addEventListener("submit", stop, { capture: true, once: true });
    document.addEventListener("click", event => {
      if (event.isTrusted && event.target.closest?.('button[type="submit"]')) stop();
    }, true);
    timer = setInterval(() => { void check(); }, 250);
    // Firefox may defer filling an inactive tab. Show it only when needed.
    attentionTimer = setTimeout(() => { void attention().catch(() => {}); }, 2000);
    setTimeout(stop, 60000);
    await check();
  }

  window.addEventListener("pagehide", stop, { once: true });
  void start().catch(() => {});
})();
