# SSHAgentSecureProxy
Secure SSH Agent proxy for Linux and MacOS desktop environment.

![build](https://github.com/macskas/SSHAgentSecureProxy/actions/workflows/node.js.yml/badge.svg)

Description
-----------
If you are using ssh agent + agent forwarding (`ssh -A`, `ForwardAgent yes`, jump hosts) to access servers, your ssh agent socket might be exposed to other superusers: root on any of those servers can use your forwarded agent to log in wherever your key works. This tools helps you secure your ssh-agent on a linux/macos desktop: every sign request needs your approval, from a notification, the tray or a hotkey.

Website: https://macskas.github.io/SSHAgentSecureProxy/

First I started using yubikey with ssh key, but the tooling on linux is just not there. If you are managing multiple servers using jump servers and loops it was just a pain. You dont know if the connection is stuck cos of the yubikey or its a real connection timeout. Yubikey(or any smartcard) + ssh is just not flexible atm.

### features:
- Mask keys in ssh-add -l output. (optional, recommended)
- Replaces your current running ssh agent (optional, can be changed in settings, recommended. Restores your original ssh-agent on exit.)
- Lock ssh agent based on idle time
- Desktop notifications with rate limiting. Requests that arrive together, for example from parallel ssh sessions, are reported in a single popup.
- The tray icon shows how many sign requests are still waiting, the count is in the tray menu as well.
- Shows which server a sign request is for, and the jump hosts in front of it with a forwarded agent (needs OpenSSH 8.9+). The host key is named from known_hosts, hashed entries are matched against the hosts in your ssh config.
- hotkeys. (Only listens for keypresses while something is pending. default: F3 accepts the newest sign request, press it again to walk the rest of the queue, Ctrl+Shift+F3 accepts every pending sign request)
- optional bypass for X seconds after a single manual approve
- manual bypass, block all ssh-agent request
- autoupdate from github

See [CHANGELOG.md](CHANGELOG.md) for what changed between releases.
Licensed under the [ISC license](LICENSE).

How to start?
-----------
### binary (appimage, dmg)
- Just download the latest appImage/dmg and run it. Should work on any linux/macos machine. The binary is built by github workflow. 
- Autoupdate supported.
- The dmg is ad-hoc signed, not notarized: on first start macOS refuses to open it, allow it in System Settings, Privacy & Security, "Open Anyway" (or `xattr -dr com.apple.quarantine /Applications/SSHAgentSecureUI.app`).
- The AppImage writes `~/.local/share/applications/ssh-agent-secure-ui.desktop` for itself and keeps its `Exec` pointing at the AppImage, also after an update renames the file. GNOME needs it for notifications, and the Wayland hotkeys need it too. Turn it off with the `desktop.create_entry` setting.

### npm (if you already have npm, nodejs, etc installed it might be faster)
- Install nodejs (20 or newer), npm.
- Checkout git repo
- npm install
- npm run compile-templates
- npm start


Buttons on the notification
-----------
Where the notification server supports actions (GNOME, KDE, most Linux desktops) the sign request popup carries Approve, Approve all and Deny buttons; on GNOME they show on the expanded banner (the arrow, or hover). Approve and Deny decide only the requests that popup is about, a merged popup says how many ("Approve 3"), Approve all decides everything pending. A popup closes once its requests are decided elsewhere. Popups dropped by the popup limit (`notification.popup_limit_count`) have no buttons, decide those on the dashboard, in the tray or with the hotkeys. Turn the buttons off with `notification.actions`.

The tray menu has "approve all (N)" and "deny all (N)" under `show` while requests are pending. They decide the requests the menu showed; with many parallel logins the menu is rebuilt at most every 400 ms (2 s during a steady stream), and requests that arrive after an approve are covered by the auto-approve window (`controls.autoapprove_seconds`). "tmp: bypass (custom…)" asks for any length from 1 second to a day, next to the fixed ones from `dashboard.accept_seconds`.

Server names in notifications
-----------
With OpenSSH 8.9 or newer the proxy knows the host key of the server a sign request is for. The notification and the pending list show a name for it only when `~/.ssh/known_hosts` gives one; otherwise the `SHA256:` fingerprint goes to the log, the same one `ssh -v` prints as "Server host key".

Ubuntu and Debian turn on `HashKnownHosts yes`, so most entries look like `|1|salt|hash ...` and the name cannot be read back. The proxy then tries the `Host` and `HostName` values of `~/.ssh/config` (and the files it includes) against each hashed entry, so a server you reach through a config entry still gets its name. A server you reach by an address that is not in the config stays a fingerprint.

To get names for those:

- Add the server to `~/.ssh/config`:
  ```
  Host db01
      HostName 10.1.2.3
  ```
- Or keep new entries readable. In `~/.ssh/config`:
  ```
  Host *
      HashKnownHosts no
  ```
  or for one connection: `ssh -o HashKnownHosts=no root@10.1.2.3`. This only affects entries written from now on, and anyone who can read the file sees where you log in.
- To replace an existing hashed entry, remove it and connect again:
  ```
  ssh-keygen -F 10.1.2.3            # is there an entry?
  ssh-keygen -R 10.1.2.3            # remove it (a copy is kept in known_hosts.old)
  ssh-keygen -R '[10.1.2.3]:2222'   # a server on another port
  ssh -o HashKnownHosts=no root@10.1.2.3
  ```
  Remove both the name and the address if you have used both: with `CheckHostIP` the address gets an entry of its own.

Hotkeys on Wayland
-----------
On a Wayland session the hotkeys are bound through the xdg GlobalShortcuts portal directly, not through Electron, because Electron gives F-keys and keys without Ctrl or Alt the same portal id, so `F3` and `Ctrl+Shift+F3` overwrite each other ([electron/electron#52223](https://github.com/electron/electron/issues/52223)). X11 and macOS keep using Electron.

- The desktop asks you to confirm the shortcuts the first time a sign request is waiting. The keys set in the app are only offered as a default: what you pick in that dialog, or later in the desktop settings, is what counts.
- The portal recognises the app by its `.desktop` file, so start it from a desktop entry (for example an AppImage integrated into the menu), not from a terminal.
- `controls.hotkey_backend` in `~/.config/SSHAuthorizationAgent/default.json` overrides the choice: `auto` (default), `electron` or `portal`. It is read at startup, and the log tells which one is in use and why.

How to debug?
-----------
```
# export APP_ENV="dev"
# npm start
```

Screenshots
-----------
A sign request on GNOME (Ubuntu 24.04): the notification names the server, the
dock and the tray icon show the number of pending requests.

| Light | Dark |
|---|---|
| ![Notification, dock badge and dashboard](.github/screenshots/notification-with-ui.png) | ![Notification, dock badge and dashboard, dark](.github/screenshots/notification-with-ui-dark.png) |
| ![Tray menu with the pending requests](.github/screenshots/tray-menu-open.png) ![Custom temporary bypass](.github/screenshots/bypass-prompt.png) | ![Tray menu with the pending requests, dark](.github/screenshots/tray-menu-open-dark.png) ![Custom temporary bypass, dark](.github/screenshots/bypass-prompt-dark.png) |
| ![Dock badge](.github/screenshots/dock-badge.png) | ![Dock badge, dark](.github/screenshots/dock-badge-dark.png) |

On macOS (Apple silicon, the ad-hoc signed app on a GitHub runner): the dock
and the menu bar icon show the pending count, the custom bypass window, dark theme.

| Pending request | Custom bypass | Dark |
|---|---|---|
| ![macOS: pending request, dock and menu bar badge](.github/screenshots/macos-pending.png) | ![macOS: custom temporary bypass](.github/screenshots/macos-bypass-prompt.png) | ![macOS: dark theme](.github/screenshots/macos-dark.png) |

Masked key names: `ssh-add -l` through the proxy lists `key-0`, `key-1` instead of the real key comments.

![ssh-add -l with masked key names](.github/screenshots/ssh-add-list-masked-keys.png "ssh-add -l with masked key names")

The window follows the system colour scheme; the theme button in the menu bar switches between system, light and dark.

| | Light | Dark |
|---|---|---|
| Dashboard | ![Dashboard](.github/screenshots/menu-dashboard.png) | ![Dashboard, dark](.github/screenshots/menu-dashboard-dark.png) |
| Stats | ![Stats](.github/screenshots/menu-stats.png) | ![Stats, dark](.github/screenshots/menu-stats-dark.png) |
| Logs | ![Logs](.github/screenshots/menu-logs.png) | ![Logs, dark](.github/screenshots/menu-logs-dark.png) |
| Settings | ![Settings](.github/screenshots/menu-settings.png) | ![Settings, dark](.github/screenshots/menu-settings-dark.png) |
| About | ![About](.github/screenshots/menu-about.png) | ![About, dark](.github/screenshots/menu-about-dark.png) |

The screenshots are made by `tools/screenshots/shoot.sh`, see [its README](tools/screenshots/README.md). The macOS ones come from the `macos-smoke` artifact of the [macOS smoke test](.github/workflows/macos-smoke.yml) (`tools/macos-smoke/smoke.js`).
