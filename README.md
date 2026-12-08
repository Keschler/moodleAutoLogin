# ETH Moodle Stay Logged In

Firefox extension for https://moodle-app2.let.ethz.ch, configured for **ETH Zürich**. Version 1.1 reconnects on browser startup and after detected session expiry, using credentials autofilled by Firefox.

## Set up once

1. Load the extension using the instructions below.
2. Sign in to Moodle normally. On the ETH login page at `https://access.ethz.ch/idpauthapp/`, enter your credentials and let **Firefox save your password** when prompted. The extension does not submit manually typed passwords.
3. Enable Firefox's **Autofill logins and passwords** setting (search Firefox Settings for “autofill”). Make sure you have one intended ETH account saved for that site. Multiple accounts may require selecting one.
4. Use the extension's **Open login & resume** button to test the next sign-in. When Firefox autofills the fields, the extension clicks ETH's normal login button immediately.
5. Sign and permanently install the extension for it to work on subsequent Firefox startups.

Firefox password instructions: https://support.mozilla.org/en-US/kb/autofill-logins-firefox

## What happens

- On **Firefox startup**, an inactive helper tab opens the Moodle login flow in your default container. It closes once Moodle confirms that you are signed in.
- The extension automatically chooses ETH Zürich in Moodle's organisation selector, using the site's existing form and hidden state.
- On ETH's exact username/password form, it waits for Firefox's native `:autofill` marker on both fields and clicks the site's login button. Password values are not copied into messages, logs, or storage. It does not submit passwords as you type.
- If autofill or another step needs attention, the helper becomes visible after about **two seconds**. Firefox can defer autofill until a tab is selected. Password-manager unlocks, MFA, multiple-account choices, and failed credentials can still require you. Turn off **Show the login tab if attention is needed** to keep helpers inactive; then select the tab yourself when necessary.
- Signed-in Moodle tabs request `/my/` every **five minutes** to reduce inactivity timeouts. Requests run inside each tab's own session.
- If a refresh detects expiry, one helper per Firefox container opens to reconnect. After success it closes and existing Moodle tabs resume refreshing, without reloading unsaved coursework. The existing page may need its own reload to update displayed account information.
- An inactive helper is still a normal browser tab. Total invisibility and a fixed completion time cannot be guaranteed.
- Logging out pauses the extension globally and closes its helper tabs. Resume using the toolbar. Pausing does not undo a login request already submitted to ETH.
- Loop protection allows two Moodle navigation/submission attempts and one automatic credential submission per tab in ten minutes. Automatic recovery is limited to one new helper per container per ten minutes after a failed/closed helper. The toolbar's explicit login button starts a fresh attempt.

All features are enabled by default and configurable in the toolbar popup. **Reconnect when Firefox starts** signs in even if you did not restore an existing Moodle tab. Firefox must be running; server-side session expiry cannot be disabled by this extension.

## Try it temporarily

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on…**.
3. Select `extension/manifest.json` from this project.
4. Reload existing Moodle tabs and finish the one-time password setup above.

Temporary add-ons disappear when Firefox closes, so use signing to test startup login across actual browser restarts. To update a temporarily loaded copy, click its **Reload** button in `about:debugging` and reload Moodle/ETH login tabs. For an already signed copy, submit 1.1.0 as a new version of the existing add-on, keeping the same extension ID.

## Sign for permanent installation

The package is `dist/eth_moodle_stay_logged_in-1.1.0.zip`. This ZIP is **unsigned**. No submission or signing has been performed on your behalf.

1. Sign into https://addons.mozilla.org/developers/ with your Mozilla account.
2. Choose **Submit a New Add-on** and the **On your own** distribution option. This requests an unlisted, self-distributed extension; it does not create a public store listing.
3. Upload the ZIP. If updating a previously signed copy, open that add-on's existing developer page and upload a new version instead.
4. Follow validation and submission prompts. The extension uses plain, readable JavaScript, with no generated/minified code, so it does **not require a separate source-code build submission**. No npm dependencies are bundled.
5. If asked for privacy information, use [PRIVACY.md](PRIVACY.md). You can paste the reviewer notes below into the submission.
6. Once Mozilla signs it, download the **signed `.xpi`** from the developer page.
7. Open Firefox `about:addons` → gear menu → **Install Add-on From File…** and select the signed `.xpi`. Accept the requested Moodle/ETH site access and authentication-information disclosure.
8. Save your ETH credentials in Firefox, enable autofill, and test a restart. Check that **Reconnect when Firefox starts** is enabled.

Mozilla may require review; signing does not necessarily complete immediately. You do not need to change `about:config` or disable Firefox's signature verification.

Official instructions: [submission](https://extensionworkshop.com/documentation/publish/submitting-an-add-on/), [signing](https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/).

Suggested reviewer notes:

> This extension automates the existing ETH Moodle Shibboleth sign-in flow for an ETH Zürich user. Testing authenticated behavior requires an ETH account; no account credentials are included. It chooses ETH Zürich on Moodle, then clicks the existing ETH login button only when Firefox has autofilled both exact username/password fields. It runs on access.ethz.ch only after a Moodle-initiated flow, with one automatic credential attempt per tab per ten minutes. It does not process MFA or consent. Startup and expiry recovery use an inactive tab, closed after signed-in Moodle confirmation. The cookies permission is used for cookieStoreId metadata when creating a matching container tab; the extension does not call the cookies API or read cookie values. Preferences and timestamps are stored locally; transient helper IDs use storage.session. No external analytics, extension backend, remote code, minification, or build step is used. Authentication-information transmission is declared because the extension triggers ETH's normal credential form submission to ETH itself.

## Permissions and privacy

- **Moodle host:** recognise sign-in state, select ETH Zürich, and refresh sessions.
- **ETH `/idpauthapp/` host:** submit the exact Firefox-autofilled ETH password form in a Moodle-initiated flow. MFA, consent, and password-reset forms are not submitted.
- **Cookies permission:** read a tab's container identifier and create recovery tabs in the same container. No cookie values are read, modified, exported, or persisted by extension code.
- **Storage:** preferences, refresh time, and per-tab attempt timestamps; transient recovery-tab IDs in session storage.
- **Alarms:** schedule five-minute refreshes even when tabs are inactive.
- **Authentication information disclosure:** the site's own login form sends your saved credentials to ETH. The extension has no backend and does not store or export credentials.

See [PRIVACY.md](PRIVACY.md). No runtime dependencies, remote scripts, or analytics.

## Development and verification

Requires Node.js 20+ and npm.

```sh
npm ci
npm test
npm run lint
npm run build
```

Tests cover same-origin refreshing, startup and expiry recovery, container matching, helper deduplication/closure, loop limits, pause/logout behavior, credential-flow scoping, native autofill, and manual-entry handling. The current ETH form was inspected anonymously; no real credentials were submitted during development.

Authenticated verification needs your account: save the password once, test automatic submission, check the popup's refresh time after five minutes, confirm logout pauses the extension, and test a restart after permanent installation. Background autofill and real ETH session renewal cannot be fully verified without your account.
