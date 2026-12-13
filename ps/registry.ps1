. "$PSScriptRoot\common.ps1"

function Convert-RegistryData {
    param($Value, [string]$Kind)
    if ($null -eq $Value) { return $null }
    if ($Value -is [byte[]]) {
        if ($Value.Length -gt 512) {
            return @{ kind = 'binary'; hex = [System.BitConverter]::ToString($Value, 0, 512).Replace('-', ''); bytes = $Value.Length; truncated = $true }
        }
        return @{ kind = 'binary'; hex = [System.BitConverter]::ToString($Value).Replace('-', ''); bytes = $Value.Length; truncated = $false }
    }
    if ($Value -is [array]) {
        $items = @()
        $truncated = $false
        $i = 0
        foreach ($item in $Value) {
            if ($i -ge 50) { $truncated = $true; break }
            $s = [string]$item
            if ($s.Length -gt 1000) { $s = $s.Substring(0, 1000); $truncated = $true }
            $items += $s
            $i++
        }
        return @{ kind = $Kind; items = $items; count = $Value.Length; truncated = $truncated }
    }
    $text = [string]$Value
    if ($text.Length -gt 4000) { return @{ kind = $Kind; text = $text.Substring(0, 4000); truncated = $true } }
    return @{ kind = $Kind; text = $text; truncated = $false }
}

function Get-HiveKey {
    param([string]$Hive, [bool]$Writable)
    switch ($Hive.ToUpperInvariant()) {
        'HKCU' { return [Microsoft.Win32.Registry]::CurrentUser }
        'HKLM' { return [Microsoft.Win32.Registry]::LocalMachine }
        'HKCR' { return [Microsoft.Win32.Registry]::ClassesRoot }
        'HKU'  { return [Microsoft.Win32.Registry]::Users }
        'HKCC' { return [Microsoft.Win32.Registry]::CurrentConfig }
        default { Fail "不支持的注册表根键: $Hive（支持 HKCU/HKLM/HKCR/HKU/HKCC）" }
    }
}

function Assert-SubKeyPath {
    param([string]$Path, [bool]$AllowEmpty)
    if (-not $Path) {
        if ($AllowEmpty) { return '' }
        Fail 'path 不能为空'
    }
    if ($Path.Length -gt 512) { Fail 'path 过长（最多 512 字符）' }
    if ($Path -match '^[A-Za-z]:' -or $Path.StartsWith('\\')) { Fail 'path 必须是相对根键的子键路径，不能包含盘符或 UNC 前缀' }
    $trimmed = $Path.Trim('\')
    foreach ($seg in $trimmed.Split('\')) {
        if ($seg -eq '' -or $seg -eq '.' -or $seg -eq '..') { Fail 'path 包含非法路径段' }
    }
    return $trimmed
}

function Read-RegistryKey {
    $hive = [string](Get-Arg 'hive' 'HKCU')
    $path = Assert-SubKeyPath ([string](Get-Arg 'path' '')) $false
    $valueName = Get-Arg 'name' $null
    $maxValues = Get-IntArg 'maxValues' 200
    $maxSubKeys = Get-IntArg 'maxSubKeys' 200
    if ($maxValues -lt 1) { $maxValues = 1 }
    if ($maxValues -gt 1000) { $maxValues = 1000 }
    if ($maxSubKeys -lt 0) { $maxSubKeys = 0 }
    if ($maxSubKeys -gt 1000) { $maxSubKeys = 1000 }

    $root = Get-HiveKey $hive $false
    $key = $root.OpenSubKey($path, $false)
    if ($null -eq $key) { Fail "注册表键不存在: $hive\$path" }
    try {
        $names = @($key.GetValueNames())
        $subNames = @($key.GetSubKeyNames())

        if ($null -ne $valueName) {
            $target = [string]$valueName
            if ($target -notin $names) {
                Complete ([ordered]@{
                    hive = $hive; path = $path; name = $target; found = $false
                    note = '只读查询；未找到指定值'
                })
            }
            $kind = [string]$key.GetValueKind($target)
            Complete ([ordered]@{
                hive      = $hive
                path      = $path
                name      = $target
                found     = $true
                kind      = $kind
                value     = (Convert-RegistryData ($key.GetValue($target, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)) $kind)
                note      = '只读查询；环境变量值按 DoNotExpandEnvironmentNames 返回原始内容'
            })
        }

        $values = @()
        $valueTruncated = $false
        $i = 0
        foreach ($n in $names) {
            if ($i -ge $maxValues) { $valueTruncated = $true; break }
            $kind = [string]$key.GetValueKind($n)
            $values += [ordered]@{
                name  = $n
                kind  = $kind
                value = (Convert-RegistryData ($key.GetValue($n, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)) $kind)
            }
            $i++
        }

        $subKeys = @()
        $subTruncated = $false
        $j = 0
        foreach ($s in $subNames) {
            if ($j -ge $maxSubKeys) { $subTruncated = $true; break }
            $subKeys += [string]$s
            $j++
        }

        Complete ([ordered]@{
            hive            = $hive
            path            = $path
            valueCount      = $names.Count
            subKeyCount     = $subNames.Count
            values          = $values
            subKeys         = $subKeys
            valuesTruncated = $valueTruncated
            subKeysTruncated = $subTruncated
            note            = '只读查询；二进制值以十六进制返回，环境变量不展开'
        })
    } finally {
        $key.Dispose()
    }
}

function Get-StartupFolderEntries {
    param([string]$FolderPath, [string]$Scope, [string]$Kind)
    $list = @()
    if (-not $FolderPath -or -not (Test-Path -LiteralPath $FolderPath)) { return $list }
    try {
        $files = @(Get-ChildItem -LiteralPath $FolderPath -File -ErrorAction Stop | Select-Object -First 100)
    } catch {
        return $list
    }
    foreach ($f in $files) {
        $list += [ordered]@{
            name    = $f.BaseName
            command = $f.FullName
            source  = 'startup-folder'
            scope   = $Scope
            kind    = $Kind
            enabled = $null
        }
    }
    return $list
}

function Read-StartupList {
    $entries = @()
    $runKeys = @(
        @{ Hive = 'HKCU'; Path = 'Software\Microsoft\Windows\CurrentVersion\Run'; Scope = 'user'; Kind = 'Run' },
        @{ Hive = 'HKCU'; Path = 'Software\Microsoft\Windows\CurrentVersion\RunOnce'; Scope = 'user'; Kind = 'RunOnce' },
        @{ Hive = 'HKLM'; Path = 'Software\Microsoft\Windows\CurrentVersion\Run'; Scope = 'machine'; Kind = 'Run' },
        @{ Hive = 'HKLM'; Path = 'Software\Microsoft\Windows\CurrentVersion\RunOnce'; Scope = 'machine'; Kind = 'RunOnce' },
        @{ Hive = 'HKLM'; Path = 'Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Run'; Scope = 'machine-32bit'; Kind = 'Run' }
    )
    $errors = @()
    foreach ($entry in $runKeys) {
        try {
            $root = Get-HiveKey $entry.Hive $false
            $key = $root.OpenSubKey($entry.Path, $false)
            if ($null -eq $key) { continue }
            try {
                foreach ($name in @($key.GetValueNames())) {
                    $cmd = [string]$key.GetValue($name, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                    if ($cmd.Length -gt 2000) { $cmd = $cmd.Substring(0, 2000) }
                    $entries += [ordered]@{
                        name    = $name
                        command = $cmd
                        source  = 'registry'
                        scope   = $entry.Scope
                        kind    = $entry.Kind
                        hive    = $entry.Hive
                        path    = $entry.Path
                        enabled = $null
                    }
                }
            } finally {
                $key.Dispose()
            }
        } catch {
            $errors += ("{0}\{1}: {2}" -f $entry.Hive, $entry.Path, $_.Exception.Message)
        }
    }

    $userStartup = [Environment]::GetFolderPath('Startup')
    $commonStartup = [Environment]::GetFolderPath('CommonStartup')
    $entries += Get-StartupFolderEntries $userStartup 'user' 'StartupFolder'
    $entries += Get-StartupFolderEntries $commonStartup 'machine' 'StartupFolder'

    Complete ([ordered]@{
        count  = $entries.Count
        entries = $entries
        errors = $errors
        note   = '只读枚举 HKCU/HKLM 的 Run、RunOnce 与启动文件夹；未解析 StartupApproved 启用/禁用状态（enabled 为 null）'
    })
}

function Write-RegistryValue {
    $hive = [string](Get-Arg 'hive' 'HKCU')
    if ($hive.ToUpperInvariant() -ne 'HKCU') { Fail '写入仅允许 HKCU（当前用户），拒绝修改其他根键' }
    $path = Assert-SubKeyPath ([string](Get-Arg 'path' '')) $false
    if ($path -ne 'Software' -and -not $path.StartsWith('Software\', [System.StringComparison]::OrdinalIgnoreCase)) {
        Fail '写入仅允许 HKCU\Software 及其子键'
    }
    $confirm = [string](Get-Arg 'confirm' '')
    if ($confirm -ne 'I_CONFIRM_WRITE') { Fail '写入需要 confirm 参数精确等于 "I_CONFIRM_WRITE"' }
    $name = [string](Get-Arg 'name' '')
    if (-not $name) { Fail 'name 不能为空（不支持写入默认值）' }
    if ($name.Length -gt 255) { Fail 'name 过长（最多 255 字符）' }
    $kind = [string](Get-Arg 'type' 'string')
    $raw = Get-Arg 'value' $null
    if ($null -eq $raw) { Fail 'value 不能为空' }

    $regKind = $null
    $regValue = $null
    switch ($kind.ToLowerInvariant()) {
        'string' { $regKind = [Microsoft.Win32.RegistryValueKind]::String; $regValue = [string]$raw }
        'expandstring' { $regKind = [Microsoft.Win32.RegistryValueKind]::ExpandString; $regValue = [string]$raw }
        'dword' {
            $n = 0L
            if (-not [long]::TryParse([string]$raw, [ref]$n) -or $n -lt 0 -or $n -gt 4294967295) { Fail 'dword 必须是 0-4294967295 的整数' }
            $regKind = [Microsoft.Win32.RegistryValueKind]::DWord
            $regValue = [int]$n
        }
        'qword' {
            $n = [uint64]0
            if (-not [uint64]::TryParse([string]$raw, [ref]$n)) { Fail 'qword 必须是无符号 64 位整数' }
            $regKind = [Microsoft.Win32.RegistryValueKind]::QWord
            $regValue = [long]$n
        }
        'multistring' {
            $regKind = [Microsoft.Win32.RegistryValueKind]::MultiString
            if ($raw -is [array]) { $regValue = [string[]]$raw } else { $regValue = [string[]]([string]$raw).Split("`n") }
        }
        'binary' {
            $hex = ([string]$raw) -replace '\s', ''
            if ($hex.Length % 2 -ne 0 -or $hex -notmatch '^[0-9A-Fa-f]*$') { Fail 'binary 值必须是偶数长度的十六进制字符串' }
            if ($hex.Length -gt 65536) { Fail 'binary 值过长（最多 32768 字节）' }
            $bytes = New-Object byte[] ($hex.Length / 2)
            for ($i = 0; $i -lt $bytes.Length; $i++) { $bytes[$i] = [Convert]::ToByte($hex.Substring($i * 2, 2), 16) }
            $regKind = [Microsoft.Win32.RegistryValueKind]::Binary
            $regValue = $bytes
        }
        default { Fail 'type 必须是 string / expandstring / dword / qword / multistring / binary' }
    }

    $root = Get-HiveKey 'HKCU' $true
    $key = $root.OpenSubKey($path, $true)
    $createdKey = $false
    if ($null -eq $key) {
        $key = $root.CreateSubKey($path)
        $createdKey = $true
    }
    if ($null -eq $key) { Fail "无法打开或创建注册表键: HKCU\$path" }
    try {
        $hadPrevious = $name -in @($key.GetValueNames())
        $key.SetValue($name, $regValue, $regKind)
        Complete ([ordered]@{
            hive        = 'HKCU'
            path        = $path
            name        = $name
            type        = $kind
            createdKey  = $createdKey
            hadPrevious = $hadPrevious
            note        = '已写入 HKCU\Software 下的值；未返回旧值内容。仅允许当前用户范围。'
        })
    } finally {
        $key.Dispose()
    }
}

function Set-StartupEntry {
    $confirm = [string](Get-Arg 'confirm' '')
    if ($confirm -ne 'I_CONFIRM_WRITE') { Fail '写入需要 confirm 参数精确等于 "I_CONFIRM_WRITE"' }
    $name = [string](Get-Arg 'name' '')
    if (-not $name) { Fail 'name 不能为空' }
    if ($name.Length -gt 255) { Fail 'name 过长（最多 255 字符）' }
    $kind = [string](Get-Arg 'kind' 'Run')
    if ($kind -notin @('Run', 'RunOnce')) { Fail 'kind 必须是 Run 或 RunOnce' }
    $remove = Get-BoolArg 'remove' $false
    $command = [string](Get-Arg 'command' '')
    if (-not $remove) {
        if (-not $command) { Fail 'command 不能为空（remove=true 时除外）' }
        if ($command.Length -gt 4000) { Fail 'command 过长（最多 4000 字符）' }
    }

    $path = "Software\Microsoft\Windows\CurrentVersion\$kind"
    $root = Get-HiveKey 'HKCU' $true
    $key = $root.OpenSubKey($path, $true)
    if ($null -eq $key) { $key = $root.CreateSubKey($path) }
    if ($null -eq $key) { Fail "无法打开启动项键: HKCU\$path" }
    try {
        $existed = $name -in @($key.GetValueNames())
        if ($remove) {
            if ($existed) { $key.DeleteValue($name, $false) }
            Complete ([ordered]@{
                hive = 'HKCU'; path = $path; name = $name; kind = $kind
                action = 'removed'; existed = $existed
                note = '仅修改当前用户启动项；移除不存在的项也视为成功（existed=false）'
            })
        }
        $key.SetValue($name, $command, [Microsoft.Win32.RegistryValueKind]::String)
        Complete ([ordered]@{
            hive = 'HKCU'; path = $path; name = $name; kind = $kind
            action = 'set'; existed = $existed
            note = '已写入当前用户启动项；不会修改 HKLM 或其他用户。'
        })
    } finally {
        $key.Dispose()
    }
}

try {
    $action = [string](Get-Arg 'action' '')
    switch ($action) {
        'read' { Read-RegistryKey }
        'startupList' { Read-StartupList }
        'write' { Write-RegistryValue }
        'startupSet' { Set-StartupEntry }
        default { Fail "未知 action: $action（read/startupList/write/startupSet）" }
    }
} catch {
    Fail $_.Exception.Message
}
