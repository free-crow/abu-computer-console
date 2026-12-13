. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -AssemblyName System.Drawing

function Normalize-CjkSpaces {
    param([string]$Text)
    if (-not $Text) { return '' }
    return [regex]::Replace($Text, '(?<=[一-鿿])\s+(?=[一-鿿])', '')
}

try {
    $inputPath = [string](Get-Arg 'path' '')
    if (-not $inputPath) { Fail 'path 不能为空' }
    $inputPath = [System.IO.Path]::GetFullPath($inputPath)
    if (-not (Test-Path -LiteralPath $inputPath -PathType Leaf)) {
        Fail "图片文件不存在: $inputPath"
    }

    $languageTag = [string](Get-Arg 'language' '')
    $includeWords = Get-BoolArg 'includeWords' $false
    $maxLines = Get-IntArg 'maxLines' 500
    if ($maxLines -lt 1) { $maxLines = 1 }
    if ($maxLines -gt 2000) { $maxLines = 2000 }

    $null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType = WindowsRuntime]
    $null = [Windows.Globalization.Language, Windows.Foundation, ContentType = WindowsRuntime]

    $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
        $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
    })[0]
    if (-not $asTaskGeneric) { Fail '当前 PowerShell 无法加载 WinRT 异步帮助方法（AsTask）' }

    function Await($WinRtTask, $ResultType) {
        $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
        $netTask = $asTask.Invoke($null, @($WinRtTask))
        $netTask.Wait(-1) | Out-Null
        return $netTask.Result
    }

    $maxDim = [Windows.Media.Ocr.OcrEngine]::MaxImageDimension
    $ocrPath = $inputPath
    $scaled = $false
    $scale = 1.0
    $image = [System.Drawing.Image]::FromFile($inputPath)
    try {
        $origWidth = [int]$image.Width
        $origHeight = [int]$image.Height
    } finally {
        $image.Dispose()
    }
    if ($origWidth -le 0 -or $origHeight -le 0) { Fail '图片尺寸无效' }

    $tempPath = $null
    if ($origWidth -gt $maxDim -or $origHeight -gt $maxDim) {
        $scale = [math]::Min($maxDim / [double]$origWidth, $maxDim / [double]$origHeight)
        $newWidth = [math]::Max(1, [int][math]::Floor($origWidth * $scale))
        $newHeight = [math]::Max(1, [int][math]::Floor($origHeight * $scale))
        $tempPath = [System.IO.Path]::Combine([System.IO.Path]::GetTempPath(), 'abu-ocr-' + [guid]::NewGuid().ToString('N') + '.png')
        $bitmap = New-Object System.Drawing.Bitmap($newWidth, $newHeight)
        $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
        try {
            $source = [System.Drawing.Image]::FromFile($inputPath)
            try {
                $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $graphics.DrawImage($source, 0, 0, $newWidth, $newHeight)
            } finally {
                $source.Dispose()
            }
            $bitmap.Save($tempPath, [System.Drawing.Imaging.ImageFormat]::Png)
        } finally {
            $graphics.Dispose()
            $bitmap.Dispose()
        }
        $ocrPath = $tempPath
        $scaled = $true
    }

    try {
        $available = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { [string]$_.LanguageTag })
        if ($languageTag) {
            try {
                $language = New-Object Windows.Globalization.Language($languageTag)
            } catch {
                Fail "OCR 语言标签无效: $languageTag"
            }
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
        } else {
            $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
            if ($null -eq $engine) {
                $tags = New-Object System.Collections.Generic.List[string]
                foreach ($pref in @('zh-Hans-CN', 'zh-CN', 'en-US')) { $tags.Add($pref) }
                foreach ($have in @($available)) {
                    if ($have) { $tags.Add([string]$have) }
                }
                foreach ($tag in $tags) {
                    if (-not $tag) { continue }
                    try {
                        $lang = New-Object Windows.Globalization.Language($tag)
                        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lang)
                    } catch { $engine = $null }
                    if ($null -ne $engine) { break }
                }
            }
        }
        if ($null -eq $engine) {
            Fail ('无法创建 OCR 引擎。已安装的 OCR 语言: ' + [string]::Join(', ', @($available)))
        }

        $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ocrPath)) ([Windows.Storage.StorageFile])
        $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        try {
            $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $software = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
            try {
                $software = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert(
                    $software,
                    [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
                    [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
                $ocrResult = Await ($engine.RecognizeAsync($software)) ([Windows.Media.Ocr.OcrResult])
            } finally {
                $software.Dispose()
            }
        } finally {
            $stream.Dispose()
        }

        $lines = @()
        $wordCount = 0
        $allText = @()
        $lineIndex = 0
        foreach ($line in $ocrResult.Lines) {
            $wordCount += @($line.Words).Count
            $lineText = Normalize-CjkSpaces ([string]$line.Text)
            if ($lineIndex -lt $maxLines) {
                $entry = [ordered]@{
                    index = $lineIndex
                    text  = $lineText
                }
                if ($includeWords) {
                    $words = @()
                    foreach ($word in $line.Words) {
                        $rect = $word.BoundingRect
                        $words += [ordered]@{
                            text = [string]$word.Text
                            x    = [int]$rect.X
                            y    = [int]$rect.Y
                            width  = [int]$rect.Width
                            height = [int]$rect.Height
                        }
                    }
                    $entry.words = $words
                }
                $lines += $entry
            }
            $allText += $lineText
            $lineIndex++
        }

        $fullText = Normalize-CjkSpaces ([string]$ocrResult.Text)
        $textTruncated = $false
        if ($fullText.Length -gt 50000) {
            $fullText = $fullText.Substring(0, 50000)
            $textTruncated = $true
        }

        Complete ([ordered]@{
            path              = $inputPath
            width             = $origWidth
            height            = $origHeight
            scaled            = $scaled
            scale             = [math]::Round($scale, 4)
            language          = [string]$engine.RecognizerLanguage.LanguageTag
            availableLanguages = $available
            text              = $fullText
            textTruncated     = $textTruncated
            lineCount         = $lineIndex
            returnedLines     = $lines.Count
            linesTruncated    = ($lineIndex -gt $lines.Count)
            wordCount         = $wordCount
            lines             = $lines
            includeWords      = $includeWords
            note              = '使用本机 Windows.Media.Ocr 识别；不联网，不调用云 OCR。手写体、艺术字或低分辨率图片可能识别失败。'
        })
    } finally {
        if ($tempPath -and (Test-Path -LiteralPath $tempPath)) {
            Remove-Item -LiteralPath $tempPath -Force -ErrorAction SilentlyContinue
        }
    }
} catch {
    Fail $_.Exception.Message
}
