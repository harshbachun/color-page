# Links the Galaxy Tab A9+ to the Color Page companion on this PC (as CodeDeck's connect-tablet.ps1):
# finds the tablet over USB or wireless debugging, installs the app when asked (or when missing),
# and forwards the tablet's 127.0.0.1:47620 to this PC with `adb reverse`, then opens the app.
#   npm run tablet             link + open
#   npm run tablet -- -Install  rebuild nothing, (re)install android/build/color-page-*.apk first
param([switch]$Install)
$ErrorActionPreference = 'Stop'

$Adb = Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'
if (-not (Test-Path $Adb)) { throw "adb not found at $Adb (install Android SDK platform-tools)." }
$Port = 47620
$Package = 'local.dev.colorpage'

function Find-Tablet {
    $lines = & $Adb devices -l | Select-Object -Skip 1 | Where-Object { $_ -match '\bdevice\b' -and $_ -match 'model:SM[_-]X21\d' }
    # Prefer USB (a plain serial) over a wireless debugging connection.
    $serials = @($lines | ForEach-Object { ($_ -split '\s+')[0] })
    $usb = $serials | Where-Object { $_ -notmatch '_adb-tls-connect|:\d+$' } | Select-Object -First 1
    if ($usb) { return $usb }
    return $serials | Select-Object -First 1
}

$serial = Find-Tablet
if (-not $serial) {
    # Wireless debugging: the tablet advertises itself over mDNS once Wireless debugging is on.
    $svc = & $Adb mdns services | Select-String '_adb-tls-connect' | Select-Object -First 1
    if ($svc -and ($svc.Line -match '(\d+\.\d+\.\d+\.\d+:\d+)')) {
        Write-Host "Connecting to $($Matches[1]) over wireless debugging..."
        & $Adb connect $Matches[1] | Out-Host
        $serial = Find-Tablet
    }
}
if (-not $serial) {
    throw 'Galaxy Tab A9+ not found. Plug it in over USB, or turn on Developer options > Wireless debugging (and pair it once with "adb pair").'
}
Write-Host "Tablet: $serial"

$installed = (& $Adb -s $serial shell pm list packages --user current $Package) -match $Package
if ($Install -or -not $installed) {
    $apk = Get-ChildItem (Join-Path $PSScriptRoot '..\android\build') -Filter 'color-page-*.apk' -ErrorAction SilentlyContinue |
        Sort-Object LastWriteTime | Select-Object -Last 1
    if (-not $apk) { throw 'No APK yet: run "npm run android:build" first.' }
    Write-Host "Installing $($apk.Name)..."
    & $Adb -s $serial install -r $apk.FullName | Out-Host
}

& $Adb -s $serial reverse "tcp:$Port" "tcp:$Port" | Out-Null
Write-Host "Forwarded tablet 127.0.0.1:$Port -> this PC :$Port"
& $Adb -s $serial shell am start -n "$Package/.MainActivity" | Out-Null
Write-Host 'Opened Color Page on the tablet. Start the companion with "npm run companion" if it is not running.'
