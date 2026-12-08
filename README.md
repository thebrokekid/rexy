# 🦕 EyePlus

A small, deliberately silly desktop companion that looks after your eyes while you work.

Built for dry eyes: a dinosaur pokes in from the edge of your screen every few minutes to
remind you to **blink** and **sit up straight**, and every 15 minutes a stricter one makes you
**look away** from the screen for 30 seconds. There is also a red dragon who sits on your top
edge and counts down **focus sessions**.

Runs entirely on your machine. No account, no server, no telemetry — settings and stats live in
a single JSON file in your Windows user profile.

---

## What it actually does

### 1. The blink & posture dino — every 5 minutes
A dinosaur peeks in from a corner for 6 seconds with a speech bubble, then slides away by
itself. It alternates between blink cues (*"Blink! Three big slow ones."*) and posture cues
(*"Sit up! Shoulders back."*, *"Unclench your jaw. Yes, really."*).

The window is **click-through** — it cannot block a button, and there is nothing to dismiss.
Ignoring it costs you nothing, which is the whole reason it is still tolerable in month three.

### 2. The look-away break — every 15 minutes
A break is offered after 15 minutes of *active* time. Cues never collide with a break, so a
normal cycle runs:

```
5 min ── cue      10 min ── cue      15 min ── BREAK      (cycle resets)
```

If you ignore it, it gets more insistent:

| Strikes | What happens |
| --- | --- |
| 0 | Corner dino with a sign — `Okay!` / `5 more min` |
| 1 | Big centre dino, larger, with a chime |
| 2+ | Full-screen takeover, 30s countdown, skip needs a 2-second hold |

Completing any break resets you to zero.

**What counts as ignoring it:**

| You do | Result |
| --- | --- |
| `Space` or click **Okay!** | Break starts → strikes reset |
| Click **5 more min** | Snooze (two free in a row, then it is a strike) |
| `Esc` or click **✕** | Strike |
| Nothing for 20s, while typing | Strike |
| Nothing for 20s, because you walked away | **Not** a strike |

That last row matters. When a nudge expires the app checks your real idle time — if you were
not at the keyboard, you did not ignore anything.

### 3. Focus sessions — 15 minutes to 6 hours
Pick a length and a red dragon appears on your top edge with a live countdown, click-through so
it never blocks your browser tabs. Hover it to extend or stop.

Blink cues and look-away breaks **keep running** during a session — a six-hour block is exactly
when your eyes need them — but escalation is capped, so a takeover can never interrupt deep work.

---

### 4. Rexy's eye (optional, off by default)
Uses a PS3 Eye to notice leaning in, a dropped jaw, low shoulders and too little blinking.
The camera needs the [PS3 Eye Windows Camera](https://github.com/Bassquake/PS3Eye-Windows-Camera-Enhanced)
driver, which makes it an ordinary webcam that Meet and Rexy can share. Everything runs on this machine with MediaPipe; no
picture is saved or sent. Turn it on, and calibrate, under **Rexy's eye** in the app.

---

## The three things that stop it being annoying

1. **It will not interrupt a screenshare.** Before any escalation it asks Windows
   (`SHQueryUserNotificationState`, the same signal Focus Assist uses) whether you are
   presenting, on a call, or in a fullscreen app. If the check fails, it fails *safe* and
   refuses to take over a screen it is unsure about.
2. **Walking away counts as a break.** Timers pause when you are idle, and time away longer
   than a break resets the cycle. Coming back from lunch never lands you in a takeover.
3. **Work hours and a panic pause.** Nothing fires outside your set hours, and the tray menu
   pauses everything for 15/30/60 minutes or until restart.

---

## Setting up a PC with the PS3 Eye

1. Plug the PS3 Eye straight into the PC (no hub).
2. Put `EyePlus Setup 1.1.0.exe` (from this repository's Releases) in the repository folder.
3. Run `powershell -ExecutionPolicy Bypass -File install\install.ps1` and say Yes to the one admin prompt.

That installs Rexy, the bundled PS3 Eye driver (`vendor/bassquake`, checksum-pinned), firewall rules
that keep both off the network (`install/secure.ps1`) and makes the PS3 Eye the default microphone.
In Google Meet pick **PS3 Eye Camera** under Settings > Video. Meet and Rexy can use it at the same time.

**Webcam and mic only, no Rexy:** add `-NoRexy` (`install\install.ps1 -NoRexy`). Step 2 is then not needed.

## Privacy

- Rexy blocks every web request; all its pages, the font and the AI models are local files.
- The camera page may use the camera (video only), nothing else: no microphone, no network.
- Frames are analysed in memory and dropped. Nothing is saved or sent.
- The PS3 Eye driver has no network code; the firewall rules block it and Rexy regardless.
- Google Meet sends your video when you are in a call, because that is its job.

## Installing it (what you actually want)

Double-click **`dist/EyePlus Setup 1.1.0.exe`**.

It installs per-user in a couple of seconds — no admin prompt, no Node, nothing to configure.
EyePlus then lives in your **system tray** (the dino icon by the clock). There is no browser,
no server and no link: it is a native Windows app, which is what lets it draw over your other
windows and start with the machine.

- **Left-click the tray icon** → opens the control room (Today / Focus / Timings / Reminders)
- **Right-click the tray icon** → take a break now, start a focus session, pause, or quit
- **Closing the window does not quit it.** It keeps working from the tray. Quit properly from
  the tray menu.

### Turning startup on and off

Two independent switches, either is enough:

1. **In the app** — `Reminders → Start with Windows`. Flip it any time.
2. **In Windows** — `Ctrl+Shift+Esc` → **Startup apps** tab → find **EyePlus** → Enable/Disable.

The app registers itself under the plain name `EyePlus`, so it is easy to find in that list. When
Windows launches it at login it starts **silently into the tray** — no window is thrown at you
while you are still logging in.

### Footprint

Measured on the packaged build, sitting in the tray doing nothing:

| | working set | private bytes | processes | idle CPU |
|---|---|---|---|---|
| before tuning | 323 MB | 137 MB | 4 | — |
| **shipped** | **150 MB** | **54 MB** | **3** | **~0%** |

Three things got it there: hardware acceleration is disabled (a tray utility drawing small SVGs
does not need a GPU process), the control window is destroyed on close rather than parked
hidden, and hidden windows are left throttled. The peek window is built on first use, so
starting with Windows costs nothing until the first cue is due.

### Uninstalling

Settings → Apps → Installed apps → EyePlus → Uninstall. Your settings file at
`%APPDATA%\eyeplus\eyeplus.json` is left behind; delete it if you want a clean slate.

---

## Running from source instead

```bash
npm install
npm start
```

Dev mode deliberately **never** registers itself at startup (the login item is guarded behind
`app.isPackaged`), so running the source cannot leave a stray entry pointing at `electron.exe`.

### Tests

```bash
npm test
```

The scheduling, escalation, settings and focus logic are pure functions driven by an injected
clock, so the whole policy is tested in milliseconds rather than real minutes.

### Building an installer for teammates

```bash
npm run dist
```

Produces a per-user NSIS installer in `dist/` — no admin rights, no Node required on their
machine. Send them the `.exe`; it installs in a couple of seconds and adds itself to startup.

### Previewing a window without launching Electron

```bash
node scripts/dev-server.js
```

Then open `http://localhost:5178/frame?src=/src/renderer/toast/index.html%3Fmock=1&w=600&h=330`.
`?mock=1` injects a fake `window.eyeplus` bridge, and `/frame` renders the page in an iframe of
exactly the real window's size — browsers will not emulate a viewport smaller than themselves,
so this is the only faithful way to see a 300x108 overlay. Fire events by hand with
`window.fire('nudge:show', {...})`.

### Regenerating the icons

```bash
node scripts/make-icons.js
```

The dino icon is drawn with signed-distance fields and written out by a hand-rolled PNG/ICO
encoder, so the project needs no image libraries or native build tools.

---

## How it is put together

```
src/
  main/
    core/            ← pure logic, no Electron, fully unit-tested
      timer-engine.js    the 5/10/15 cadence, idle credit, snooze
      escalation.js      the strike ladder and every refusal-to-escalate rule
      cues.js            what the dino says, shuffled so it never feels stale
      settings.js        defaults, clamping, work-hours maths
      focus-session.js   15 min – 6 h countdown
    main.js          ← orchestration, tray, IPC, global keys
    window-manager.js  ← every window shape and where it sits
    presence-guard.js  ← "is it rude to interrupt right now?"
    store.js           ← settings + stats on disk
  renderer/
    shared/          theme.css (the design system) and dino.js (the animal)
    peek/            the ambient blink & posture dino
    toast/           break nudge, levels 1 and 2
    takeover/        the full-screen look-away
    dragon/          the focus countdown pill
    control/         the main app window
```

The dinosaur is inline SVG. Every silhouette shape is drawn twice — once with a very fat ink
stroke, then again filled on top — which fuses the overlapping ellipses into one clean
die-cut outline instead of a pile of separate blobs.
