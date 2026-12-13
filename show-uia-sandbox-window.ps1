Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$form = New-Object System.Windows.Forms.Form
$form.Text = 'ABU-MCP-UIA-SANDBOX-c7d938db'
$form.ClientSize = New-Object System.Drawing.Size(760, 520)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true
$form.Font = New-Object System.Drawing.Font('Microsoft YaHei', 10)

$header = New-Object System.Windows.Forms.Label
$header.AutoSize = $false
$header.Size = New-Object System.Drawing.Size(710, 56)
$header.Location = New-Object System.Drawing.Point(24, 16)
$header.Font = New-Object System.Drawing.Font('Microsoft YaHei', 12)
$header.Text = "阿布的电脑控制台 Phase 2 沙盒测试窗口`r`n仅含本任务非敏感测试控件，不含个人或聊天内容。"
$form.Controls.Add($header)

$inputLabel = New-Object System.Windows.Forms.Label
$inputLabel.AutoSize = $true
$inputLabel.Location = New-Object System.Drawing.Point(24, 84)
$inputLabel.Text = '输入框（AbuTestInput）：'
$form.Controls.Add($inputLabel)

$textBox = New-Object System.Windows.Forms.TextBox
$textBox.Name = 'AbuTestInput'
$textBox.AccessibleName = 'AbuTestInput'
$textBox.AccessibleDescription = '沙盒键盘输入测试框'
$textBox.Location = New-Object System.Drawing.Point(24, 110)
$textBox.Size = New-Object System.Drawing.Size(700, 32)
$textBox.Font = New-Object System.Drawing.Font('Consolas', 14)
$form.Controls.Add($textBox)

$echoLabel = New-Object System.Windows.Forms.Label
$echoLabel.Name = 'AbuEchoLabel'
$echoLabel.AutoSize = $false
$echoLabel.Size = New-Object System.Drawing.Size(700, 30)
$echoLabel.Location = New-Object System.Drawing.Point(24, 152)
$echoLabel.Text = 'Echo: '
$form.Controls.Add($echoLabel)

$button = New-Object System.Windows.Forms.Button
$button.Name = 'AbuTestButton'
$button.Text = 'ABU Test Button'
$button.Location = New-Object System.Drawing.Point(24, 200)
$button.Size = New-Object System.Drawing.Size(220, 52)
$button.Font = New-Object System.Drawing.Font('Segoe UI', 12)
$form.Controls.Add($button)

$counterLabel = New-Object System.Windows.Forms.Label
$counterLabel.Name = 'AbuCounterLabel'
$counterLabel.AutoSize = $false
$counterLabel.Size = New-Object System.Drawing.Size(400, 32)
$counterLabel.Location = New-Object System.Drawing.Point(24, 272)
$counterLabel.Font = New-Object System.Drawing.Font('Segoe UI', 12)
$counterLabel.Text = 'Clicks: 0'
$form.Controls.Add($counterLabel)

$statusLabel = New-Object System.Windows.Forms.Label
$statusLabel.Name = 'AbuStatusLabel'
$statusLabel.AutoSize = $false
$statusLabel.Size = New-Object System.Drawing.Size(700, 60)
$statusLabel.Location = New-Object System.Drawing.Point(24, 320)
$statusLabel.Text = '可用 uia_find 查找 AbuTestInput / AbuTestButton / AbuEchoLabel / AbuCounterLabel。测试后可直接关闭本窗口。'
$form.Controls.Add($statusLabel)

$script:clicks = 0
$textBox.Add_TextChanged({
    $echoLabel.Text = 'Echo: ' + $textBox.Text
})
$button.Add_Click({
    $script:clicks++
    $counterLabel.Text = 'Clicks: ' + $script:clicks
})

[System.Windows.Forms.Application]::Run($form)
