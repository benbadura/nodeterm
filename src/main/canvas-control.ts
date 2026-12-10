import { installNativeHelper } from '../core/native-helper-install'
// Installs the outbound canvas-control CLI (nodeterm.sh) under userData. A self-contained POSIX-sh
// CLI POSTs to the hook server's /control/* routes; it no-ops unless NODETERM_CANVAS_CONTROL is set.
//
// Discovery (the manage-nodeterm-canvas skill in each agent's skills dir) is NOT written here: it is
// the consent lifecycle's (`core/agent-integrations.ts`, issue #744), the one place that decides what
// nodeterm may write into user-owned agent configuration.
//
// The SSH counterpart is RemoteHooks.installCanvasControl. Both use the same machine-neutral body,
// but the LOCAL shim prepends the shared-Codex thread resolver with this machine's ownership-record
// path; a desktop path must never be baked into the remote copy.
import fs from 'fs'
import path from 'path'
import { app } from 'electron'
import { buildControlShimScript } from '../core/canvas-control-core'
import { codexThreadIdentityRoot } from '../core/codex-identity-proxy'
import { syncWindowsShLauncher, writeManagedHookFileAtomic } from '../core/agents/hooks/install-helper'

function dir(): string {
  return path.join(app.getPath('userData'), 'canvas-control')
}

/** The shim the canvas skill points at (a native PowerShell helper on Windows). */
export function canvasControlShimPath(): string {
  return path.join(dir(), process.platform === 'win32' ? 'nodeterm.ps1' : 'nodeterm.sh')
}

function writeCliFiles(): void {
  const d = dir()
  fs.mkdirSync(d, { recursive: true })
  // Temp + rename, never a truncating write: agents execute this file, and a shim caught half
  // written is a canvas call that exits 0 having done nothing.
  if (process.platform === 'win32') installNativeHelper(canvasControlShimPath(), ['control'])
  else writeManagedHookFileAtomic(canvasControlShimPath(), buildControlShimScript(codexThreadIdentityRoot()), undefined, 0o755)
  // Off Windows this removes a stray `nodeterm.cmd` launcher; on Windows this fork uses the native
  // PowerShell helper above instead of upstream's Git-Bash `.cmd` launcher.
  if (process.platform !== 'win32') syncWindowsShLauncher(d, 'nodeterm.sh')
  // Sweep the retired Electron-as-Node CLI off upgraders' disks — the shim no longer execs it,
  // so it would sit there forever pointing at a binary path that moves with every app update.
  try {
    fs.rmSync(path.join(d, 'canvas-control-cli.mjs'), { force: true })
  } catch {
    /* fail open */
  }
}

export function initCanvasControl(): void {
  try {
    writeCliFiles()
  } catch (e) {
    console.error('[canvas-control] setup failed', e)
  }
}
