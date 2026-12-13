. "$PSScriptRoot\common.ps1"
Add-Type -Path "$PSScriptRoot\win32.cs"
[void][Abu.Win32]::SetProcessDPIAware()
Add-Type -AssemblyName System.Windows.Forms

function Get-CimSafe {
    param([scriptblock]$Action)
    try { return & $Action } catch { return $null }
}

try {
    $os = Get-CimSafe { Get-CimInstance Win32_OperatingSystem }
    $cs = Get-CimSafe { Get-CimInstance Win32_ComputerSystem }
    $cpu = Get-CimSafe { Get-CimInstance Win32_Processor | Select-Object -First 1 }

    $disks = @()
    $rawDisks = @(Get-CimSafe { Get-CimInstance Win32_LogicalDisk })
    foreach ($d in $rawDisks) {
        $typeName = switch ($d.DriveType) {
            2 { 'Removable' }
            3 { 'Fixed' }
            4 { 'Network' }
            5 { 'CD-ROM' }
            6 { 'RAM' }
            default { "Other($($d.DriveType))" }
        }
        $total = $null
        $free = $null
        if ($null -ne $d.Size) { $total = [long]$d.Size }
        if ($null -ne $d.FreeSpace) { $free = [long]$d.FreeSpace }
        $disks += [ordered]@{
            drive      = [string]$d.DeviceID
            label      = [string]$d.VolumeName
            fs         = [string]$d.FileSystem
            type       = $typeName
            totalBytes = $total
            freeBytes  = $free
        }
    }

    $gpus = @()
    $rawGpus = @(Get-CimSafe { Get-CimInstance Win32_VideoController })
    foreach ($g in $rawGpus) {
        $vram = $null
        if ($g.AdapterRAM) { $vram = [long]$g.AdapterRAM }
        $gpus += [ordered]@{
            name          = [string]$g.Name
            driverVersion = [string]$g.DriverVersion
            adapterRAM    = $vram
            status        = [string]$g.Status
        }
    }

    $batteryInfo = $null
    $battery = Get-CimSafe { Get-CimInstance Win32_Battery | Select-Object -First 1 }
    if ($battery) {
        $charge = $null
        if ($null -ne $battery.EstimatedChargeRemaining) { $charge = [int]$battery.EstimatedChargeRemaining }
        $batteryInfo = [ordered]@{
            name            = [string]$battery.Name
            estimatedCharge = $charge
            status          = [string]$battery.BatteryStatus
            onAC            = ($battery.BatteryStatus -in @(2, 6, 7, 8, 9))
        }
    }

    $displays = @()
    foreach ($screen in [System.Windows.Forms.Screen]::AllScreens) {
        $displays += [ordered]@{
            device  = [string]$screen.DeviceName
            primary = [bool]$screen.Primary
            bounds  = [ordered]@{
                x      = [int]$screen.Bounds.X
                y      = [int]$screen.Bounds.Y
                width  = [int]$screen.Bounds.Width
                height = [int]$screen.Bounds.Height
            }
            workingArea = [ordered]@{
                x      = [int]$screen.WorkingArea.X
                y      = [int]$screen.WorkingArea.Y
                width  = [int]$screen.WorkingArea.Width
                height = [int]$screen.WorkingArea.Height
            }
        }
    }

    $uptimeSeconds = $null
    if ($os -and $os.LastBootUpTime) {
        $uptimeSeconds = [long]((Get-Date) - $os.LastBootUpTime).TotalSeconds
    }

    $osInfo = [ordered]@{
        caption      = $null
        version      = [string][System.Environment]::OSVersion.Version.ToString()
        build        = $null
        architecture = $null
        installDate  = $null
        lastBoot     = $null
    }
    if ($os) {
        $osInfo.caption = [string]$os.Caption
        $osInfo.version = [string]$os.Version
        $osInfo.build = [string]$os.BuildNumber
        $osInfo.architecture = [string]$os.OSArchitecture
        if ($os.InstallDate) { $osInfo.installDate = $os.InstallDate.ToString('o') }
        if ($os.LastBootUpTime) { $osInfo.lastBoot = $os.LastBootUpTime.ToString('o') }
    }

    $computerInfo = [ordered]@{
        manufacturer = $null
        model        = $null
        domain       = $null
        totalMemoryBytes = $null
    }
    if ($cs) {
        $computerInfo.manufacturer = [string]$cs.Manufacturer
        $computerInfo.model = [string]$cs.Model
        $computerInfo.domain = [string]$cs.Domain
        $computerInfo.totalMemoryBytes = [long]$cs.TotalPhysicalMemory
    }

    $cpuInfo = $null
    if ($cpu) {
        $clock = $null
        if ($cpu.MaxClockSpeed) { $clock = [int]$cpu.MaxClockSpeed }
        $cpuInfo = [ordered]@{
            name        = [string]$cpu.Name
            cores       = [int]$cpu.NumberOfCores
            logical     = [int]$cpu.NumberOfLogicalProcessors
            maxClockMHz = $clock
        }
    }

    $totalMem = $null
    $freeMem = $null
    if ($os) {
        $totalMem = [long]$os.TotalVisibleMemorySize * 1024
        $freeMem = [long]$os.FreePhysicalMemory * 1024
    }

    Complete ([ordered]@{
        hostname          = [string][System.Environment]::MachineName
        user              = [string][System.Environment]::UserName
        os                = $osInfo
        uptimeSeconds     = $uptimeSeconds
        computer          = $computerInfo
        cpu               = $cpuInfo
        memory            = [ordered]@{ totalBytes = $totalMem; freeBytes = $freeMem }
        disks             = $disks
        gpus              = $gpus
        battery           = $batteryInfo
        displays          = $displays
        powershellVersion = $PSVersionTable.PSVersion.ToString()
        culture           = [System.Globalization.CultureInfo]::CurrentCulture.Name
        timezone          = [System.TimeZoneInfo]::Local.Id
        now               = (Get-Date).ToString('o')
    })
} catch {
    Fail $_.Exception.Message
}
