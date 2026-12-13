param(
    [Parameter(Mandatory = $true)][string]$Name,
    [Parameter(Mandatory = $true)][string]$ClickFile
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

function Write-Click([string]$Kind) {
    $dir = Split-Path -Parent $ClickFile
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        [IO.Directory]::CreateDirectory($dir) | Out-Null
    }
    $line = ("{0} {1:yyyy-MM-dd HH:mm:ss}" -f $Kind, (Get-Date))
    [IO.File]::AppendAllText($ClickFile, $line + [Environment]::NewLine)
}

$icon = New-Object System.Windows.Forms.NotifyIcon
$icon.Icon = [System.Drawing.SystemIcons]::Information
$icon.Text = $Name
$icon.Visible = $true
$menu = New-Object System.Windows.Forms.ContextMenuStrip
$item = $menu.Items.Add('ABU-MCP-TRAY-SANDBOX-PING')
$item.add_Click({ Write-Click 'menu' })
$icon.ContextMenuStrip = $menu
$icon.add_MouseClick({
    param($sender, $e)
    if ($e.Button -eq [System.Windows.Forms.MouseButtons]::Left) { Write-Click 'click' }
})

$context = New-Object System.Windows.Forms.ApplicationContext
# Auto-exit after 2 minutes if the test runner fails to kill us.
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 120000
$timer.add_Tick({ $context.ExitThread() })
$timer.Start()
try {
    [System.Windows.Forms.Application]::Run($context)
} finally {
    $timer.Stop()
    $icon.Visible = $false
    $icon.Dispose()
}
