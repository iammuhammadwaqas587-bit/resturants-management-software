# Smart Restaurant OS — Windows Service Manager & Background Host Setup
# Installs and manages the Smart Restaurant OS local server and PostgreSQL/PHP/Node background services.

<#
.SYNOPSIS
    Smart Restaurant OS Windows Background Service Installer
.DESCRIPTION
    Configures NSSM (Non-Sucking Service Manager) to run Smart Restaurant OS as a persistent Windows Service.
#>

[CmdletBinding()]
param(
  [Parameter(Mandatory=$false)]
  [string]$Action = "Install" # Install, Start, Stop, Remove, Status
)

$ErrorActionPreference = "Stop"
$ServiceName = "SmartRestaurantOS"
$AppInstallDir = "$env:ProgramFiles\Smart Restaurant OS"
$DataDir = "$env:ProgramData\SmartRestaurantOS\data"
$ElectronExe = Join-Path $AppInstallDir "Smart Restaurant OS.exe"
$ResourcesDir = Join-Path $AppInstallDir "resources"
$ServerBundle = Join-Path $ResourcesDir "dist-server\server.cjs"

function Test-Administrator {
  $currentUser = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
  return $currentUser.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

if (-not (Test-Administrator)) {
  Write-Error "This script must be run as Administrator to manage Windows Services."
  exit 1
}

switch ($Action.ToLower()) {
  "install" {
    Write-Host "Installing $ServiceName Windows Service..."
    if (-not (Test-Path $DataDir)) {
      New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
    }
    $LogDir = Join-Path $DataDir "logs"
    if (-not (Test-Path $LogDir)) {
      New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
    }

    if (-not (Test-Path $ElectronExe) -or -not (Test-Path $ServerBundle)) {
      Write-Error "Expected packaged installation at $AppInstallDir. Run SmartRestaurantSetup.exe first."
      exit 1
    }

    netsh advfirewall firewall delete rule name="Smart Restaurant OS Local Server" 2>$null | Out-Null
    netsh advfirewall firewall add rule name="Smart Restaurant OS Local Server" dir=in action=allow protocol=TCP localport=3000 profile=any enable=yes | Out-Null

    # Use NSSM (recommended) running Electron binary with ELECTRON_RUN_AS_NODE=1
    $nssm = Get-Command nssm -ErrorAction SilentlyContinue
    if ($nssm) {
      & nssm install $ServiceName "$ElectronExe" "`"$ServerBundle`""
      & nssm set $ServiceName AppDirectory "$ResourcesDir"
      & nssm set $ServiceName AppEnvironmentExtra "ELECTRON_RUN_AS_NODE=1" "NODE_ENV=production" "PORT=3000" "HOST=0.0.0.0" "SROS_APP_ROOT=$ResourcesDir" "SROS_DATA_DIR=$DataDir" "SROS_DIST_DIR=$ResourcesDir\dist"
      & nssm set $ServiceName AppStdout "$LogDir\service-out.log"
      & nssm set $ServiceName AppStderr "$LogDir\service-err.log"
      & nssm set $ServiceName Start SERVICE_AUTO_START
      Write-Host "Successfully installed $ServiceName via NSSM (no external Node.js required)."
    } else {
      Write-Warning "NSSM not found. Install NSSM for headless background service mode, or launch Smart Restaurant OS from the Start Menu."
      exit 1
    }
    Start-Service $ServiceName
    Write-Host "$ServiceName started successfully on 0.0.0.0:3000."
  }
  "start" {
    Start-Service $ServiceName
    Write-Host "$ServiceName started."
  }
  "stop" {
    Stop-Service $ServiceName
    Write-Host "$ServiceName stopped."
  }
  "remove" {
    Stop-Service $ServiceName -ErrorAction SilentlyContinue
    Remove-Service $ServiceName -ErrorAction SilentlyContinue
    Write-Host "$ServiceName removed."
  }
  "status" {
    Get-Service $ServiceName
  }
  default {
    Write-Host "Usage: .\windows-service-manager.ps1 -Action [Install|Start|Stop|Status|Remove]"
  }
}
