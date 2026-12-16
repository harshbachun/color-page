# Builds the Color Page APK with the installed Android SDK build tools (no Gradle).
$ErrorActionPreference = 'Stop'

$Sdk       = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
$Bt        = "$Sdk\build-tools\36.0.0"
$AndroidJar = "$Sdk\platforms\android-35\android.jar"
$Jbr       = 'C:\Program Files\Android\Android Studio\jbr'
$Javac     = "$Jbr\bin\javac.exe"
$Keytool   = "$Jbr\bin\keytool.exe"
$Keystore  = Join-Path $env:USERPROFILE '.android\debug.keystore'
$env:JAVA_HOME = $Jbr   # process-local; d8.bat and apksigner.bat need it

$Root  = $PSScriptRoot
$Out   = Join-Path $Root 'build'
$Name  = 'color-page-1.0.0'
$Final = Join-Path $Out "$Name.apk"

function Run([string]$exe, [string[]]$arguments) {
    # Tools print notes and JDK warnings on stderr; success is decided by the exit code.
    $ErrorActionPreference = 'Continue'
    & $exe @arguments 2>&1 | ForEach-Object { "$_" }
    if ($LASTEXITCODE -ne 0) { throw "Failed ($LASTEXITCODE): $exe $($arguments -join ' ')" }
}

if (Test-Path $Out) { Remove-Item -Recurse -Force $Out }
$Gen = Join-Path $Out 'gen'; $Cls = Join-Path $Out 'classes'; $Dex = Join-Path $Out 'dex'
New-Item -ItemType Directory -Force $Gen, $Cls, $Dex | Out-Null

if (-not (Test-Path $Keystore)) {
    New-Item -ItemType Directory -Force (Split-Path $Keystore) | Out-Null
    Run $Keytool @('-genkeypair','-keystore',$Keystore,'-alias','androiddebugkey','-storepass','android','-keypass','android',
        '-keyalg','RSA','-keysize','2048','-validity','10000','-dname','CN=Android Debug,O=Android,C=US')
}

Write-Host '1/7 aapt2 compile'
$ResZip = Join-Path $Out 'res.zip'
Run "$Bt\aapt2.exe" @('compile','--dir',(Join-Path $Root 'res'),'-o',$ResZip)


Write-Host '2/7 aapt2 link'
$Base = Join-Path $Out 'base.apk'
Run "$Bt\aapt2.exe" @('link','-o',$Base,'--manifest',(Join-Path $Root 'AndroidManifest.xml'),'-I',$AndroidJar,
    '--min-sdk-version','30','--target-sdk-version','35','--version-code','3','--version-name','1.0.0',
    '--java',$Gen,$ResZip)

Write-Host '3/7 javac'
$Sources = @(Get-ChildItem -Recurse -Filter *.java (Join-Path $Root 'src'), $Gen | ForEach-Object { $_.FullName })
Run $Javac (@('--release','11','-Xlint:-options','-classpath',$AndroidJar,'-d',$Cls) + $Sources)

Write-Host '4/7 d8'
$ClassFiles = @(Get-ChildItem -Recurse -Filter *.class $Cls | ForEach-Object { $_.FullName })
Run "$Bt\d8.bat" (@('--min-api','30','--lib',$AndroidJar,'--output',$Dex) + $ClassFiles)

Write-Host '5/7 add classes.dex'
Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
$zip = [System.IO.Compression.ZipFile]::Open($Base, 'Update')
try {
    [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $Dex 'classes.dex'), 'classes.dex', [System.IO.Compression.CompressionLevel]::Optimal)
} finally { $zip.Dispose() }

Write-Host '6/7 zipalign'
$Aligned = Join-Path $Out 'aligned.apk'
Run "$Bt\zipalign.exe" @('-f','-p','4',$Base,$Aligned)

Write-Host '7/7 apksigner sign + verify'
Run "$Bt\apksigner.bat" @('sign','--ks',$Keystore,'--ks-key-alias','androiddebugkey','--ks-pass','pass:android','--key-pass','pass:android','--out',$Final,$Aligned)
Run "$Bt\apksigner.bat" @('verify','--print-certs',$Final)

Write-Host "Built $Final ($([math]::Round((Get-Item $Final).Length / 1KB, 1)) KB)"
