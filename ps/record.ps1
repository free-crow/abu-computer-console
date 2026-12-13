. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms

function Get-CaptureRect {
    param([string]$Mode)
    switch ($Mode) {
        'full' {
            $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
            return @{ X = $b.X; Y = $b.Y; Width = $b.Width; Height = $b.Height; Method = 'CopyFromScreen(VirtualScreen)' }
        }
        'region' {
            $x = Get-IntArg 'x' 0
            $y = Get-IntArg 'y' 0
            $w = Get-IntArg 'width' 0
            $h = Get-IntArg 'height' 0
            if ($w -le 0 -or $h -le 0) { Fail 'width 和 height 必须大于 0' }
            if ($w -gt 10000 -or $h -gt 10000) { Fail '区域过大（最大 10000x10000）' }
            if ([Math]::Abs($x) -gt 50000 -or [Math]::Abs($y) -gt 50000) { Fail '坐标超出范围' }
            return @{ X = $x; Y = $y; Width = $w; Height = $h; Method = 'CopyFromScreen' }
        }
        'window' {
            $target = Get-SingleWindow -Handle ([string](Get-Arg 'handle' '')) -Title ([string](Get-Arg 'title' '')) -ProcessId (Get-IntArg 'pid' 0)
            if ($target.Minimized) { Fail "窗口已最小化（handle=$($target.Handle)），无法录制" }
            if ($target.Width -le 0 -or $target.Height -le 0) { Fail '窗口尺寸无效' }
            if ($target.Width -gt 20000 -or $target.Height -gt 20000) { Fail '窗口尺寸过大，拒绝录制' }
            return @{ X = $target.X; Y = $target.Y; Width = $target.Width; Height = $target.Height; Method = 'PrintWindow'; Window = $target }
        }
        default { Fail "未知 mode: $Mode（full/window/region）" }
    }
}

try {
    $mode = [string](Get-Arg 'mode' 'region')
    $dir = [string](Get-Arg 'dir' '')
    if (-not $dir) { Fail 'dir 不能为空' }
    $dir = [System.IO.Path]::GetFullPath($dir)

    $durationMs = Get-IntArg 'durationMs' 3000
    if ($durationMs -lt 200) { $durationMs = 200 }
    if ($durationMs -gt 60000) { $durationMs = 60000 }
    $fps = Get-IntArg 'fps' 5
    if ($fps -lt 1) { $fps = 1 }
    if ($fps -gt 15) { $fps = 15 }
    $maxFrames = Get-IntArg 'maxFrames' 300
    if ($maxFrames -lt 1) { $maxFrames = 1 }
    if ($maxFrames -gt 900) { $maxFrames = 900 }

    if (Test-Path -LiteralPath $dir) {
        if (-not (Test-Path -LiteralPath $dir -PathType Container)) { Fail "dir 不是目录: $dir" }
        $existing = @(Get-ChildItem -LiteralPath $dir -Filter 'frame-*.png' -ErrorAction SilentlyContinue)
        if ($existing.Count -gt 0) { Fail "目录中已有帧文件，请换一个空目录: $dir" }
    } else {
        New-Item -ItemType Directory -Force -Path $dir | Out-Null
    }

    $rect = Get-CaptureRect $mode
    $desired = [int][math]::Ceiling($durationMs / 1000.0 * $fps)
    if ($desired -lt 1) { $desired = 1 }
    if ($desired -gt $maxFrames) { $desired = $maxFrames }

    $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
    $frameCount = 0
    $bytes = [long]0
    $firstFrame = ''
    $lastFrame = ''
    $methods = @{}
    $windowHandle = 0
    if ($rect.ContainsKey('Window')) { $windowHandle = [long]$rect.Window.Handle }

    for ($i = 0; $i -lt $desired; $i++) {
        $targetMs = [int]($i * 1000.0 / $fps)
        $wait = $targetMs - [int]$stopwatch.ElapsedMilliseconds
        if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }

        $bitmap = New-Object System.Drawing.Bitmap($rect.Width, $rect.Height)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        $method = $rect.Method
        try {
            if ($mode -eq 'window') {
                $hdc = $graphics.GetHdc()
                try {
                    $ok = [Abu.Win32]::PrintWindow([System.IntPtr]$windowHandle, $hdc, 2)
                } finally {
                    $graphics.ReleaseHdc($hdc)
                }
                if (-not $ok) {
                    $method = 'CopyFromScreen(fallback)'
                    $graphics.CopyFromScreen($rect.X, $rect.Y, 0, 0, (New-Object System.Drawing.Size($rect.Width, $rect.Height)))
                }
            } else {
                $graphics.CopyFromScreen($rect.X, $rect.Y, 0, 0, (New-Object System.Drawing.Size($rect.Width, $rect.Height)))
            }

            $framePath = Join-Path $dir ('frame-{0:D4}.png' -f ($i + 1))
            $bitmap.Save($framePath, [System.Drawing.Imaging.ImageFormat]::Png)
            $frameCount++
            if (-not $firstFrame) { $firstFrame = $framePath }
            $lastFrame = $framePath
            $bytes += (Get-Item -LiteralPath $framePath).Length
            if (-not $methods.ContainsKey($method)) { $methods[$method] = 0 }
            $methods[$method]++
        } finally {
            $graphics.Dispose()
            $bitmap.Dispose()
        }
    }

    $stopwatch.Stop()
    $actualMs = [int]$stopwatch.ElapsedMilliseconds
    $effectiveFps = 0.0
    if ($actualMs -gt 0) { $effectiveFps = [math]::Round($frameCount * 1000.0 / $actualMs, 2) }

    $manifest = [ordered]@{
        format           = 'png-frame-sequence'
        directory        = $dir
        mode             = $mode
        width            = [int]$rect.Width
        height           = [int]$rect.Height
        requestedFps     = $fps
        requestedMs      = $durationMs
        frameCount       = $frameCount
        actualMs         = $actualMs
        effectiveFps     = $effectiveFps
        firstFrame       = $firstFrame
        lastFrame        = $lastFrame
        bytes            = $bytes
        methods          = $methods
        videoEncoded     = $false
        note             = '仅保存 PNG 帧序列；本机未安装 ffmpeg，未实现 MP4/GIF 视频编码。可用其他工具自行合成视频。'
        createdAt        = (Get-Date).ToString('o')
    }
    $manifestPath = Join-Path $dir 'manifest.json'
    [System.IO.File]::WriteAllText($manifestPath, (ConvertTo-Json -InputObject $manifest -Depth 8 -Compress), (New-Object System.Text.UTF8Encoding($false)))

    Complete ([ordered]@{
        directory        = $dir
        manifest         = $manifestPath
        mode             = $mode
        width            = [int]$rect.Width
        height           = [int]$rect.Height
        frameCount       = $frameCount
        requestedFps     = $fps
        requestedMs      = $durationMs
        actualMs         = $actualMs
        effectiveFps     = $effectiveFps
        firstFrame       = $firstFrame
        lastFrame        = $lastFrame
        bytes            = $bytes
        methods          = $methods
        format           = 'png-frame-sequence'
        videoEncoded     = $false
        note             = 'PNG 帧序列；未实现视频编码（本机无 ffmpeg）。'
    })
} catch {
    Fail $_.Exception.Message
}
