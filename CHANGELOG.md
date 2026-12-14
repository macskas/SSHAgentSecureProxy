# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html).

Entries before 1.0.4 were reconstructed from the git history and the release
tags, so they describe what changed rather than what was written down at the
time.

## [Unreleased]

### Added

- Project website on GitHub Pages, served from `docs/`
  (https://macskas.github.io/SSHAgentSecureProxy/), with a sitemap for the
  search engines. The images in it are smaller copies of the README
  screenshots. `docs/` is left out of the packaged app.

## [1.0.14] - 2026-12-05

### Changed

- The macOS build is ad-hoc signed (`identity: "-"`, no hardened runtime).
  Since Electron 42 (this app since 1.0.4) macOS notifications go through
  `UNUserNotificationCenter`, which refused the unsigned app with
  "UNErrorDomain error 1", so no popup showed on macOS. The ad-hoc signed app
  gets its notifications into the Notification Center (checked by the smoke
  test with `Notification.getHistory()`); the GitHub runner draws no banner,
  so the banner itself is not seen there. If macOS still refuses, the window
  opens instead as before.
  A downloaded ad-hoc app still needs "Open Anyway" once, it is not notarized.

### Added

- macOS smoke test workflow (`.github/workflows/macos-smoke.yml`), separate
  from the release: runs the app from the source checkout and the ad-hoc
  signed packaged app on a macOS runner, checks the window, dock activate,
  masked `ssh-add -l`, a signature through the approval queue, the custom
  bypass window and the dark theme, and uploads screenshots.
- macOS screenshots in the README.

## [1.0.13] - 2026-12-04

### Added

- Approve, Approve all and Deny buttons on the sign request popup, where the
  notification server supports actions (GNOME shows them on the expanded
  banner). Approve and Deny decide exactly the requests the popup is about
  ("Approve 3" on a merged popup), Approve all decides everything pending.
  A popup closes itself once its requests are decided elsewhere, so no stale
  button is left. The `notification.actions` setting turns the buttons off.
- "approve all (N)" and "deny all (N)" in the tray menu, under `show`, while
  requests are pending. They decide the requests the menu showed, not ones
  that arrived after it was built. No per-request entries: with thirty
  parallel logins a list would only be noise.
- "tmp: bypass (custom…)" in the tray menu opens a small window that takes any
  bypass length from 1 to 86400 seconds; the choice is logged.

### Fixed

- A button could decide a different request than the one it showed: request
  ids were per connection, and ssh retrying with its next key on the same
  connection replaced the pending entry under the same id. Every sign request
  now gets its own id, and the notification buttons, the tray menu and the
  dashboard decide only the exact request they were built for. A manual
  decision about a request that is gone no longer counts in the stats or opens
  the auto-approve window. A merged popup leaves out requests that were
  decided while it was waiting.
- The username, the service name and the signature algorithm come straight
  from the sign request and were shown as they came, so a crafted username
  like `deploy, host: prod.example` read like a verified server name, and a
  newline could push fields out of view. Control and direction characters are
  removed, values are cut at 64 characters, and anything beyond plain
  `[A-Za-z0-9._@+-]` is shown quoted, in the popup, the log and the dashboard.
- macOS: the tray `show` item called `restore()`, which only un-minimizes, so a
  closed (hidden) window could not be brought back. `show` and a second launch
  now show and focus the window, and clicking the dock icon does too.
- macOS: unsigned builds cannot post notifications, and the failure was
  silent. The first failure is logged and the window opens for each new sign
  request instead.
- A hand-edited, unknown `ui.theme` value made the start fail before the
  window opened; it now falls back to the system theme.
- Pressing Enter several times in the custom bypass window applied and logged
  the bypass more than once.
- macOS: the custom bypass window takes the focus from the app in front, so it
  does not open behind it when started from the menu bar.
- `run.sh` is no longer packed into the app.

### Changed

- The tray menu is rebuilt at most every 400 ms while the pending requests
  change, and at least every 2 s during a steady stream, instead of on every
  request.

## [1.0.12] - 2026-12-04

### Added

- Stats: sign requests by server. Approved and denied ssh sign requests are
  counted per server host key and listed with the name from known_hosts, or the
  host key fingerprint in a smaller monospace font when the name is unknown.
  Requests without a host key (clients older than OpenSSH 8.9) share one
  "unknown server" row; non-ssh signatures are not counted.
- Dark mode. The window follows the system colour scheme by default; the
  theme button in the menu bar cycles system, light and dark, and the choice is
  kept in the `ui.theme` setting (`nativeTheme.themeSource`).

### Changed

- Logs: smaller font, the date and level columns no longer wrap, and long
  messages break anywhere instead of widening the table. Decisions are coloured
  (approved green, denied and blocked red), warn and error levels too, host key
  fingerprints are set in a smaller monospace font, and the field names and the
  OpenSSH version estimate are dimmed, with LEGACY in red.

## [1.0.11] - 2026-12-04

### Added

- The pending count on the dock icon. `app.setBadgeCount()` emits the
  `com.canonical.Unity.LauncherEntry` signal for
  `application://ssh-agent-secure-ui.desktop`, which the Ubuntu Dock draws on
  the icon of the matching desktop entry; on macOS it is the dock badge.

### Fixed

- The dock showed a generic gear for the app window on GNOME (22.04) since the
  desktop entry exists. The window is matched to the entry by its `WM_CLASS`,
  and GNOME then takes the entry's icon instead of the window's own; the entry
  named a themed icon (`Icon=ssh-agent-secure-ui`) in an icon directory the
  shell had not loaded. The entry now points `Icon=` at the absolute path of
  the installed PNG, carries `StartupWMClass=ssh-agent-secure-ui`, and existing
  entries are rewritten on the next start. The main window also gets the icon
  set explicitly.

## [1.0.10] - 2026-12-04

### Added

- Automatic decisions are logged like manual ones, with the reason: bypass
  mode, a temporary bypass, the auto-approve window after a manual approval, or
  the same data approved (15 s) or denied (5 s) moments before. They used to
  leave no log line, only a count on the stats page.

## [1.0.9] - 2026-12-04

### Added

- The AppImage keeps a desktop entry at
  `~/.local/share/applications/ssh-agent-secure-ui.desktop` (honouring
  `XDG_DATA_HOME`) with its icon under `~/.local/share/icons`. Electron sends
  every notification with the hint `desktop-entry: ssh-agent-secure-ui`, and
  GNOME (seen on 22.04) did not update the notifications of an app without a
  matching entry; the `.deb` installed one, the AppImage did not. The Wayland
  hotkey portal identifies the app by the same entry. `Exec` is checked at
  every start and rewritten when the AppImage has moved, which happens on every
  update while the file name carries the version. An entry the app did not
  write is left alone, and `desktop.create_entry` turns it off. No root,
  D-Bus reload or executable bit is needed: GNOME watches the directory.

- A rough OpenSSH version range for both ends of a sign request, in the
  approve/deny log lines only. The agent never sees a version string, so it is
  inferred: key types and signature algorithms set a minimum (ECDSA 5.7,
  Ed25519 6.5, `rsa-sha2` 7.2, `sk-` keys 8.2, a session bind or a host-bound
  request 8.9), a missing bind caps the client below 8.9 or marks it as not
  OpenSSH, and legacy algorithms are marked `LEGACY`: a SHA-1 `ssh-rsa`
  signature (from a client that binds, the server offers no `rsa-sha2`, so it
  is older than 7.2) and DSA (off by default since 7.0, gone in 10.0).

### Changed

- The notification and the pending list name the server only when known_hosts
  gives it a name, and leave unnamed jump hosts out; a bare `SHA256:`
  fingerprint is no longer shown there. The log line still has it, once:
  `host: db01 (SHA256:...)`, or just the fingerprint when there is no name,
  instead of the fingerprint twice.

### Fixed

- `npm test` sometimes lost the last results of a test file and still reported
  success: about one run in twenty locally, and once in CI. `--test-force-exit`
  ends each test process as soon as its tests are done, which could cut off
  results that were still on their way to the runner. The flag is gone. It was
  there because the idle check interval and the timers that expire remembered
  decisions and auto-approve kept the process alive; they are `unref()`ed now,
  which changes nothing in the app, where Electron keeps running anyway.

## [1.0.8] - 2026-12-04

### Added

- The server a sign request is for, in the notification, in a new column of the
  pending list (with the full host key fingerprints on hover) and in the
  approve/deny log lines. OpenSSH 8.9+ binds every agent connection to the
  server's host key (`session-bind@openssh.com`) before it asks for a
  signature, and a host-bound userauth request carries the host key itself.
  The proxy reads both, matches a sign request to its bind by session id, and
  only trusts binds the agent accepted, since the agent checks the server's
  signature over the session id. With a forwarded agent the jump hosts show up
  in front of the target ("db01 via jump01"), as long as the ssh on the jump
  host is 8.9+ as well.
- The host key is named from `known_hosts`. Hashed entries cannot be read back,
  so they are matched against the `Host`, `HostName` and `Port` values of
  `~/.ssh/config` and the files it includes; a server reached by an address
  that is not in the config is shown by its `SHA256:` fingerprint, the same one
  `ssh -v` prints as "Server host key".
- `SSH_AGENTC_EXTENSION` and `SSH_AGENT_EXTENSION_FAILURE` on the stats page.
- Tests for all of this, including one against two throwaway `sshd` instances
  on localhost that checks a direct connection, an unbound signature, a
  forwarded agent behind a jump host and a forged bind (skipped where `sshd`
  is not installed or does not start).

### Fixed

- Sign requests to OpenSSH 8.9+ servers were reported as "non-ssh" without a
  username. When the agent is bound to the host key (`session-bind@openssh.com`,
  "bound agent to hostkey" in `ssh -v`), ssh signs with the
  `publickey-hostbound-v00@openssh.com` method instead of `publickey`, and only
  `publickey` was recognised. It only happened with servers that offer the
  host-bound method, which is why some connections showed the user and others
  did not.

## [1.0.7] - 2026-12-04

### Added

- dbus-native for the portal calls: pure JavaScript, its only dependency is
  xml2js.
- Tests for the backend choice, the accelerator to portal trigger conversion,
  and the portal client against a fake portal on a private `dbus-daemon`
  (skipped where `dbus-daemon` is not installed).

### Fixed

- On Wayland only one of the two hotkeys worked. Electron binds global
  shortcuts through the xdg GlobalShortcuts portal there and names each one
  after `Command::AcceleratorToString()`, which returns an empty string for
  F-keys and for keys without Ctrl or Alt, so the default `F3` and
  `Ctrl+Shift+F3` got the same id and the second replaced the first
  (electron/electron#52223). On a Wayland session the app now talks to the
  portal itself over D-Bus, with its own ids (`approve_last`, `approve_all`),
  and offers the configured keys as the preferred triggers. As before, the
  shortcuts are only bound while a sign request is waiting: a portal session is
  opened for the first pending request and closed when the queue is empty. A
  cancelled confirmation dialog is not shown again until the keys change or
  the app restarts. X11, XWayland (`--ozone-platform=x11`) and macOS keep the
  Electron path, and so will a Wayland session once
  `PORTAL_SHORTCUTS_FIXED_IN` in `app/hotkeys/hotkeyBackend.js` names the first
  Electron release with the fix. Without a GlobalShortcuts portal the app falls
  back to Electron. `controls.hotkey_backend` (`auto`, `electron`, `portal`) in
  the settings file overrides the choice.

## [1.0.6] - 2026-12-04

### Fixed

- The about page and the tray menu show the version from `package.json`. They
  read it from a built-in setting that was still 1.0.4, so 1.0.5 reported
  itself as 1.0.4. The updater was not affected; it always used the real
  version.

## [1.0.5] - 2026-12-04

### Added

- Tests on the built-in `node:test` runner, no new dependencies: `npm test`.
  Unit tests cover message framing, the size cap, sign request decoding and
  key comment masking in `lSSHBuffer`, and the approval rules in
  `pendingRequests` (remembered decisions, auto-approve, bypass). An
  integration test puts the proxy in front of a throwaway `ssh-agent` and
  drives it with `ssh-add` and `ssh-keygen -Y sign`, so a sign request is shown
  to wait for approval and to come back with a valid signature. CI runs the
  tests before building a release.

### Changed

- Electron 42 to 45. The tray problem that kept 43 out was fixed upstream in
  43.4.1 and 44.0.0 (electron/electron#52951): the StatusNotifierItem now
  registers under its unique bus name and answers property reads on both the
  `org.kde` and the `org.freedesktop` interface. None of the breaking changes
  of 43 to 45 touch the APIs this app uses.
- electron-builder 26.15 to 26.18, electron-updater 6.8.9 to 6.8.11,
  handlebars 4.7.9 to 4.7.10, strftime 0.10.1 to 0.10.3. The precompiled
  templates come out byte-identical with the new handlebars.

### Fixed

- A hotkey that another application already holds is reported instead of being
  treated as registered. The app used to ignore the result of the grab, so the
  key silently did nothing and the request stayed in the list forever. Each new
  pending request retries the grab, so it starts working as soon as the other
  application lets the key go.
- The original agent socket is put back when the proxy gets SIGTERM, SIGINT or
  SIGHUP (`kill`, Ctrl+C in a terminal, systemd stop). It was only restored
  from `before-quit`, which a signal never reaches, so `SSH_AUTH_SOCK` was left
  pointing at a dead socket and ssh failed with "Connection refused" until the
  next start. Quitting now restores the socket synchronously instead of after
  the asynchronous server close, and only the instance that took over the
  socket restores it, so a second instance that quits at once leaves the
  running one alone. After `kill -9` the next start still recovers the socket
  as before.
- The proxy socket is moved onto the agent path before the server reports
  itself as started. It used to report first, which left a moment in which the
  agent path did not exist at all.
- Setting `agent.remote_path` to a socket that does not exist yet gives the
  intended "remote socket does not exist yet" warning; the check threw instead.
- The idle lock is lifted when `lock.idle_seconds` is set to 0 while it is
  active. A limit of 0 returned before the unlock branch, so SSH stayed blocked
  until the app was restarted.

### Security

- Electron 42 no longer receives security fixes; only the three newest major
  versions (43, 44, 45) are supported.
- handlebars 4.7.10 fixes three JavaScript injection advisories, and the
  lockfile picks up fixed js-yaml, cross-spawn, undici, fast-uri, @xmldom/xmldom
  and brace-expansion. What `npm audit` still reports (tar, minimatch) sits in
  electron-builder's build-time tree and is only fixed in the 27 alpha.

## [1.0.4] - 2026-08-13

### Added

- Pending sign-request count on the tray icon, in the tray menu and in the tray
  tooltip. GNOME ignores tooltips, so the menu carries the number there as well.
  The icon shows a digit up to nine and a plus above that, because two
  characters are not readable at a 22px tray size. There is no way to ask the
  panel how large it renders the icon (`tray.getBounds()` returns zeros on
  Linux), so `tray.pending_count_on_icon` turns the number off and falls back to
  the plain red dot if it comes out unreadable somewhere. The icons are generated
  from `agent-icon-default.png` by `.resources/make-pending-icons.sh`.
- Key type column in the public key table (RSA, ECDSA, ED25519, DSA, the `sk-`
  security key variants and certificates).
- A one line explanation for every agent message on the stats page, with the
  opcode number and the direction it travels. The page lists what actually
  happened and keeps the message types that were never seen behind a
  collapsible list, instead of showing all of them as zero rows.
  `SSH2_MSG_USERAUTH_REQUEST` is gone from that list: it is a transport message
  number that appears inside the blob to be signed, never an agent message.
- `notification.coalesce_ms` setting, 50 ms by default. While sign requests keep
  arriving the popup is held back, and the burst is reported in a single popup
  (capped at 2 s in total), so the popup limit no longer hides everything after
  the first request of a parallel batch.
- The about page now explains why a manual update check does nothing in an
  unpacked build instead of failing silently.
- A runtime table on the about page: version and whether this is a packaged
  build, the agent socket clients are talking to and the upstream agent behind
  it, the user and uid the proxy runs as, the platform, the electron, chromium
  and node versions, the settings file path, and the project link and license.
- A summary above the message table on the stats page: uptime, client
  connections open now, at peak and in total, how many sign requests were
  approved by hand versus automatically and how many were denied, and how many
  messages were refused because of block mode or a malformed frame.
- A log entry when the popup limit drops a notification. Dropped popups used to
  leave no trace, which is what made a merged burst look like a single request.

### Changed

- Electron 21 to 42, electron-builder 23 to 26, electron-updater 5 to 6.
  Electron 43 is deliberately skipped: it registers its tray icon under a
  well-known bus name and answers property reads with an error, which makes the
  GNOME appindicator extension reject the icon.
- `npm start` runs electron with `--no-sandbox`, because `chrome-sandbox` needs
  `root:4755` and a user-level `npm install` cannot set that.
- CI builds on Node 24 with `actions/checkout@v7` and `actions/setup-node@v7`,
  and `package-lock.json` is tracked so the build can rely on `npm ci`.
- Releases are cut by hand from the Actions tab. Pushing to main used to publish
  a release on every commit, which meant re-publishing over the existing release
  whenever the version was not bumped.
- The release job declares `contents: write`, which publishing needs, runs the
  two platforms independently so one failure no longer cancels the other, and
  takes a concurrency lock so two runs cannot publish at once.
- The dmg is built on `macos-latest`, which is arm64, so it is an Apple silicon
  build. Intel Macs are not covered by it.
- Agent responses are kept in request order within a connection. The protocol
  carries no request ids, so a client matches the nth response to the nth
  request by order alone. The gate is per connection, so a request waiting for
  approval never holds up another session.
- Key size is reported for every key type, not only for RSA, and the RSA size no
  longer assumes the modulus always carries a leading zero byte.
- Agent messages are counted once in the statistics instead of twice, and the
  internal agent probe no longer contributes to the counters.
- Three message type constants regained the `CONST` prefix they lost at some
  point (`SSH_AGENTC_ADD_RSA_ID_CONSTRAINED`, `SSH2_AGENTC_ADD_ID_CONSTRAINED`,
  `SSH_AGENTC_ADD_SMARTCARD_KEY_CONSTRAINED`). The numbers were always correct.
- The LICENSE file holds the ISC license, which is what `package.json` declared
  all along. It used to contain GPLv3, so the two contradicted each other.

### Fixed

- A malformed agent message stopped every javascript callback in the main
  process. Five bytes were enough: the window and the tray stayed up while the
  proxy answered nothing, and the original agent socket was not restored on
  exit. An unreachable agent socket had the same effect at startup, which is
  what happened whenever the original ssh-agent was no longer running.
- Message framing. A request split across two writes was forwarded to the agent
  truncated, and two requests batched into a single write were never parsed at
  all.
- The approve hotkey stopped working after the first press while requests were
  still queued. It walks the queue now, one request per press, and the binding
  still disappears once the queue is empty.
- The tray kept showing the bypass icon after approving one request of a
  parallel batch, hiding the requests that were still waiting.
- The dashboard list of pending requests now refreshes after a hotkey approval,
  not only when the queue becomes empty.
- A missing agent socket is reported with the actual reason. It used to surface
  as a failure to read the settings file while no proxy was started at all.
- `mode: block` is no longer lifted silently when an earlier temporary bypass
  expires, and picking the same bypass duration again extends the window instead
  of doing nothing.
- Starting the server twice no longer unlinks the live listening socket.
- A client that disconnects while its request is pending is no longer recorded
  as a denial, which used to refuse an identical retry without asking.
- The proxy answers `SSH_AGENT_FAILURE` when the agent closes the connection
  without replying, instead of leaving the client waiting.
- The timeout for half-received messages fires again. It stopped working after
  the first message on a connection, and it can no longer interrupt a request
  that is waiting for the user to approve it.
- Logs are suppressed unless `APP_ENV` is `dev`. Any other value used to leave
  them enabled.
- The documented setup command in the README (`npm run compile-templates`).

### Security

- The declared size of an incoming agent message is capped at 256 KiB. It was
  taken from the wire unchecked, so a single client could make the proxy
  allocate and copy buffers for an arbitrary length.
- Dependency updates close 26 advisories reported by `npm audit`, including a
  cross-origin redirect in electron-updater that leaked the `Authorization`
  header and an uncontrolled search path in AppImage builds.
- Removed `webPreferences` options that Electron no longer honors
  (`worldSafeExecuteJavaScript`, `enableRemoteModule`, `nativeWindowOpen`).

## [1.0.3] - 2023-01-30

### Changed

- Electron 14 to 21, electron-builder 23.0 to 23.6, electron-updater 4.3 to 5.3
  and console-stamp 3.0 to 3.1. Electron releases newer than 21 did not show the
  tray icon at the time, so 21 was as far as the upgrade could go.

## [1.0.2] - 2023-01-28

### Fixed

- The connection to the original ssh-agent is re-established when the agent has
  dropped it while a sign request was waiting for approval. Approving a request
  after that timeout used to fail.

### Changed

- macOS builds are published unsigned (`mac.identity: null`), so the workflow can
  produce a dmg without a signing certificate.

## [1.0.1] - 2022-08-12

### Fixed

- Sign requests are recognised for any userauth service, not only for
  `ssh-connection`. The service name used to be compared against that one fixed
  string, so every other service was reported as a non-ssh request without a
  username. The service name is part of the notification now.
- The about page reacted to an available update again. The renderer listened for
  `update-availble`, which the updater never emits.

## [1.0.0] - 2021-10-17

### Added

- First release. An ssh-agent proxy that asks for approval per sign request,
  masks key comments in `ssh-add -l`, locks on idle time, shows rate limited
  desktop notifications, approves the last or all pending requests from a global
  hotkey, offers a temporary bypass after a manual approve as well as manual
  bypass and block modes, keeps statistics and logs, and updates itself from
  GitHub releases.
- macOS support, with dock and tray icons and a dmg build target.

### Changed

- Socket override and key comment masking are enabled by default.

[Unreleased]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.14...HEAD
[1.0.14]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.13...v1.0.14
[1.0.13]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.12...v1.0.13
[1.0.12]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.11...v1.0.12
[1.0.11]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.10...v1.0.11
[1.0.10]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.9...v1.0.10
[1.0.9]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.8...v1.0.9
[1.0.8]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.7...v1.0.8
[1.0.7]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.6...v1.0.7
[1.0.6]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.5...v1.0.6
[1.0.5]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.4...v1.0.5
[1.0.4]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.3...v1.0.4
[1.0.3]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/macskas/SSHAgentSecureProxy/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/macskas/SSHAgentSecureProxy/releases/tag/v1.0.0
