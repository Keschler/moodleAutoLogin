# Privacy information

ETH Moodle Stay Logged In operates on `moodle-app2.let.ethz.ch` and the ETH password form under `access.ethz.ch/idpauthapp/`.

It checks whether Firefox has autofilled the ETH username and password fields and clicks ETH's existing login button. This causes ETH's own form to transmit those credentials directly to ETH over HTTPS. Credentials are not copied into extension messages, logs, or storage. The extension has no backend and sends no data to its author, analytics providers, or other third parties. MFA and other authentication interactions remain under ETH and Firefox's control.

The extension makes normal authenticated Moodle requests to refresh sessions. Firefox supplies cookies normally; the extension does not call the cookies API or read, export, modify, or save cookie values. The cookies permission is used to create helper tabs in the correct Firefox cookie store/container.

Local storage contains preferences, the last successful refresh timestamp, and temporary attempt timestamps keyed by browser tab ID. Browser-session storage contains helper-tab and prior-tab IDs plus timing information for recovery. Tab-related attempt records are removed when tabs close. No usernames, passwords, page contents, or browsing history are saved by the extension. Firefox's built-in password manager separately controls any saved credentials.

Disable automatic credential submission, startup login, or session refreshing in the popup, or pause the extension entirely. Logging out of Moodle pauses it. Remove the extension to remove its extension-managed storage; credentials saved in Firefox must be managed separately through Firefox's password manager.
