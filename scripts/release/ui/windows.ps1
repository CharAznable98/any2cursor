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
(New-Object System.Drawing.Text.InstalledFontCollection).Families | Where-Object { $_.Name -match "YaHei|Noto|SimSun" } | ForEach-Object {Write-Host $_.Name}
$app = Start-Process -FilePath .\Any2Cursor.exe -PassThru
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
    [void][PanelCapture]::SetWindowPos($hwnd, [IntPtr]::Zero,0,0,968 + $fr.right - $fr.x - $cl.right,704 + $fr.bottom - $fr.y - $cl.bottom,0)
    Start-Sleep -Milliseconds 1000
    [void][PanelCapture]::GetClientRect($hwnd,[ref]$cl)
    Write-Host "$($cl.right) x $($cl.bottom)"
    $bmp = New-Object Drawing.Bitmap $cl.right, $cl.bottom
    $g = [Drawing.Graphics]::FromImage($bmp)
    $dc=$g.GetHdc()
    $ok = [PanelCapture]::PrintWindow($hwnd,$dc,3)
    $g.ReleaseHdc($dc)
    if(!$ok){throw 'PrintWindow failed'}
    $bmp.Save((Join-Path $pwd 'windows.png'),[Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose()
    $bmp.Dispose()
} finally {
    if(!$app.HasExited){ $app.Kill() }
}
