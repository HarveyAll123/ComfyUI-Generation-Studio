#Requires -Version 7.2
param([switch]$Offline)
$ErrorActionPreference='Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
$cs="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (!(Test-Path -LiteralPath $cs -PathType Leaf)){throw 'The Windows .NET Framework x64 C# compiler is required.'}
$sdk=Join-Path $PSScriptRoot 'sdk.nupkg'
$uri='https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.4402.50/microsoft.web.webview2.1.0.4402.50.nupkg'
function Assert-StudioSdk([string]$Path) {
    $actual=[Convert]::ToBase64String([Convert]::FromHexString((Get-FileHash -LiteralPath $Path -Algorithm SHA512).Hash))
    if ($actual -cne '424rmGU0W+m74G3HM6s+MvPDZa8hGdIsU87vRgVDkzKg67q5Hp2t7quzdEXWqh1KkofUHkcgwHj2dZts1fDR0Q=='){throw "Incorrect WebView2 SDK hash in $Path"}
}
if (!(Test-Path -LiteralPath $sdk -PathType Leaf)){
    if ($Offline){throw "Place Microsoft.Web.WebView2 1.0.4402.50 at $sdk for an offline build."}
    $part=Join-Path $PSScriptRoot ('sdk-'+[guid]::NewGuid().ToString('N')+'.nupkg.partial')
    try{
        Invoke-WebRequest -Uri $uri -OutFile $part -TimeoutSec 120
        Assert-StudioSdk $part
        [IO.File]::Move($part,$sdk)
    }finally{
        if(Test-Path -LiteralPath $part -PathType Leaf){Remove-Item -LiteralPath $part -Force}
    }
}
Assert-StudioSdk $sdk
$null=[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot '..\bin'))
& $cs /nologo /t:exe /platform:x64 /r:System.Drawing.dll MakeIcon.cs
if ($LASTEXITCODE -ne 0) {throw 'Icon compile failed'}
& .\MakeIcon.exe
if ($LASTEXITCODE -ne 0) {throw 'Icon creation failed'}
$zip=[IO.Compression.ZipFile]::OpenRead($sdk)
try {
    foreach($arch in 'x64','arm64') {
        $dir=if($arch -eq 'x64'){'..\bin'}else{'..\bin\arm64'}
        $dest=[IO.Directory]::CreateDirectory((Join-Path $PSScriptRoot $dir)).FullName
        foreach ($name in @('lib/net462/Microsoft.Web.WebView2.Core.dll','lib/net462/Microsoft.Web.WebView2.WinForms.dll',"runtimes/win-$arch/native/WebView2Loader.dll",'LICENSE.txt','NOTICE.txt')) {
            $file=$zip.GetEntry($name)
            $path=Join-Path $dest $file.Name
            [IO.Compression.ZipFileExtensions]::ExtractToFile($file,$path,$true)
            if($file.Name.EndsWith('.dll')){
                $sig=Get-AuthenticodeSignature -LiteralPath $path
                if($sig.Status -ne 'Valid' -or $sig.SignerCertificate.Subject -notmatch '^CN=Microsoft Corporation,'){throw "Invalid Microsoft signature $path"}
            }
        }
        Copy-Item -LiteralPath '.\GenerationStudio.exe.config' -Destination $dest -Force
        $manifest='Studio.manifest'
        $platform='x64'
        if($arch -eq 'arm64'){
            Copy-Item -LiteralPath '..\bin\Studio.ico' -Destination $dest -Force
            $manifest='StudioArm.manifest'
            (Get-Content -Raw -LiteralPath 'Studio.manifest').Replace('processorArchitecture="amd64"','processorArchitecture="*"') | Set-Content -LiteralPath $manifest -Encoding utf8
            $platform='anycpu'
        }
        & $cs /nologo /t:winexe /optimize+ /codepage:65001 "/platform:$platform" "/win32manifest:$manifest" "/win32icon:$dir\Studio.ico" "/out:$dir\GenerationStudio.exe" /r:System.Drawing.dll /r:System.dll /r:System.Core.dll /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll "/r:$dir\Microsoft.Web.WebView2.Core.dll" "/r:$dir\Microsoft.Web.WebView2.WinForms.dll" Studio.cs ReadyPopup.cs
        if ($LASTEXITCODE -ne 0){throw "Could not build $arch"}
    }
}finally{$zip.Dispose()}
}finally{Pop-Location}
