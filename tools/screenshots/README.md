Screenshots
===========

`shoot.sh` makes every screenshot in the main README from the current source
tree, with real ssh traffic and nothing taken from the desktop it runs on.

```
tools/screenshots/shoot.sh              # into dist/screenshots/
tools/screenshots/shoot.sh out/ --install   # and copy into .github/screenshots/
```

It takes about two minutes. Logs of every step are kept in `<outdir>/work/`.

Requirements
------------

Linux with GNOME Shell 46 and the Ubuntu dock and appindicator extensions
(Ubuntu 24.04 desktop), plus `xvfb`, `openssh-server` (only the `sshd`
binary, no running service is needed), `alacritty`, ImageMagick (`convert`)
and `npm install` done in the repository. The script lists what is missing.

What it does
------------

Every run builds a throwaway world in `$TMPDIR`: an `ssh-agent` with two keys
(`laptop`, `work-yubikey`), three `sshd` on 127.0.0.1 (`web01` and `db01` named
in an ssh config, a third one only in a hashed `known_hosts`), and the app with
its own settings. A history of approved and denied logins is played through
the proxy, including one through a jump host and one unbound, then two
requests are left pending.

1. App pages, `scene.js pages`, in Xvfb: Electron's DevTools port drives the
   menu and the theme button and captures the page. Paths under the temporary
   directory are blurred.
2. Desktop, `scene.js desktop`, twice (light, then the system dark scheme):
   `gnome-session.sh` starts a headless GNOME Shell (`--headless --mode=ubuntu
   --virtual-monitor 1600x1000`) on a private D-Bus bus with its own HOME,
   then the app runs on its Wayland display. The shell's own Screenshot and
   Eval D-Bus methods take the notification, the dock badge, the opened tray
   menu and the `ssh-add -l` terminal.
3. ImageMagick crops the tray menu and the dock icon.

Things that are not obvious
---------------------------

- GNOME Shell refuses `Eval` and screenshots from other processes. The
  `shotunsafe@local` extension, installed only into the throwaway HOME, turns
  on the shell's unsafe mode a few seconds after start.
- D-Bus activated services (the portal frontend) do not inherit the script's
  environment: `dbus-update-activation-environment` passes `XDG_CURRENT_DESKTOP`
  and the XDG dirs, and `xdg-desktop-portal-gnome` is started by hand.
  Without it Electron cannot read the system colour scheme and stays light.
- The desktop entry must exist before the shell starts, or the notification
  shows the app name with a generic icon and the dock does not group the window.
- On Wayland the main window never gets `ready-to-show`, so it is opened
  through the main process inspector, as the tray's `show` item would.
- `gnome-terminal-server` does not start in this session; alacritty does, with
  `ipc_socket=false` because the runtime directory path is too long for its
  socket.
- The tray crop and the dock icon position assume the 1600x1000 virtual monitor
  and the default Ubuntu dock favourites.
