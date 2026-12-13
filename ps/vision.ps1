. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.Drawing
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()

try {
    $action = [string](Get-Arg 'action' '')

    switch ($action) {
        'pixelColor' {
            $x = Get-IntArg 'x' 0
            $y = Get-IntArg 'y' 0
            Assert-Coord $x 'x'
            Assert-Coord $y 'y'
            $bmp = New-Object System.Drawing.Bitmap 1,1
            $g = [System.Drawing.Graphics]::FromImage($bmp)
            $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size 1,1))
            $c = $bmp.GetPixel(0,0)
            $g.Dispose(); $bmp.Dispose()
            Complete ([ordered]@{
                x = $x; y = $y
                r = [int]$c.R; g = [int]$c.G; b = [int]$c.B; a = [int]$c.A
                hex = ('#{0:X2}{1:X2}{2:X2}' -f $c.R,$c.G,$c.B)
            })
        }

        'compare' {
            $a = [string](Get-Arg 'pathA' '')
            $b = [string](Get-Arg 'pathB' '')
            if (-not (Test-Path -LiteralPath $a)) { Fail "图片不存在: $a" }
            if (-not (Test-Path -LiteralPath $b)) { Fail "图片不存在: $b" }
            $imgA = [System.Drawing.Image]::FromFile($a)
            $imgB = [System.Drawing.Image]::FromFile($b)
            try {
                $w = [math]::Min($imgA.Width, $imgB.Width)
                $h = [math]::Min($imgA.Height, $imgB.Height)
                if ($w -lt 1 -or $h -lt 1) { Fail '图片尺寸无效' }
                $bmpA = New-Object System.Drawing.Bitmap $imgA
                $bmpB = New-Object System.Drawing.Bitmap $imgB
                try {
                    $sample = Get-IntArg 'sample' 80
                    if ($sample -lt 8) { $sample = 8 }
                    if ($sample -gt 200) { $sample = 200 }
                    $stepX = [math]::Max(1, [int][math]::Floor($w / $sample))
                    $stepY = [math]::Max(1, [int][math]::Floor($h / $sample))
                    $sum = 0.0
                    $n = 0
                    for ($y = 0; $y -lt $h; $y += $stepY) {
                        for ($x = 0; $x -lt $w; $x += $stepX) {
                            $ca = $bmpA.GetPixel($x,$y)
                            $cb = $bmpB.GetPixel($x,$y)
                            $sum += [math]::Abs($ca.R - $cb.R) + [math]::Abs($ca.G - $cb.G) + [math]::Abs($ca.B - $cb.B)
                            $n++
                        }
                    }
                    $mae = 0.0
                    if ($n -gt 0) { $mae = $sum / ($n * 3.0 * 255.0) }
                    $similarity = 1.0 - $mae
                    Complete ([ordered]@{
                        pathA = $a; pathB = $b
                        widthA = $imgA.Width; heightA = $imgA.Height
                        widthB = $imgB.Width; heightB = $imgB.Height
                        comparedWidth = $w; comparedHeight = $h
                        samples = $n
                        meanAbsDiff = [math]::Round($mae, 6)
                        similarity = [math]::Round($similarity, 6)
                        identicalDimensions = ($imgA.Width -eq $imgB.Width -and $imgA.Height -eq $imgB.Height)
                    })
                } finally { $bmpA.Dispose(); $bmpB.Dispose() }
            } finally { $imgA.Dispose(); $imgB.Dispose() }
        }

        default { Fail "未知 action: $action" }
    }
} catch {
    Fail $_.Exception.Message
}
