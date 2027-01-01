param([Parameter(Mandatory)][ValidateSet('doctor', 'install', 'uninstall')][string]$Action)
$ErrorActionPreference = 'Stop'

if ($Action -eq 'doctor') {
    if ((rustc -vV) -notcontains 'host: x86_64-pc-windows-msvc') {
        throw 'Use the x86_64-pc-windows-msvc Rust toolchain for the Windows x64 installer.'
    }
    $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
    $tools = & $vswhere -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
    if (!$tools) {
        throw 'Install Desktop development with C++ in Visual Studio Installer.'
    }
    Write-Host "MSVC x64 tools found in $tools"
    return
}

$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ycant'

if (Get-Process -Name ycant -ErrorAction SilentlyContinue) {
    throw 'Save your notes and close ycant before installing or uninstalling.'
}

if ($Action -eq 'install') {
    $version = (Get-Content -Raw src-tauri/tauri.conf.json | ConvertFrom-Json).version
    $program = (Resolve-Path "src-tauri/target/release/bundle/nsis/ycant_${version}_x64-setup.exe").Path
} else {
    $entry = Get-ItemProperty -LiteralPath $key
    $program = $entry.UninstallString.Trim('"')
    $app = Join-Path $entry.InstallLocation.Trim('"') 'ycant.exe'
}

$process = Start-Process -FilePath $program -ArgumentList '/S' -Wait -PassThru
if ($process.ExitCode -ne 0) {
    throw "ycant $Action failed with NSIS exit code $($process.ExitCode)"
}

if ($Action -eq 'install') {
    $entry = Get-ItemProperty -LiteralPath $key
    $app = Join-Path $entry.InstallLocation.Trim('"') 'ycant.exe'
    if ($entry.DisplayVersion -ne $version -or !(Test-Path -LiteralPath $app)) {
        throw "Expected ycant $version at $app"
    }
    Write-Host "Installed ycant $version at $app"
} else {
    if ((Test-Path -LiteralPath $key) -or (Test-Path -LiteralPath $app)) {
        throw "ycant is still installed at $app"
    }
    Write-Host 'Uninstalled ycant'
}
