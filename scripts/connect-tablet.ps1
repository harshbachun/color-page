# Links the Galaxy Tab A9+ to the Color Page companion on this PC (as CodeDeck's connect-tablet.ps1):
# finds the tablet over USB or wireless debugging, installs the app when asked (or when missing),
# and forwards the tablet's 127.0.0.1:47620 to this PC with `adb reverse`, then opens the app.
#   npm run tablet              link + open (installs only if the app is not on the tablet)
#   npm run tablet -- -Install  (re)install the newest android/build/color-page-*.apk first
param([switch]$Install)
$ErrorActionPreference = 'Stop'

$Adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
if (-not (Test-Path $Adb)) { throw "adb not found at $Adb (install Android SDK platform-tools)." }
$Port = 47620
$Package = 'local.dev.colorpage'

# The tablet is addressed by adb's transport id: wireless-debugging serials contain spaces
# ("adb-XXXX (2)._adb-tls-connect._tcp"), which break `-s`.
function Find-Tablet {
    $found = @(& $Adb devices -l | Select-Object -Skip 1 |
        Where-Object { $_ -match '\sdevice\s' -and $_ -match 'model:SM[_-]X21\d' -and $_ -match 'transport_id:(\d+)' } |
        ForEach-Object {
            [pscustomobject]@{
                Id   = [regex]::Match($_, 'transport_id:(\d+)').Groups[1].Value
                Name = ($_ -replace '\s+device\s.*$', '').Trim()
                Usb  = $_ -notmatch '_adb-tls-connect|^\S+:\d+\s'
            }
        })
    # Prefer USB over a wireless debugging connection.
    return ($found | Sort-Object { -not $_.Usb } | Select-Object -First 1)
}

function Invoke-Adb([string[]]$arguments) {
    $out = & $Adb -t $script:tablet.Id @arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "adb $($arguments -join ' ') failed: $($out -join ' ')" }
    return $out
}

$tablet = Find-Tablet
if (-not $tablet) {
    # Wireless debugging: the tablet advertises itself over mDNS; old entries can linger, so try each.
    $endpoints = & $Adb mdns services | Select-String '_adb-tls-connect' |
        ForEach-Object { if ($_.Line -match '(\d+\.\d+\.\d+\.\d+:\d+)') { $Matches[1] } } | Select-Object -Unique
    foreach ($e in $endpoints) {
        Write-Host "Connecting to $e over wireless debugging..."
        & $Adb connect $e | Out-Host
        $tablet = Find-Tablet
        if ($tablet) { break }
    }
}
if (-not $tablet) {
    throw 'Galaxy Tab A9+ not found. Plug it in over USB, or turn on Developer options > Wireless debugging (and pair it once with "adb pair").'
}
Write-Host "Tablet: $($tablet.Name)$(if ($tablet.Usb) { ' (USB)' } else { ' (wireless debugging)' })"

$installed = (Invoke-Adb @('shell', 'pm', 'list', 'packages', '--user', 'current', $Package)) -match "package:$([regex]::Escape($Package))$"
if ($Install -or -not $installed) {
    $apk = Get-ChildItem (Join-Path $PSScriptRoot '..\android\build') -Filter 'color-page-*.apk' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime | Select-Object -Last 1
    if (-not $apk) { throw 'No APK yet: run "npm run android:build" first.' }
    Write-Host "Installing $($apk.Name)..."
    Invoke-Adb @('install', '-r', $apk.FullName) | Out-Host
} else {
    $version = (Invoke-Adb @('shell', 'dumpsys', 'package', $Package) | Select-String 'versionName=' | Select-Object -First 1).Line
    Write-Host "Color Page is installed ($($version.Trim())); not reinstalling (use -Install to update)."
}

Invoke-Adb @('reverse', "tcp:$Port", "tcp:$Port") | Out-Null
Write-Host "Forwarded tablet 127.0.0.1:$Port -> this PC :$Port"
Invoke-Adb @('shell', 'am', 'start', '-n', "$Package/.MainActivity") | Out-Null
Write-Host 'Opened Color Page on the tablet. Start the companion with "npm run companion" if it is not running.'
