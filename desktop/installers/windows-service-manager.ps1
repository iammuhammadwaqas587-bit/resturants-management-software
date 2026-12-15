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
$InstallDir = "C:\ProgramData\SmartRestaurantOS"
$NodeExe = (Get-Command node).Source
$ServerScript = "$InstallDir\server.ts"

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
    if (-not (Test-Path $InstallDir)) {
      New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
    }

    # Use NSSM or New-Service
    $nssm = Get-Command nssm -ErrorAction SilentlyContinue
    if ($nssm) {
      & nssm install $ServiceName "$NodeExe" "npx tsx $ServerScript"
      & nssm set $ServiceName AppDirectory "$InstallDir"
      & nssm set $ServiceName AppStdout "$InstallDir\logs\service-out.log"
      & nssm set $ServiceName AppStderr "$InstallDir\logs\service-err.log"
      & nssm set $ServiceName Start SERVICE_AUTO_START
      Write-Host "Successfully installed $ServiceName via NSSM."
    } else {
      New-Service -Name $ServiceName -BinaryPathName "`"$NodeExe`" `"$ServerScript`"" -DisplayName "Smart Restaurant OS Local Server" -StartupType Automatic | Out-Null
      Write-Host "Successfully created native Windows Service $ServiceName."
    }
    Start-Service $ServiceName
    Write-Host "$ServiceName started successfully on port 3000."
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
