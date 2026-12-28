$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class PanelCapture {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect {public int x, y, right, bottom;}
    [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out Rect r);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hwnd,IntPtr hdc,uint flags);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd,out Rect r);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'@
[void][PanelCapture]::SetProcessDPIAware()

Set-Location desktop/release/publish
New-Item -ItemType Directory -Name shots | Out-Null
function Save-Panel([string]$name) {
    $app = Start-Process -FilePath .\Any2Cursor-Windows-x64.exe -PassThru
    try {
        for($i=0;$i -lt 80;$i++) {
            Start-Sleep -Milliseconds 150
            $app.Refresh()
            if($app.HasExited){ throw "Failed to start $($app.ExitCode)" }
            $hwnd = $app.MainWindowHandle
            if($hwnd -ne 0){break}
        }
        if(!$hwnd){throw 'Main window missing'}
        $cl = New-Object PanelCapture+Rect
        $fr = New-Object PanelCapture+Rect
        [void][PanelCapture]::GetClientRect($hwnd,[ref]$cl)
        [void][PanelCapture]::GetWindowRect($hwnd,[ref]$fr)
        # Match the default client area available to AppKit on the hosted Mac.
        [void][PanelCapture]::SetWindowPos($hwnd, [IntPtr]::Zero,0,0,968 + $fr.right - $fr.x - $cl.right,653 + $fr.bottom - $fr.y - $cl.bottom,0)
        Start-Sleep -Seconds 2
        [void][PanelCapture]::GetClientRect($hwnd,[ref]$cl)
        $bmp = New-Object Drawing.Bitmap $cl.right, $cl.bottom
        $g = [Drawing.Graphics]::FromImage($bmp)
        $dc = $g.GetHdc()
        $ok = [PanelCapture]::PrintWindow($hwnd,$dc,3)
        $g.ReleaseHdc($dc)
        if(!$ok){throw 'PrintWindow failed'}
        $bmp.Save((Join-Path $pwd "shots/$name.png"),[Drawing.Imaging.ImageFormat]::Png)
        $g.Dispose()
        $bmp.Dispose()
        $processes = @(Get-Process -Name Any2Cursor-Windows-x64)
        if ($name -eq 'settings' -and $processes.Count -ne 2){throw 'Mouse worker is missing'}
    } finally {
        if(!$app.HasExited){ $app.Kill(); $app.WaitForExit() }
    }
}
Save-Panel 'welcome'
python "$PSScriptRoot/profile.py"
if ($LASTEXITCODE){throw 'Could not stage the work'}
Save-Panel 'settings'
# The watchdog must exit even if its parent process was abruptly terminated.
Start-Sleep -Seconds 2
if (Get-Process -Name Any2Cursor-Windows-x64 -ErrorAction SilentlyContinue){throw 'Orphaned mouse worker'}
