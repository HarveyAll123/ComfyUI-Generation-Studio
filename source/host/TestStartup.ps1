$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
$dir=(New-Item -ItemType Directory -Path (Join-Path $PSScriptRoot ('coldtest-'+[Guid]::NewGuid().ToString('N').Substring(0,6))) -Force).FullName
$cs="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
Get-ChildItem -LiteralPath '..\bin' -File | Where-Object { $_.Extension -in '.ico','.dll','.config' } | Copy-Item -Destination $dir
& $cs /nologo /t:winexe /platform:x64 "/out:$dir\MockComfy.exe" MockComfy.cs
if ($LASTEXITCODE -ne 0){throw 'Stub failed'}
$live=Get-Content -LiteralPath '.\Studio.cs' -Raw
$harness=$live.Replace('"Local.GenerationStudio"','"Local.GenerationStudio.ColdTest"').Replace('if(Verify)return;','if(Verify && !path.EndsWith("MockComfy.exe"))return;').Replace('if(Studio.Verify){Help("Offline"','if(false){Help("Offline"').Replace('@"..\host\proof"','@"test-only"')
$harness | Set-Content -LiteralPath "$dir\StudioHarness.cs" -Encoding utf8
& $cs /nologo /t:winexe /optimize+ /codepage:65001 /platform:x64 /win32manifest:Studio.manifest "/win32icon:$dir\Studio.ico" "/out:$dir\GenerationStudio.exe" /r:System.Drawing.dll /r:System.dll /r:System.Core.dll /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:System.Windows.Forms.dll "/r:$dir\Microsoft.Web.WebView2.Core.dll" "/r:$dir\Microsoft.Web.WebView2.WinForms.dll" "$dir\StudioHarness.cs" ReadyPopup.cs
if ($LASTEXITCODE -ne 0){throw 'Harness failed'}
$listener=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,0)
$listener.Start()
$port=$listener.LocalEndpoint.Port
$listener.Stop()
$port | Set-Content -LiteralPath "$dir\port.txt"
@("Port=$port","Launcher=$dir\MockComfy.exe","Root=$dir") | Set-Content -LiteralPath "$dir\studio.ini" -Encoding utf8
$one=Start-Process -FilePath "$dir\GenerationStudio.exe" -ArgumentList '--verify' -WindowStyle Hidden -PassThru
Start-Sleep -Milliseconds 160
$two=Start-Process -FilePath "$dir\GenerationStudio.exe" -ArgumentList '--verify' -WindowStyle Hidden -PassThru
if(!$two.WaitForExit(5000)){throw 'Second process should have exited'}
if(!$one.WaitForExit(18800)){throw 'Startup failed'}
if($one.ExitCode -ne 0 -or $two.ExitCode -ne 0){Get-Content -LiteralPath "$dir\test-only\checks.txt";throw 'Return codes unexpected'}
$starts=@(Get-Content -LiteralPath "$dir\starts.txt")
if($starts.Count -ne 1){throw 'Duplicate launch'}
Get-Content -LiteralPath "$dir\test-only\checks.txt"
"Startup verified, $($starts.Count) backend launch for 2 concurrent instances."
