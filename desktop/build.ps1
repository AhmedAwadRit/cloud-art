# Builds the Windows app into dist\Cloud Art, and a zip of it to carry to another PC.
#   pwsh desktop\build.ps1      or      powershell -ExecutionPolicy Bypass -File desktop\build.ps1
# Needs two WebView2 SDK files. They come with Visual Studio; otherwise copy them into desktop\lib
# from the NuGet package Microsoft.Web.WebView2 (lib\net462 and runtimes\win-x64\native).
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot; $out = Join-Path $root 'dist\Cloud Art'
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$places = @("$PSScriptRoot\lib") + @(Resolve-Path "$env:ProgramW6432\Microsoft Visual Studio\*\*\Common7\IDE\PrivateAssemblies" -ErrorAction Ignore | ForEach-Object Path)
$sdk = $places | Where-Object { (Test-Path "$_\Microsoft.Web.WebView2.Core.dll") -and (Test-Path "$_\WebView2Loader.dll") } | Select-Object -First 1
if (-not $sdk) { throw 'Could not find Microsoft.Web.WebView2.Core.dll and WebView2Loader.dll. See the note at the top of this script.' }

if (Test-Path $out) { Remove-Item $out -Recurse -Force }
New-Item -ItemType Directory -Force $out | Out-Null
Copy-Item "$sdk\Microsoft.Web.WebView2.Core.dll", "$sdk\WebView2Loader.dll", "$PSScriptRoot\licences.txt" $out
Copy-Item "$root\sky" $out -Recurse
& $csc /nologo /target:winexe /platform:x64 /optimize+ "/out:$out\Cloud Art.exe" "/win32icon:$PSScriptRoot\icon.ico" "/win32manifest:$PSScriptRoot\app.manifest" `
  "/reference:$out\Microsoft.Web.WebView2.Core.dll" /reference:System.Windows.Forms.dll /reference:System.Drawing.dll "$PSScriptRoot\CloudArt.cs"
if ($LASTEXITCODE) { throw 'The compiler reported errors.' }
$zip = Join-Path $root 'dist\cloud-art-windows.zip'
Compress-Archive -Path $out -DestinationPath $zip -Force
'{0}  {1:n1} MB' -f $zip, ((Get-Item $zip).Length / 1MB)
