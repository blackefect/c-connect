# Baut den Windows-Installer (NSIS) direkt unter Windows – für den GitHub-Runner (.github/workflows/build.yml)
# bzw. den GitLab-Runner „windows“, läuft aber auch von Hand in einer PowerShell im Repo:
#   powershell -ExecutionPolicy Bypass -File packaging\windows\ci-build.ps1
# Voraussetzungen: Rust (MSVC), Visual Studio Build Tools mit Windows SDK (signtool).
# Die Tauri-CLI installiert das Skript bei Bedarf selbst.
#
# Signatur (Authenticode): Umgebungsvariablen WIN_SIGN_PFX_B64 (PFX-Datei als Base64) und
# WIN_SIGN_PFX_PASS. Fehlen sie, bleibt der Installer unsigniert.
# Wie packaging/build-windows.sh: vm-remote und c-connect.exe vor dem Bündeln signieren,
# danach ohne Binär-Patching bündeln (sonst bricht die Signatur) und das Setup signieren.
# Hinweis: Windows PowerShell 5.1 – Programme schreiben Fortschritt nach stderr, deshalb kein
# $ErrorActionPreference = 'Stop'; Fehler werden über $LASTEXITCODE geprüft.

$ErrorActionPreference = 'Continue'
Set-Location (Join-Path $PSScriptRoot '..\..')
$root = (Get-Location).Path

function Run([string]$exe, [string[]]$argv) {
  Write-Host "> $exe $($argv -join ' ')"
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "$exe beendet mit Fehler $LASTEXITCODE" }
}

$ver = ((Select-String -Path Cargo.toml -Pattern '^version = "(.+)"' | Select-Object -First 1).Matches[0].Groups[1].Value)
$T = 'x86_64-pc-windows-msvc'
Write-Host "C-Connect $ver für $T"

# 8 GB RAM auf dem Runner: weniger parallele Jobs und „thin“-LTO (wie build-windows.sh)
$ramGb = [math]::Floor((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / 1GB)
if ($ramGb -lt 12) {
  if (-not $env:CARGO_BUILD_JOBS) { $env:CARGO_BUILD_JOBS = '2' }
  if (-not $env:CARGO_PROFILE_RELEASE_LTO) { $env:CARGO_PROFILE_RELEASE_LTO = 'thin' }
}

if (-not (Get-Command cargo-tauri -ErrorAction SilentlyContinue)) {
  Run cargo @('install', 'tauri-cli', '--version', '^2', '--locked')
}

# ---------- Signatur vorbereiten ----------
$pfx = $null; $signtool = $null; $thumb = $null
if ($env:WIN_SIGN_PFX_B64 -and $env:WIN_SIGN_PFX_PASS) {
  $pfx = Join-Path $env:TEMP "c-connect-sign-$PID.pfx"
  [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:WIN_SIGN_PFX_B64))
  $cert = New-Object Security.Cryptography.X509Certificates.X509Certificate2($pfx, $env:WIN_SIGN_PFX_PASS)
  $thumb = $cert.Thumbprint
  $kits = "${env:ProgramFiles(x86)}\Windows Kits\10\bin"
  $signtool = Get-ChildItem $kits -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
  if (-not $signtool) { throw "signtool.exe nicht gefunden (Windows SDK unter $kits)" }
  Write-Host "Signiere mit Zertifikat $($cert.Subject) ($thumb)"
} else {
  Write-Warning 'Keine Signaturdaten (WIN_SIGN_PFX_B64/WIN_SIGN_PFX_PASS) – der Installer bleibt unsigniert.'
}

function Sign([string]$file) {
  if (-not $pfx) { return }
  $base = @('sign', '/f', $pfx, '/p', $env:WIN_SIGN_PFX_PASS, '/fd', 'sha256', '/d', 'C-Connect',
            '/du', 'https://github.com/blackefect/c-connect')
  & $signtool @($base + @('/tr', 'http://timestamp.digicert.com', '/td', 'sha256', $file)) | Out-Null
  if ($LASTEXITCODE -ne 0) {
    Write-Warning 'Zeitstempeldienst nicht erreichbar – signiere ohne Zeitstempel'
    & $signtool @($base + @($file)) | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "Signieren fehlgeschlagen: $file" }
  }
  $sig = Get-AuthenticodeSignature $file
  if (-not $sig.SignerCertificate -or $sig.SignerCertificate.Thumbprint -ne $thumb) { throw "Signatur fehlt: $file" }
  Write-Host "signiert: $(Split-Path $file -Leaf)"
}

try {
  $extbin = '{"bundle":{"externalBin":["binaries/vm-remote"]}}'
  $cfg = Join-Path $env:TEMP "c-connect-extbin-$PID.json"
  [IO.File]::WriteAllText($cfg, $extbin)

  # RDP/VNC-Modul bauen und signieren; Tauri installiert es neben das Programm
  Run cargo @('build', '--release', '--locked', '--target', $T, '--manifest-path', 'remote\Cargo.toml')
  New-Item -ItemType Directory -Force binaries | Out-Null
  Copy-Item "remote\target\$T\release\vm-remote.exe" "binaries\vm-remote-$T.exe" -Force
  Sign "$root\binaries\vm-remote-$T.exe"

  # Programm bauen, signieren, dann bündeln
  Run cargo @('tauri', 'build', '--target', $T, '--no-bundle', '--config', $cfg)
  Sign "$root\target\$T\release\c-connect.exe"
  Remove-Item "target\$T\release\bundle\nsis\*.exe" -ErrorAction SilentlyContinue
  Run cargo @('tauri', 'bundle', '--target', $T, '--bundles', 'nsis', '--no-binary-patching', '--config', $cfg)

  New-Item -ItemType Directory -Force dist | Out-Null
  foreach ($f in Get-ChildItem "target\$T\release\bundle\nsis\*.exe") {
    Sign $f.FullName
    Copy-Item $f.FullName dist\ -Force
    Write-Host "-> dist\$($f.Name)"
  }
  if ($pfx) {
    # öffentliches Zertifikat zum Importieren („Vertrauenswürdige Herausgeber“)
    [IO.File]::WriteAllBytes("$root\dist\C-Connect-Codesigning.cer", $cert.Export('Cert'))
  }
  Get-ChildItem dist | Format-Table Name, Length
} finally {
  if ($pfx) { Remove-Item $pfx -Force -ErrorAction SilentlyContinue }
  if ($cfg) { Remove-Item $cfg -Force -ErrorAction SilentlyContinue }
}
