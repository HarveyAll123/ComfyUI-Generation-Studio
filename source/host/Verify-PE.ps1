$ErrorActionPreference='Stop'
Set-Location -LiteralPath $PSScriptRoot
foreach($arch in 'x64','arm64'){
    $dir=if($arch -eq 'x64'){'..\bin'}else{'..\bin\arm64'}
    foreach ($file in 'GenerationStudio.exe','Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll','WebView2Loader.dll'){
        $path=Join-Path $dir $file
        $io=[IO.File]::OpenRead((Resolve-Path -LiteralPath $path))
        try{
            $reader=[System.Reflection.PortableExecutable.PEReader]::new($io)
            $hdr=$reader.PEHeaders
            $machine=$hdr.CoffHeader.Machine.ToString()
            $flags=$hdr.CorHeader.Flags
            $expected='I386'
            if($file -eq 'WebView2Loader.dll'){$expected=if($arch -eq 'x64'){'Amd64'}else{'Arm64'}}
            if($file -eq 'GenerationStudio.exe' -and $arch -eq 'x64'){$expected='Amd64'}
            Write-Output "$arch $file Machine=$machine CLR=$flags"
            if ($machine -ne $expected){throw "Incorrect PX architecture for $file"}
            if ($expected -eq 'I386' -and (([int]$flags -band 0x20002) -ne 0 -or ([int]$flags -band 1) -ne 1)){throw "Invalid IL architecture for $file"}
        }finally{$io.Dispose()}
    }
}
