param(
    [string]$Icon = '',
    [switch]$Test
)
$ErrorActionPreference = 'Stop'
$Compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $Compiler -PathType Leaf)){throw 'The Windows .NET Framework x64 C# compiler is required.'}
if (!$Icon){
    $candidates=@(
        (Join-Path $PSScriptRoot '..\bin\Studio.ico'),
        (Join-Path $PSScriptRoot '..\..\windows\x64\Studio.ico'),
        (Join-Path $env:LOCALAPPDATA 'GenerationStudio\bin\Studio.ico')
    )
    $Icon=$candidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (!$Icon){throw 'Build the host first or pass -Icon with the path to Studio.ico.'}
}
$Icon = (Resolve-Path -LiteralPath $Icon).Path
Push-Location -LiteralPath $PSScriptRoot
try {
    $CommonArgs = @('/nologo', '/platform:anycpu','/optimize+','/codepage:65001',
        '/win32manifest:SetupStudio.manifest', "/win32icon:$Icon", '/r:System.dll',
        '/r:System.Core.dll','/r:System.Windows.Forms.dll','/r:System.Management.dll',
        '/r:System.Drawing.dll','/r:Microsoft.CSharp.dll')
    if ($Test) {
        & $Compiler @CommonArgs /target:exe /main:SetupTests /out:SetupTests.exe Installer.cs SetupStudio.cs SetupTests.cs
        if ($LASTEXITCODE -ne 0) { throw 'Test build failed.' }
        & '.\SetupTests.exe'
        if ($LASTEXITCODE -ne 0) { throw 'Sandbox tests failed.' }
    } else {
        & $Compiler @CommonArgs /target:winexe /out:SetupStudio.exe Installer.cs SetupStudio.cs
        if ($LASTEXITCODE -ne 0) { throw 'Setup build failed.' }
        Get-FileHash -LiteralPath '.\SetupStudio.exe' -Algorithm SHA256
    }
} finally {
    Pop-Location
}
