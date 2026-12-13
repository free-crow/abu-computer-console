$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'
$InformationPreference = 'SilentlyContinue'

try {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
    $OutputEncoding = New-Object System.Text.UTF8Encoding($false)
} catch { }

$script:AbuResultFile = $env:ABU_RESULT_FILE
$script:AbuArgs = @{}

if ($env:ABU_ARGS_B64) {
    try {
        $json = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($env:ABU_ARGS_B64))
        if ($json) {
            $obj = $json | ConvertFrom-Json
            foreach ($p in $obj.PSObject.Properties) {
                $script:AbuArgs[$p.Name] = $p.Value
            }
        }
    } catch {
        # 参数解析失败时保持空参数，由脚本自行校验
    }
}

function Get-Arg {
    param([string]$Name, $Default = $null)
    if ($script:AbuArgs.ContainsKey($Name)) {
        $value = $script:AbuArgs[$Name]
        if ($null -ne $value) { return $value }
    }
    return $Default
}

function Get-IntArg {
    param([string]$Name, [int]$Default = 0)
    $v = Get-Arg $Name $null
    if ($null -eq $v -or "$v" -eq '') { return $Default }
    return [int]$v
}

function Get-BoolArg {
    param([string]$Name, [bool]$Default = $false)
    $v = Get-Arg $Name $null
    if ($null -eq $v) { return $Default }
    if ($v -is [bool]) { return $v }
    return ("$v".ToLowerInvariant() -in @('1', 'true', 'yes', 'on'))
}

function Write-AbuResult {
    param($Object)
    if (-not $script:AbuResultFile) { return }
    $json = ConvertTo-Json -InputObject $Object -Depth 24 -Compress
    [System.IO.File]::WriteAllText(
        $script:AbuResultFile,
        $json,
        (New-Object System.Text.UTF8Encoding($false))
    )
}

function Complete {
    param($Data)
    Write-AbuResult ([ordered]@{ ok = $true; data = $Data })
    exit 0
}

function Fail {
    param([string]$Message)
    Write-AbuResult ([ordered]@{ ok = $false; error = $Message })
    exit 1
}

function Assert-Coord {
    param([int]$Value, [string]$Name)
    if ($Value -lt -200000 -or $Value -gt 200000) {
        Fail "$Name 超出允许范围（-200000 到 200000）"
    }
}

function Convert-WinInfo {
    param($w)
    return [ordered]@{
        handle      = [long]$w.Handle
        pid         = [int]$w.Pid
        processName = [string]$w.ProcessName
        title       = [string]$w.Title
        className   = [string]$w.ClassName
        bounds      = [ordered]@{
            x      = [int]$w.X
            y      = [int]$w.Y
            width  = [int]$w.Width
            height = [int]$w.Height
        }
        minimized  = [bool]$w.Minimized
        maximized  = [bool]$w.Maximized
        visible    = [bool]$w.Visible
        foreground = [bool]$w.Foreground
    }
}

# 依赖 win32.cs 已加载；按 handle / 标题正则 / pid 解析窗口。
function Resolve-TargetWindows {
    param(
        [string]$Handle = '',
        [string]$Title = '',
        [int]$ProcessId = 0,
        [bool]$IncludeHidden = $false
    )
    if (-not ('Abu.Win32' -as [type])) { throw '内部错误：win32.cs 未加载' }

    $handleNum = [long]0
    if ($Handle -and $Handle.Trim()) {
        $h = $Handle.Trim()
        if ($h -match '^0x[0-9a-fA-F]+$') {
            $handleNum = [System.Convert]::ToInt64($h.Substring(2), 16)
        } else {
            $handleNum = [long]$h
        }
    }
    return [Abu.Win32]::Resolve($handleNum, $Title, $ProcessId, $IncludeHidden)
}

function Get-SingleWindow {
    param(
        [string]$Handle = '',
        [string]$Title = '',
        [int]$ProcessId = 0,
        [bool]$IncludeHidden = $false
    )
    $matches = @(Resolve-TargetWindows -Handle $Handle -Title $Title -ProcessId $ProcessId -IncludeHidden $IncludeHidden)
    if ($matches.Count -eq 0) {
        Fail "未找到匹配窗口（handle='$Handle' title='$Title' pid=$ProcessId）。可先调用 window_list 查看。"
    }
    if ($matches.Count -gt 1) {
        $lines = $matches | ForEach-Object { "  handle=$($_.Handle) pid=$($_.Pid) title=$($_.Title)" }
        Fail ("匹配到多个窗口，请提供 handle 或更精确的 title：`n" + ($lines -join "`n"))
    }
    return $matches[0]
}
