'use strict';

const { execFile } = require('child_process');

/**
 * Asks Windows whether it is a decent moment to interrupt someone.
 *
 * SHQueryUserNotificationState is the exact signal Windows itself uses to
 * decide whether a toast is appropriate -- it knows about fullscreen apps,
 * Direct3D games, presentation mode and Focus Assist. Using it means we
 * inherit Windows' own judgement instead of inventing our own heuristics.
 *
 * Shelling out to PowerShell avoids a compiled native module, which would mean
 * teammates needing build tools. The probe runs a handful of times an hour, so
 * the ~100ms cost is irrelevant.
 */

const QUNS = {
  1: 'busy',        // NOT_PRESENT: locked or screensaver
  2: 'busy',        // BUSY: a fullscreen app is running
  3: 'busy',        // RUNNING_D3D_FULL_SCREEN
  4: 'presenting',  // PRESENTATION_MODE
  5: 'free',        // ACCEPTS_NOTIFICATIONS
  6: 'busy',        // QUIET_TIME / Focus Assist
  7: 'busy',        // APP: a fullscreen store app
};

const SCRIPT = [
  "Add-Type -Namespace EyePlus -Name Shell -MemberDefinition",
  "'[DllImport(\"shell32.dll\")] public static extern int SHQueryUserNotificationState(out int state);';",
  '$s = 0;',
  '[void][EyePlus.Shell]::SHQueryUserNotificationState([ref]$s);',
  'Write-Output $s',
].join(' ');

const CACHE_MS = 8_000;

class PresenceGuard {
  constructor({ enabled = true } = {}) {
    this.enabled = enabled;
    this.cached = 'free';
    this.cachedAt = 0;
    this.inFlight = null;
  }

  /** Resolves to 'free' | 'busy' | 'presenting' | 'unknown'. Never rejects. */
  async probe() {
    if (!this.enabled || process.platform !== 'win32') return 'free';

    const age = Date.now() - this.cachedAt;
    if (age < CACHE_MS) return this.cached;
    if (this.inFlight) return this.inFlight;

    this.inFlight = new Promise((resolve) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', SCRIPT],
        { timeout: 4000, windowsHide: true },
        (err, stdout) => {
          // A failed probe must never be read as "safe to take over the screen".
          const state = err ? 'unknown' : QUNS[parseInt(String(stdout).trim(), 10)] || 'unknown';
          this.cached = state;
          this.cachedAt = Date.now();
          this.inFlight = null;
          resolve(state);
        },
      );
    });
    return this.inFlight;
  }
}

module.exports = PresenceGuard;
