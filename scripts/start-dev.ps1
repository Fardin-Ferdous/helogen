# One-click local start: checks Docker, installs packages (first time), makes local secrets,
# starts the database, creates tables, then runs the website at http://localhost:3000.
# Everything shown here is also saved in logs\ so problems can be read later.
$ErrorActionPreference = 'Continue'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
New-Item -ItemType Directory -Force logs | Out-Null
$log = Join-Path $root 'logs\setup.log'
Set-Content -Path $log -Value "=== start $(Get-Date -Format s) ===" -Encoding UTF8

function Write-Log([string]$line, [string]$file = $log) {
  Add-Content -Path $file -Value $line -Encoding UTF8
}

# Runs one command, shows its output, saves it to the log, and returns ONLY its exit code.
# (In PowerShell anything a function prints becomes part of its return value, so output
# goes straight to the screen with Out-Host instead.)
function Run-Step([string]$title, [string]$command) {
  Write-Host "`n=== $title ===" -ForegroundColor Cyan
  Write-Log "`n=== $title ==="
  cmd /c "$command 2>&1" | ForEach-Object { Write-Log "$_"; "$_" } | Out-Host
  return [int]$LASTEXITCODE
}
function Stop-WithError([string]$message) {
  Write-Host "`n$message" -ForegroundColor Red
  Write-Log "ERROR: $message"
  Read-Host "`nPress Enter to close"
  exit 1
}

cmd /c "docker info >nul 2>&1"
if ($LASTEXITCODE -ne 0) { Stop-WithError 'Docker Desktop is not running. Open it, wait until it says "Running", then double-click start-dev.cmd again.' }

# Every start: quick when nothing changed, and links new project packages after an update.
if ((Run-Step 'Checking packages (first time takes a few minutes)' 'npm install --no-audit --no-fund') -ne 0) { Stop-WithError 'npm install failed. See logs\setup.log.' }
# Security check of installed packages (does not stop the start). Report: logs\audit.txt
$null = Run-Step 'Checking packages for known security problems' 'npm audit --omit=dev > logs\audit.txt 2>&1 & type logs\audit.txt'
if (-not (Test-Path '.env')) {
  if ((Run-Step 'Making local passwords' 'npm run dev:secrets') -ne 0) { Stop-WithError 'Could not create .env. See logs\setup.log.' }
} else {
  # Adds keys that newer phases need, keeping every existing value.
  if ((Run-Step 'Checking local passwords' 'npm run dev:secrets -- --fill') -ne 0) { Stop-WithError 'Could not update .env. See logs\setup.log.' }
}
if ((Run-Step 'Starting database and cache' 'npm run db:up') -ne 0) { Stop-WithError 'Docker could not start the database. See logs\setup.log.' }

$ok = $false
for ($i = 1; $i -le 20; $i++) {
  if ((Run-Step "Creating tables (try $i)" 'npm run db:migrate') -eq 0) { $ok = $true; break }
  Start-Sleep -Seconds 3
}
if (-not $ok) { Stop-WithError 'The database did not answer. See logs\setup.log.' }

if ((Run-Step 'Building colours' 'npm run tokens') -ne 0) { Stop-WithError 'Colour build failed. See logs\setup.log.' }
# Development only: a small test team for the back office, signed in with test links (no security key needed).
$null = Run-Step 'Test staff for the back office' 'npm run dev:staff'
# No made-up trades or test strategies any more (owner, 2026-12-08: real system only). db:up also starts ClamAV.
$env:ADMIN_DEV_LOGIN = 'true'

# Development only: emails (confirm links, reset links) are also written here.
$env:DEV_MAIL_FILE = Join-Path $root 'logs\dev-mail.log'
Write-Host "`n=== Starting: website http://localhost:3000 and back office http://localhost:3100 (keep this window open) ===" -ForegroundColor Green
$devLog = Join-Path $root 'logs\dev.log'
Set-Content -Path $devLog -Value "=== dev $(Get-Date -Format s) ===" -Encoding UTF8
cmd /c "npm run dev:all 2>&1" | ForEach-Object { Write-Log "$_" $devLog; "$_" } | Out-Host
Read-Host "`nThe website stopped. Press Enter to close"
