// Tiện ích Windows Desktop (WinSta0\Default) dùng chung cho Google Flow (port 9333) và Chrome Shopee (port 9335):
// mở Chrome trực tiếp trên màn hình thật qua Task Scheduler InteractiveToken, kích hoạt đẩy cửa sổ lên trước,
// và khôi phục vị trí về màn hình chính nếu bị đẩy ra toạ độ phụ.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const escapeXml = (s) =>
  String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const PRIMARY_WINDOW_BOUNDS = { left: 100, top: 60, width: 1320, height: 880 };

export function shouldRecenterBounds(bounds) {
  if (!bounds || typeof bounds.left !== 'number') return false;
  return bounds.left < 0 || bounds.left >= 1800 || (typeof bounds.top === 'number' && bounds.top < -50);
}

export const shouldRelaunchOnDesktop = (actResult) => actResult === 'not_on_default_desktop';

// Tìm PID tiến trình gốc Chrome/Edge đang mở theo --remote-debugging-port=<port>
export function findBrowserPidByPort(port) {
  if (process.platform !== 'win32' || !port) return null;
  try {
    const pNum = Number(port);
    const cmd = `$p = Get-CimInstance Win32_Process -Filter "Name='chrome.exe' OR Name='msedge.exe'" | Where-Object { $_.CommandLine -match '--remote-debugging-port=${pNum}' -and $_.CommandLine -notmatch '--type=' } | Select-Object -First 1; if ($p) { $p.ProcessId }`;
    const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { encoding: 'utf8', windowsHide: true, timeout: 5000 }).trim();
    const pid = Number(out);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

// Chạy lệnh trên desktop tương tác (WinSta0\Default) qua Task Scheduler InteractiveToken, đợi kết quả rồi tự dọn sạch.
export async function runInteractiveTask(command, argLine, { taskName = 'WebVideoDesktopTask', waitFile = null, timeoutMs = 4000 } = {}) {
  if (process.platform !== 'win32') return false;
  const uniqTask = `${taskName}_${process.pid}`;
  const xmlPath = path.join(os.tmpdir(), `wv-${taskName}-${process.pid}-${Date.now()}.xml`);
  const xml = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <Principals>
    <Principal id="Author">
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowStartOnDemand>true</AllowStartOnDemand>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>${escapeXml(command)}</Command>
      <Arguments>${escapeXml(argLine)}</Arguments>
    </Exec>
  </Actions>
</Task>`;
  try {
    fs.writeFileSync(xmlPath, Buffer.from(`\uFEFF${xml}`, 'utf16le'));
    execFileSync('schtasks', ['/create', '/tn', uniqTask, '/xml', xmlPath, '/f'], { stdio: 'ignore', windowsHide: true });
    execFileSync('schtasks', ['/run', '/tn', uniqTask], { stdio: 'ignore', windowsHide: true });
    if (waitFile) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && !fs.existsSync(waitFile)) await sleep(100);
      if (fs.existsSync(waitFile)) await sleep(80);
    } else {
      await sleep(500);
    }
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(xmlPath, { force: true });
    try { execFileSync('schtasks', ['/delete', '/tn', uniqTask, '/f'], { stdio: 'ignore', windowsHide: true }); } catch {}
  }
}

// Trên Windows, mở Chrome qua Task Scheduler (InteractiveToken) để cửa sổ hiện đúng trên Desktop tương tác WinSta0\Default
export async function launchVisibleViaTaskScheduler(exe, args, taskName = 'WebVideoChrome') {
  const argLine = args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '')}"` : a)).join(' ');
  return runInteractiveTask(exe, argLine, { taskName });
}

// Kích hoạt cửa sổ Chrome có PID cho trước ngay trên desktop tương tác (WinSta0\Default), không nháy CMD.
export async function activateWindowOnInteractiveDesktop(pid, taskName = 'WebVideoActivate') {
  if (process.platform !== 'win32' || !pid) return 'error';
  const stamp = `${process.pid}-${Date.now()}`;
  const psPath = path.join(os.tmpdir(), `wv-act-${stamp}.ps1`);
  const vbsPath = path.join(os.tmpdir(), `wv-act-${stamp}.vbs`);
  const outPath = path.join(os.tmpdir(), `wv-act-${stamp}.txt`);
  const escPs = (s) => String(s).replace(/'/g, "''");
  const psScript = `
$res = 'ERROR'
try {
  Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinAct {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  public static IntPtr FindTop(uint target) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (p == target && GetWindow(h, 4) == IntPtr.Zero && (IsWindowVisible(h) || IsIconic(h))) {
        found = h;
        return false;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
'@
  $hwnd = [WinAct]::FindTop(${Number(pid)})
  if ($hwnd -eq [IntPtr]::Zero) {
    $res = 'NOT_ON_DEFAULT_DESKTOP'
  } else {
    if ([WinAct]::IsIconic($hwnd)) { [WinAct]::ShowWindow($hwnd, 9) | Out-Null }
    [WinAct]::SwitchToThisWindow($hwnd, $true)
    [WinAct]::BringWindowToTop($hwnd) | Out-Null
    [WinAct]::SetForegroundWindow($hwnd) | Out-Null
    $res = "ACTIVATED:$hwnd"
  }
} catch {
  $res = 'ERROR'
}
Set-Content -Path '${escPs(outPath)}' -Value $res -Encoding ASCII
`;
  const vbsScript = `CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File ""${psPath.replace(/"/g, '""')}""", 0, True\r\n`;
  try {
    fs.writeFileSync(psPath, psScript, 'utf8');
    fs.writeFileSync(vbsPath, vbsScript, 'utf8');
    await runInteractiveTask('wscript.exe', `//B //Nologo "${vbsPath}"`, { taskName, waitFile: outPath, timeoutMs: 5000 });
    if (!fs.existsSync(outPath)) return 'error';
    const raw = fs.readFileSync(outPath, 'utf8').trim();
    if (raw.startsWith('ACTIVATED:')) return 'activated';
    if (raw === 'NOT_ON_DEFAULT_DESKTOP') return 'not_on_default_desktop';
    return 'error';
  } catch {
    return 'error';
  } finally {
    fs.rmSync(psPath, { force: true });
    fs.rmSync(vbsPath, { force: true });
    fs.rmSync(outPath, { force: true });
  }
}

// Đưa cửa sổ Chrome lên trước qua CDP (hỗ trợ đa nền tảng / dự phòng khi không có Win32)
export async function raiseWindowViaCdp(ctx, page) {
  let cur = null;
  if (ctx && page && typeof ctx.newCDPSession === 'function') {
    let cdp = null;
    try {
      cdp = await ctx.newCDPSession(page);
      const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
      cur = bounds?.windowState || 'normal';
      if (cur === 'minimized') {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      } else if (cur === 'normal' || cur === 'maximized') {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'minimized' } });
        await sleep(80);
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: cur } });
      }
    } catch {
    } finally {
      await cdp?.detach?.().catch(() => {});
    }
  }
  if (typeof page?.bringToFront === 'function') await page.bringToFront().catch(() => {});
  return { ok: true, previousState: cur };
}

export async function recenterIfOffPrimary(ctx, page) {
  if (!ctx || !page || typeof ctx.newCDPSession !== 'function') return;
  let cdp = null;
  try {
    cdp = await ctx.newCDPSession(page);
    const { windowId, bounds } = await cdp.send('Browser.getWindowForTarget');
    if (shouldRecenterBounds(bounds)) {
      if (bounds?.windowState && bounds.windowState !== 'normal') {
        await cdp.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } });
      }
      await cdp.send('Browser.setWindowBounds', { windowId, bounds: PRIMARY_WINDOW_BOUNDS });
    }
  } catch {
  } finally {
    await cdp?.detach?.().catch(() => {});
  }
}
