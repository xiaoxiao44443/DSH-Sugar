[CmdletBinding()]
param(
    [string]$SdkRoot=$env:ANDROID_HOME,
    [string]$JdkHome=$env:JAVA_HOME,
    [string]$Keystore,
    [string]$BuildToolsVersion='36.0.0',
    [string]$Platform='android-37',
    [string]$KeystorePasswordEnv,
    [string]$KeyPasswordEnv
)
$ErrorActionPreference='Stop'
$base=[IO.Path]::GetFullPath($PSScriptRoot)
if (-not $SdkRoot) { $SdkRoot=$env:ANDROID_SDK_ROOT }
if (-not $SdkRoot -or -not $JdkHome) { throw 'Set ANDROID_HOME/ANDROID_SDK_ROOT and JAVA_HOME or pass -SdkRoot and -JdkHome.' }
if (-not $Keystore) { $Keystore=Join-Path $base '../../.build/android-user/debug.keystore' }
$SdkRoot=(Resolve-Path -LiteralPath $SdkRoot).Path
$JdkHome=(Resolve-Path -LiteralPath $JdkHome).Path
$Keystore=(Resolve-Path -LiteralPath $Keystore).Path
if (-not $BuildToolsVersion -or $BuildToolsVersion -notmatch '^[0-9A-Za-z.-]+$') { throw 'Invalid BuildToolsVersion.' }
if ($Platform -notmatch '^android-[0-9A-Za-z.-]+$') { throw 'Invalid Platform.' }
$out=[IO.Path]::GetFullPath((Join-Path $base 'out'))
$classes=Join-Path $out 'classes'
$bt=Join-Path $SdkRoot "build-tools/$BuildToolsVersion"
$android=Join-Path $SdkRoot "platforms/$Platform/android.jar"
# Some preview SDK archives use android-37.0 for the same tested API level.
if (-not (Test-Path -LiteralPath $android) -and -not $PSBoundParameters.ContainsKey('Platform') -and $Platform -eq 'android-37') {
    $android=Join-Path $SdkRoot 'platforms/android-37.0/android.jar'
}
foreach ($required in @($android,(Join-Path $bt 'aapt2.exe'),(Join-Path $bt 'zipalign.exe'),(Join-Path $bt 'lib/d8.jar'),(Join-Path $bt 'lib/apksigner.jar'),(Join-Path $JdkHome 'bin/javac.exe'),(Join-Path $JdkHome 'bin/jar.exe'),(Join-Path $JdkHome 'bin/java.exe'))) {
    if (-not (Test-Path -LiteralPath $required -PathType Leaf)) { throw "Missing build tool: $required" }
}
foreach ($name in @($KeystorePasswordEnv,$KeyPasswordEnv)) {
    if ($name -and ($name -notmatch '^[A-Za-z_][A-Za-z0-9_]*$' -or -not [Environment]::GetEnvironmentVariable($name,'Process'))) {
        throw 'A signing password environment variable is invalid or unset.'
    }
}
# Rebuild only the owned class output. Verify the absolute target before removal.
$classTarget=[IO.Path]::GetFullPath($classes)
$expectedParent=[IO.Path]::GetFullPath($out)
if ([IO.Directory]::GetParent($classTarget).FullName -ne $expectedParent -or [IO.Path]::GetFileName($classTarget) -ne 'classes') {
    throw 'Class cleanup target escaped the build output directory.'
}
if (Test-Path -LiteralPath $classTarget) { Remove-Item -LiteralPath $classTarget -Recurse -Force }
New-Item -ItemType Directory -Force -Path $out,$classTarget | Out-Null
function Run-Checked([string]$Tool,[string[]]$Arguments) { & $Tool @Arguments; if($LASTEXITCODE -ne 0){throw "$Tool failed ($LASTEXITCODE)"} }
Run-Checked (Join-Path $JdkHome 'bin/javac.exe') @('--release','8','-cp',$android,'-d',$classes,(Join-Path $base 'WorkspaceRuntimeAcceptance.java'))
Run-Checked (Join-Path $JdkHome 'bin/jar.exe') @('cf',(Join-Path $out 'classes.jar'),'-C',$classes,'.')
Run-Checked (Join-Path $JdkHome 'bin/java.exe') @('-cp',(Join-Path $bt 'lib/d8.jar'),'com.android.tools.r8.D8','--min-api','29','--lib',$android,'--output',(Join-Path $out 'dex.zip'),(Join-Path $out 'classes.jar'))
Run-Checked (Join-Path $bt 'aapt2.exe') @('link','-I',$android,'--manifest',(Join-Path $base 'AndroidManifest.xml'),'-o',(Join-Path $out 'bare.apk'))
Add-Type -AssemblyName System.IO.Compression.FileSystem
$apk=[IO.Compression.ZipFile]::Open((Join-Path $out 'bare.apk'),[IO.Compression.ZipArchiveMode]::Update)
$dex=[IO.Compression.ZipFile]::OpenRead((Join-Path $out 'dex.zip'))
try {
    $entry=$apk.CreateEntry('classes.dex');$dst=$entry.Open();$src=$dex.GetEntry('classes.dex').Open()
    try{$src.CopyTo($dst)}finally{$src.Dispose();$dst.Dispose()}
    [IO.Compression.ZipFileExtensions]::CreateEntryFromFile($apk,(Join-Path $base 'workspace-check.cjs'),'assets/workspace-check.cjs') | Out-Null
}finally{$dex.Dispose();$apk.Dispose()}
Run-Checked (Join-Path $bt 'zipalign.exe') @('-f','4',(Join-Path $out 'bare.apk'),(Join-Path $out 'aligned.apk'))
$storePass=if($KeystorePasswordEnv){"env:$KeystorePasswordEnv"}else{'pass:android'}
$keyPass=if($KeyPasswordEnv){"env:$KeyPasswordEnv"}elseif($KeystorePasswordEnv){"env:$KeystorePasswordEnv"}else{'pass:android'}
Run-Checked (Join-Path $JdkHome 'bin/java.exe') @('-jar',(Join-Path $bt 'lib/apksigner.jar'),'sign','--ks',$Keystore,'--ks-pass',$storePass,'--key-pass',$keyPass,'--out',(Join-Path $out 'runtime-acceptance.apk'),(Join-Path $out 'aligned.apk'))
Run-Checked (Join-Path $JdkHome 'bin/java.exe') @('-jar',(Join-Path $bt 'lib/apksigner.jar'),'verify','--verbose',(Join-Path $out 'runtime-acceptance.apk'))
Get-FileHash (Join-Path $out 'runtime-acceptance.apk') -Algorithm SHA256
