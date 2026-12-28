$ErrorActionPreference = 'Stop'
$bundle = 'src-tauri/target/release/bundle/nsis'
$app = Join-Path $env:LOCALAPPDATA 'ycant/ycant.exe'
function Install-Ycant([string]$Version) {
    $package = Get-ChildItem "$bundle/*$Version*setup.exe"
    $process = Start-Process $package.FullName -ArgumentList '/S' -Wait -PassThru
    if ($process.ExitCode -ne 0 -or !(Test-Path $app)) {throw "Installation failed $Version"}
    $key = Get-ItemProperty 'HKCU:/Software/Microsoft/Windows/CurrentVersion/Uninstall/*' | Where-Object DisplayName -eq 'ycant'
    if ($key.DisplayVersion -ne $Version) {throw "Unexpected installed version $($key.DisplayVersion)"}
    Write-Host "Installed $Version"
}
Install-Ycant '0.0.9'
Install-Ycant (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
python tests/windows.py $app
if ($LASTEXITCODE) {throw 'WebView2 smoke failed'}
$remove = Join-Path (Split-Path $app) 'uninstall.exe'
Start-Process $remove -ArgumentList '/S' -Wait
Start-Sleep -Seconds 4
if (Test-Path $app) {throw 'Uninstall failed'}
Write-Host 'Uninstalled ycant'
