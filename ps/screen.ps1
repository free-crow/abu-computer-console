. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

function Save-Bitmap {
    param($Bitmap, [string]$Path, [string]$Mode, [string]$Method)
    $dir = [System.IO.Path]::GetDirectoryName($Path)
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }
    $Bitmap.Save($Path, [System.Drawing.Imaging.ImageFormat]::Png)
    $bytes = (Get-Item -LiteralPath $Path).Length
    return [ordered]@{
        path   = $Path
        width  = [int]$Bitmap.Width
        height = [int]$Bitmap.Height
        bytes  = [long]$bytes
        mode   = $Mode
        method = $Method
    }
}


function Test-BitmapMostlyBlack {
    param([System.Drawing.Bitmap]$Bitmap)
    if ($null -eq $Bitmap -or $Bitmap.Width -lt 1 -or $Bitmap.Height -lt 1) { return $true }
    # 标题栏可能是正常的，只抽样客户区
    $y0 = [int][math]::Min($Bitmap.Height - 1, [math]::Max(32, [math]::Floor($Bitmap.Height * 0.08)))
    $stepX = [math]::Max(1, [int][math]::Floor($Bitmap.Width / 40))
    $stepY = [math]::Max(1, [int][math]::Floor(($Bitmap.Height - $y0) / 40))
    if ($y0 -ge $Bitmap.Height) { $y0 = 0 }
    $dark = 0
    $n = 0
    for ($y = $y0; $y -lt $Bitmap.Height; $y += $stepY) {
        for ($x = 0; $x -lt $Bitmap.Width; $x += $stepX) {
            $c = $Bitmap.GetPixel($x, $y)
            $n++
            if ($c.R -lt 16 -and $c.G -lt 16 -and $c.B -lt 16) { $dark++ }
        }
    }
    if ($n -eq 0) { return $true }
    return (($dark / [double]$n) -ge 0.92)
}

try {
    $mode = [string](Get-Arg 'mode' 'full')
    $outPath = [string](Get-Arg 'path' '')
    if (-not $outPath) { Fail 'path 不能为空' }
    $outPath = [System.IO.Path]::GetFullPath($outPath)

    switch ($mode) {
        'full' {
            $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
            $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
            } finally {
                $graphics.Dispose()
            }
            try {
                Complete (Save-Bitmap $bitmap $outPath 'full' 'CopyFromScreen(VirtualScreen)')
            } finally {
                $bitmap.Dispose()
            }
        }

        'window' {
            $target = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            if ($target.Minimized) {
                Fail "窗口已最小化（handle=$($target.Handle)），请先用 window_state 恢复后再截图"
            }
            $width = [int]$target.Width
            $height = [int]$target.Height
            if ($width -le 0 -or $height -le 0) { Fail '窗口尺寸无效，无法截图' }
            if ($width -gt 20000 -or $height -gt 20000) { Fail '窗口尺寸过大，拒绝截图' }

            $bitmap = New-Object System.Drawing.Bitmap($width, $height)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            $method = 'PrintWindow(PW_RENDERFULLCONTENT)'
            try {
                $ok = $false
                $hdc = $graphics.GetHdc()
                try {
                    $ok = [Abu.Win32]::PrintWindow([System.IntPtr][long]$target.Handle, $hdc, 2)
                } finally {
                    $graphics.ReleaseHdc($hdc)
                }
                $blank = -not $ok -or (Test-BitmapMostlyBlack $bitmap)
                if ($blank) {
                    # 部分窗口 PrintWindow 返回成功但客户区是黑图，再试默认标志，仍黑则用屏幕拷贝
                    $hdc = $graphics.GetHdc()
                    try {
                        $ok0 = [Abu.Win32]::PrintWindow([System.IntPtr][long]$target.Handle, $hdc, 0)
                    } finally {
                        $graphics.ReleaseHdc($hdc)
                    }
                    if ($ok0 -and -not (Test-BitmapMostlyBlack $bitmap)) {
                        $method = 'PrintWindow'
                    } else {
                        $method = 'CopyFromScreen(fallback-blank-printwindow)'
                        $graphics.CopyFromScreen($target.X, $target.Y, 0, 0, (New-Object System.Drawing.Size($width, $height)))
                    }
                }
            } finally {
                $graphics.Dispose()
            }
            try {
                $result = Save-Bitmap $bitmap $outPath 'window' $method
                $result.handle = [long]$target.Handle
                $result.title = [string]$target.Title
                Complete $result
            } finally {
                $bitmap.Dispose()
            }
        }

        'region' {
            $x = Get-IntArg 'x' 0
            $y = Get-IntArg 'y' 0
            $width = Get-IntArg 'width' 0
            $height = Get-IntArg 'height' 0
            if ($width -le 0 -or $height -le 0) { Fail 'width 和 height 必须大于 0' }
            if ($width -gt 10000 -or $height -gt 10000) { Fail '区域过大（最大 10000x10000）' }
            if ([Math]::Abs($x) -gt 50000 -or [Math]::Abs($y) -gt 50000) { Fail '坐标超出范围' }

            $bitmap = New-Object System.Drawing.Bitmap($width, $height)
            $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
            try {
                $graphics.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($width, $height)))
            } finally {
                $graphics.Dispose()
            }
            try {
                $result = Save-Bitmap $bitmap $outPath 'region' 'CopyFromScreen'
                $result.region = @{ x = $x; y = $y; width = $width; height = $height }
                Complete $result
            } finally {
                $bitmap.Dispose()
            }
        }

        default { Fail "未知 mode: $mode（full/window/region）" }
    }
} catch {
    Fail $_.Exception.Message
}
