. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName Microsoft.VisualBasic

try {
    $path = [string](Get-Arg 'path' '')
    if (-not $path) { Fail 'path 不能为空' }
    if (-not (Test-Path -LiteralPath $path)) { Fail "路径不存在: $path" }

    $item = Get-Item -LiteralPath $path -Force
    if (-not $item) { Fail "无法读取路径信息: $path" }

    $isDir = [bool]$item.PSIsContainer
    try {
        if ($isDir) {
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory(
                $path,
                [Microsoft.VisualBasic.FileIO.UIOption]::DoNothing,
                [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
            )
        } else {
            [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile(
                $path,
                [Microsoft.VisualBasic.FileIO.UIOption]::DoNothing,
                [Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin
            )
        }
    } catch {
        Fail ("移入回收站失败（网络盘/可移动盘可能不支持回收站，可改用 permanent 永久删除）: " + $_.Exception.Message)
    }

    $stillExists = Test-Path -LiteralPath $path
    Complete ([ordered]@{
        path        = $path
        isDirectory = $isDir
        existsAfter = [bool]$stillExists
        method      = 'recyclebin'
        success     = (-not $stillExists)
    })
} catch {
    Fail $_.Exception.Message
}
