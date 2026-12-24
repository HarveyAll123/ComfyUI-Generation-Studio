# Build and sign a local test client with the installed Android SDK and JDK.
[CmdletBinding()]
param(
    [string]$Sdk = $(if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { Join-Path $env:LOCALAPPDATA 'Android\Sdk' }),
    [string]$Jdk = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { Join-Path $env:ProgramFiles 'Android\Android Studio\jbr' }),
    [string]$Output = (Join-Path $PSScriptRoot 'build\Generation-Studio-Remote-Android.apk')
)
$ErrorActionPreference = 'Stop'
$bt = Join-Path $Sdk 'build-tools\36.0.0'
$api = Join-Path $Sdk 'platforms\android-36\android.jar'
$java = Join-Path $Jdk 'bin\java.exe'
$javac = Join-Path $Jdk 'bin\javac.exe'
$keys = Join-Path $HOME '.generation-studio\android'
$keystore = Join-Path $keys 'studio-test.jks'
function Invoke-AndroidTool {
    param([string]$Tool)
    & $Tool @args
    if($LASTEXITCODE -ne 0) { throw "Failed $Tool ($LASTEXITCODE)" }
}
$work = Join-Path $PSScriptRoot ('build\' + [Guid]::NewGuid().ToString('N'))
$classes = Join-Path $work 'classes'
$source = Join-Path $work 'source'
$dex = Join-Path $work 'dex'
$resources = Join-Path $work 'resources.zip'
$binary = Join-Path $work 'unsigned.apk'
$aligned = Join-Path $work 'aligned.apk'
$null = New-Item -Path $work,$classes,$source,$dex,$keys,(Split-Path -Parent $Output) -ItemType Directory -Force
Invoke-AndroidTool "$bt\aapt2.exe" compile --dir "$PSScriptRoot\res" -o $resources
Invoke-AndroidTool "$bt\aapt2.exe" link -I $api -o $binary --manifest "$PSScriptRoot\AndroidManifest.xml" --java $source -A "$PSScriptRoot\assets" $resources
$files = @(Get-ChildItem -Path "$PSScriptRoot\src" -Recurse -Filter '*.java' -File | Select-Object -ExpandProperty FullName)
Invoke-AndroidTool $javac -encoding UTF-8 -source 8 -target 8 '-Xlint:-options' -bootclasspath "$bt\core-lambda-stubs.jar;$api" -d $classes "$source\studio\generation\remote\R.java" @files
Invoke-AndroidTool "$Jdk\bin\jar.exe" cf "$work\android.jar" -C $classes .
Invoke-AndroidTool $java -Xmx384m -cp "$bt\lib\d8.jar" com.android.tools.r8.D8 --min-api 29 --lib $api --output $dex "$work\android.jar"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$archive = [IO.Compression.ZipFile]::Open($binary,[IO.Compression.ZipArchiveMode]::Update)
try {
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive,"$dex\classes.dex",'classes.dex')
}finally{ $archive.Dispose() }
Invoke-AndroidTool "$bt\zipalign.exe" -f -P 16 4 $binary $aligned
if (!(Test-Path -LiteralPath $keystore)) {
    Invoke-AndroidTool "$Jdk\bin\keytool.exe" -genkeypair -keystore $keystore -storetype JKS -storepass android -keypass android -alias studio-debug -keyalg RSA -keysize 3072 -validity 3650 -dname "CN=Generation Studio Local Debug,O=Generation Studio,C=US"
}
Invoke-AndroidTool $java -jar "$bt\lib\apksigner.jar" sign --ks $keystore --ks-key-alias studio-debug --ks-pass pass:android --key-pass pass:android --v4-signing-enabled false --out $Output $aligned
Invoke-AndroidTool $java -jar "$bt\lib\apksigner.jar" verify --verbose --print-certs $Output
Invoke-AndroidTool "$bt\zipalign.exe" -c -P 16 4 $Output
Get-FileHash -LiteralPath $Output -Algorithm SHA256 | Format-List Hash,Path

