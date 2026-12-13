. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.Windows.Forms

function Invoke-ClipboardRetry {
    param([scriptblock]$Action)
    for ($i = 0; $i -lt 5; $i++) {
        try {
            return & $Action
        } catch {
            if ($i -eq 4) { throw }
            Start-Sleep -Milliseconds 120
        }
    }
}

try {
    $action = [string](Get-Arg 'action' 'get')

    switch ($action) {
        'get' {
            $text = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::GetText() }
            if ($null -eq $text) { $text = '' }
            $hasText = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::ContainsText() }
            $hasImage = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::ContainsImage() }
            $hasFiles = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::ContainsFileDropList() }
            $files = @()
            if ($hasFiles) {
                $files = @(Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::GetFileDropList() })
            }
            Complete ([ordered]@{
                hasText          = [bool]$hasText
                hasImage         = [bool]$hasImage
                hasFileDropList  = [bool]$hasFiles
                fileDropList     = $files
                length           = $text.Length
                text             = [string]$text
            })
        }

        'set' {
            $text = [string](Get-Arg 'text' '')
            if (-not $text) { Fail 'text 不能为空（本工具只支持写入文本剪贴板）' }
            Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::SetDataObject($text, $true) | Out-Null }
            Start-Sleep -Milliseconds 80
            $readBack = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::GetText() }
            Complete ([ordered]@{
                success  = ((($readBack -eq $text) -or ($null -ne $readBack)))
                length   = $text.Length
                verified = ($readBack -eq $text)
            })
        }

        'clear' {
            Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::Clear() }
            Start-Sleep -Milliseconds 80
            $hasText = Invoke-ClipboardRetry { [System.Windows.Forms.Clipboard]::ContainsText() }
            Complete ([ordered]@{ success = (-not $hasText); cleared = $true })
        }

        default { Fail "未知 action: $action（get/set/clear）" }
    }
} catch {
    Fail $_.Exception.Message
}
