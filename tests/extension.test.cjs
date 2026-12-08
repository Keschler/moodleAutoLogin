const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { parseHTML, DOMParser } = require('linkedom');

const origin = 'https://moodle-app2.let.ethz.ch';
const idp = 'https://aai-logon.ethz.ch/idp/shibboleth';
const loginPath = '/auth/shibboleth/login.php';
const signedHTML = `<html><body><a href="${origin}/login/logout.php?sesskey=example">Log out</a></body></html>`;
const loginHTML = `<html><body class="notloggedin"><form action="${origin}${loginPath}" method="post"><select name="idp"><option value="-">Select</option><option value="${idp}">ETH Zürich</option></select></form></body></html>`;
const tick = () => new Promise(resolve => setImmediate(resolve));

function event() {
  const listeners = [];
  return { addListener: fn => listeners.push(fn), listeners };
}

function api(initial = {}) {
  const data = { ...initial };
  const calls = { badges: [], messages: [], tabs: [], alarms: [], cleared: [], updated: [], removed: [] };
  const session = {};
  const browser = {
    storage: {
      local: {
        async get(keys) {
          if (typeof keys === 'string') return { [keys]: data[keys] };
          return Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, data[k] ?? v]));
        },
        async set(values) { Object.assign(data, values); }
      },
      session: {
        async get(key) { return { [key]: session[key] }; },
        async set(values) { Object.assign(session, values); }
      },
      onChanged: event()
    },
    runtime: {
      id: 'test-extension', onMessage: event(), onInstalled: event(), onStartup: event(),
      getURL: path => `moz-extension://test/${path}`,
      async sendMessage(message) {
        calls.messages.push(message);
        return message.type === 'claimLogin' ? { allowed: data.enabled !== false } : { ok: true };
      }
    },
    tabs: {
      onRemoved: event(), async query() { return [{ id: 1 }, { id: 2 }]; },
      async get(id) { return { id, active: false }; },
      async update(id, options) { calls.updated.push({ id, options }); },
      async remove(id) { calls.removed.push(id); },
      async sendMessage(id, message, options) { calls.tabs.push({ id, message, options }); },
      async create(value) { calls.tabs.push(value); return { id: 20 }; }
    },
    alarms: {
      onAlarm: event(), async create(...args) { calls.alarms.push(args); },
      async clear(name) { calls.cleared.push(name); }
    },
    action: {
      async setBadgeText(value) { calls.badges.push(value); },
      async setBadgeBackgroundColor() {}
    }
  };
  return { browser, data, calls, session };
}

async function content({ html = loginHTML, path = loginPath, config = {}, fetchImpl } = {}) {
  const { document, Event } = parseHTML(html);
  const env = api(config);
  const submissions = [];
  const navigations = [];
  const select = document.querySelector('select');
  if (select) {
    Object.defineProperty(select, 'options', { get: () => select.querySelectorAll('option') });
    Object.defineProperty(select, 'value', { writable: true, value: '-' });
    const form = select.closest('form');
    Object.defineProperty(form, 'action', { value: form.getAttribute('action') });
    form.requestSubmit = () => submissions.push(select.value);
  }
  let fetchCount = 0;
  const context = {
    document, Event, DOMParser, URL, AbortSignal, browser: env.browser,
    location: { pathname: path, href: origin + path, assign: url => navigations.push(url) },
    async fetch(...args) { fetchCount++; return fetchImpl(...args); }
  };
  vm.runInNewContext(fs.readFileSync('extension/content.js', 'utf8'), context);
  await tick();
  return { ...env, document, submissions, navigations, get fetchCount() { return fetchCount; },
    refresh: () => env.browser.runtime.onMessage.listeners[0]({ type: 'refresh' }) };
}

function background(config) {
  const env = api(config);
  vm.runInNewContext(fs.readFileSync('extension/background.js', 'utf8'), { browser: env.browser, URL, Date });
  return { ...env, message: (msg, sender = {
    id: 'test-extension', tab: { id: 7 }, frameId: 0, url: origin + loginPath
  }) => env.browser.runtime.onMessage.listeners[0](msg, sender) };
}

test('selects exact ETH identity provider and submits the Moodle form', async () => {
  const env = await content();
  assert.deepEqual(env.submissions, [idp]);
});

test('does not submit when paused, on a consent page, or to a different origin', async () => {
  for (const options of [
    { config: { enabled: false } },
    { path: '/admin/tool/policy/index.php' },
    { html: loginHTML.replace(`action="${origin}`, 'action="https://example.org') }
  ]) {
    assert.deepEqual((await content(options)).submissions, []);
  }
});

test('logged-out landing pages reconnect, while policy pages and paused sessions remain untouched', async () => {
  const landing = await content({ path: '/' });
  assert.deepEqual(landing.navigations, [origin + loginPath]);
  const paused = await content({ path: '/', config: { enabled: false } });
  assert.deepEqual(paused.navigations, []);
  const policy = await content({ path: '/admin/tool/policy/view.php' });
  assert.deepEqual(policy.navigations, []);
});

test('successful refresh preserves the page and sends a same-origin request', async () => {
  let request;
  const env = await content({ html: signedHTML, path: '/mod/quiz/attempt.php', fetchImpl: async (...args) => {
    request = args;
    return { ok: true, text: async () => signedHTML };
  } });
  await env.refresh();
  assert.equal(request[0], origin + '/my/');
  assert.equal(request[1].credentials, 'same-origin');
  assert.equal(request[1].redirect, 'manual');
  assert.equal(env.calls.messages.at(-1).state, 'signed-in');
  assert.equal(env.calls.messages.at(-1).refreshed, true);
  assert.deepEqual(env.navigations, []);
});

test('redirect or logged-out refresh response stops further requests without navigation', async () => {
  for (const response of [
    { type: 'opaqueredirect' },
    { ok: true, text: async () => loginHTML }
  ]) {
    const env = await content({ html: signedHTML, path: '/my/', fetchImpl: async () => response });
    await env.refresh();
    await env.refresh();
    assert.equal(env.fetchCount, 1);
    assert.equal(env.calls.messages.find(m => m.state === 'login-required')?.state, 'login-required');
    assert.equal(env.calls.messages.at(-1).type, 'recover');
    assert.deepEqual(env.navigations, []);
  }
});

test('network failure retries on the next alarm; pause prevents requests', async () => {
  const env = await content({ html: signedHTML, path: '/my/', fetchImpl: async () => { throw Error('offline'); } });
  await env.refresh();
  assert.equal(env.calls.messages.at(-1).state, 'network-error');
  await env.refresh();
  assert.equal(env.fetchCount, 2);
  env.data.enabled = false;
  await env.refresh();
  assert.equal(env.fetchCount, 2);
});

test('explicit logout pauses refreshing immediately', async () => {
  const env = await content({ html: signedHTML, path: '/my/' });
  const { Event } = parseHTML('<html></html>');
  env.document.querySelector('a').dispatchEvent(new Event('click', { bubbles: true }));
  await env.refresh();
  assert.equal(env.calls.messages.at(-1).type, 'logout');
  assert.equal(env.fetchCount, 0);
});

test('persistent loop limit allows two attempts, survives background restart, resets on success', async () => {
  const first = background();
  assert.equal((await first.message({ type: 'claimLogin' })).allowed, true);
  assert.equal((await first.message({ type: 'claimLogin' })).allowed, true);
  const restarted = background(first.data);
  assert.equal((await restarted.message({ type: 'claimLogin' })).allowed, false);
  await restarted.message({ type: 'status', state: 'signed-in' });
  assert.equal((await restarted.message({ type: 'claimLogin' })).allowed, true);
});

test('logout pauses globally; only popup can explicitly open and resume login', async () => {
  const env = background();
  await env.message({ type: 'logout' });
  assert.equal(env.data.enabled, false);
  assert.equal((await env.message({ type: 'claimLogin' })).allowed, false);
  await env.message({ type: 'openLogin' });
  assert.equal(env.calls.tabs.length, 0);
  await env.message({ type: 'openLogin' }, { id: 'test-extension', url: 'moz-extension://test/popup.html' });
  assert.equal(env.data.enabled, true);
  assert.equal(env.calls.tabs[0].url, origin + loginPath);
});

test('alarm sends refresh only while enabled and restores scheduling on startup', async () => {
  const env = background({ startupLogin: false });
  await env.browser.runtime.onStartup.listeners[0]();
  assert.equal(env.calls.alarms[0][1].periodInMinutes, 5);
  await env.browser.alarms.onAlarm.listeners[0]({ name: 'refresh-moodle' });
  assert.equal(env.calls.tabs.length, 2);
  assert.equal(env.calls.tabs[0].options.frameId, 0);
  env.data.enabled = false;
  await env.browser.alarms.onAlarm.listeners[0]({ name: 'refresh-moodle' });
  assert.equal(env.calls.tabs.length, 2);
  await env.browser.runtime.onStartup.listeners[0]();
  assert.deepEqual(env.calls.cleared, ['refresh-moodle']);
});

test('rejects messages from other origins and subframes', async () => {
  const env = background();
  for (const sender of [
    { id: 'test-extension', tab: { id: 7 }, frameId: 0, url: 'https://example.org/' },
    { id: 'test-extension', tab: { id: 7 }, frameId: 1, url: origin + loginPath }
  ]) {
    assert.equal(env.message({ type: 'logout' }, sender), undefined);
  }
  assert.notEqual(env.data.enabled, false);
});

const ethSender = { id: 'test-extension', tab: { id: 7, cookieStoreId: 'firefox-default' }, frameId: 0,
  url: 'https://access.ethz.ch/idpauthapp/' };

test('startup creates an inactive helper and pauses prevent startup login', async () => {
  const env = background();
  await env.browser.runtime.onStartup.listeners[0]();
  assert.equal(env.calls.tabs[0].url, origin + loginPath);
  assert.equal(env.calls.tabs[0].active, false);
  assert.equal(env.session.recoveries['firefox-default'].tabId, 20);
  const paused = background({ enabled: false });
  await paused.browser.runtime.onStartup.listeners[0]();
  assert.equal(paused.calls.tabs.length, 0);
});

test('expiry recovery deduplicates helpers and uses the original container', async () => {
  const env = background();
  const sender = { id: 'test-extension', frameId: 0, url: origin + '/my/',
    tab: { id: 7, cookieStoreId: 'firefox-container-4', windowId: 3 } };
  await env.message({ type: 'recover' }, sender);
  await env.message({ type: 'recover' }, sender);
  assert.equal(env.calls.tabs.length, 1);
  assert.equal(env.calls.tabs[0].cookieStoreId, 'firefox-container-4');
  assert.equal(env.calls.tabs[0].windowId, 3);
});

test('credentials are limited to a Moodle-initiated ETH flow and one attempt', async () => {
  const env = background();
  assert.equal((await env.message({ type: 'ethContext' }, ethSender)).allowed, false);
  await env.message({ type: 'claimLogin' });
  assert.equal((await env.message({ type: 'ethContext' }, ethSender)).allowed, true);
  assert.equal((await env.message({ type: 'credentialClaim' }, ethSender)).allowed, true);
  assert.equal((await env.message({ type: 'credentialClaim' }, ethSender)).allowed, false);
  env.data.autoSubmit = false;
  assert.equal((await env.message({ type: 'ethContext' }, ethSender)).allowed, false);
});

test('helper closes only after signed-in Moodle confirmation and notifies existing tabs', async () => {
  const env = background();
  await env.message({ type: 'recover' });
  assert.equal(env.calls.removed.length, 0);
  await env.message({ type: 'status', state: 'signed-in' }, {
    id: 'test-extension', tab: { id: 20, cookieStoreId: 'firefox-default' }, frameId: 0, url: origin + '/my/'
  });
  assert.deepEqual(env.calls.removed, [20]);
  assert.equal(env.calls.tabs.filter(t => t.message?.type === 'session-restored').length, 2);
  assert.equal(Object.keys(env.session.recoveries).length, 0);
});

test('helper completion does not wait for refresh messages that report through the same queue', async () => {
  const env = background();
  await env.message({ type: 'recover' });
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  env.browser.tabs.sendMessage = () => pending;
  const completion = env.message({ type: 'status', state: 'signed-in' }, {
    id: 'test-extension', tab: { id: 20, cookieStoreId: 'firefox-default' }, frameId: 0, url: origin + '/my/'
  });
  await tick();
  try { assert.deepEqual(env.calls.removed, [20]); }
  finally { release(); }
  await completion;
});

async function ethPage({ autofilled = true, filled = true, allowed = true, wrongAction = false } = {}) {
  const prefix = 'com.siemens.dxa.applications.web.authn.challenging.';
  const { document, window } = parseHTML(`<html><body><form id="dataForm"><input name="${prefix}username"><input name="${prefix}response" type="password"><button type="submit">Login</button></form></body></html>`);
  const form = document.querySelector('form');
  Object.defineProperty(form, 'method', { value: 'post' });
  Object.defineProperty(form, 'action', { value: wrongAction ? 'https://example.org/' : 'https://access.ethz.ch/idpauthapp/' });
  form.checkValidity = () => true;
  for (const input of form.querySelectorAll('input')) {
    input.value = filled ? 'test-only-placeholder' : '';
    input.matches = selector => selector === ':autofill' && autofilled;
  }
  let clicks = 0;
  form.querySelector('button').click = () => { clicks++; };
  const messages = [];
  const intervals = new Map();
  const timeouts = new Map();
  const browser = { runtime: { async sendMessage(message) {
    messages.push(message);
    return { allowed };
  } } };
  vm.runInNewContext(fs.readFileSync('extension/eth-login.js', 'utf8'), {
    document, window, URL, browser, location: { href: ethSender.url },
    setInterval(fn) { const id = intervals.size + 1; intervals.set(id, fn); return id; },
    clearInterval(id) { intervals.delete(id); },
    setTimeout(fn, delay) { timeouts.set(delay, fn); return delay; },
    clearTimeout(id) { timeouts.delete(id); }
  });
  await tick();
  return { get clicks() { return clicks; }, messages, intervals, timeouts, document };
}

test('autofilled ETH credentials submit once, with no credentials in extension messages', async () => {
  const env = await ethPage();
  assert.equal(env.clicks, 1);
  assert.equal(env.intervals.size, 0);
  assert.deepEqual(env.messages.map(m => m.type), ['ethContext', 'credentialClaim']);
  assert.equal(JSON.stringify(env.messages).includes('test-only-placeholder'), false);
});

test('manually typed or empty fields are never automatically submitted', async () => {
  for (const options of [{ autofilled: false }, { filled: false }, { wrongAction: true }, { allowed: false }]) {
    const env = await ethPage(options);
    assert.equal(env.clicks, 0);
    assert.equal(env.messages.some(m => m.type === 'credentialClaim'), false);
  }
});

test('missing autofill asks for attention after two seconds instead of silently stalling', async () => {
  const env = await ethPage({ filled: false });
  await env.timeouts.get(2000)();
  await tick();
  assert.equal(env.messages.at(-1).type, 'loginNeedsAttention');
});
