<?php

namespace App\Modules\Settings\Http\Controllers;

use App\Services\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class DesktopShellController
{
    public function shellInfo(Request $request): JsonResponse
    {
        $serviceScript = $this->renderServiceScript();
        $nsisScript = $this->renderNsisScript();

        return ApiResponse::ok([
            'app_version' => '1.0.0',
            'electron_supported' => true,
            'windows_service_command' => 'powershell -ExecutionPolicy Bypass -File .\windows-service-manager.ps1 -Action Install',
            'nsis_config_preview' => $nsisScript,
        ]);
    }

    public function downloadArtifact(Request $request, string $artifact): Response|JsonResponse
    {
        $allowed = ['service_script', 'nsis_script', 'electron_config'];
        if (!in_array($artifact, $allowed, true)) {
            return ApiResponse::error('NOT_FOUND', 'Desktop artifact not found.', 404);
        }

        $map = [
            'service_script' => ['filename' => 'windows-service-manager.ps1', 'body' => $this->renderServiceScript()],
            'nsis_script' => ['filename' => 'SmartRestaurantSetup.nsi', 'body' => $this->renderNsisScript()],
            'electron_config' => ['filename' => 'electron-builder.json', 'body' => $this->renderElectronBuilderConfig()],
        ];

        $chosen = $map[$artifact];

        return response($chosen['body'], 200, [
            'Content-Type' => 'text/plain; charset=UTF-8',
            'Content-Disposition' => 'attachment; filename="' . $chosen['filename'] . '"',
        ]);
    }

    private function renderServiceScript(): string
    {
        return <<<'PS1'
# Smart Restaurant OS — Windows Service Manager & Background Host Setup
[CmdletBinding()]
param([string]$Action = "Install")

$ServiceName = "SmartRestaurantOS"
$InstallDir = "C:\ProgramData\SmartRestaurantOS"
$NodeExe = (Get-Command node).Source
$ServerScript = "$InstallDir\server.ts"

if ($Action.ToLower() -eq "install") {
    Write-Host "Installing $ServiceName Windows Service..."
    New-Service -Name $ServiceName -BinaryPathName "`"$NodeExe`" `"$ServerScript`"" -DisplayName "Smart Restaurant OS Local Server" -StartupType Automatic
    Start-Service $ServiceName
    Write-Host "$ServiceName started successfully on port 3000."
}
PS1;
    }

    private function renderNsisScript(): string
    {
        return <<<'NSI'
; Smart Restaurant OS — NSIS Windows Installer Script Template (.nsi)
!define APPNAME "Smart Restaurant OS"
!define COMPANYNAME "Smart Restaurant OS"
!define DESCRIPTION "Commercial Restaurant Management System"
!define VERSION "1.0.0"

OutFile "SmartRestaurantSetup.exe"
InstallDir "$PROGRAMFILES64\SmartRestaurantOS"
RequestExecutionLevel admin

Page directory
Page instfiles

Section "Install"
  SetOutPath "$INSTDIR"
  File /r "dist\*.*"
  File "server.ts"
  File "package.json"
  CreateDirectory "$SMPROGRAMS\Smart Restaurant OS"
  CreateShortcut "$SMPROGRAMS\Smart Restaurant OS\Smart Restaurant OS.lnk" "$INSTDIR\desktop\electron\main.js"
  CreateShortcut "$DESKTOP\Smart Restaurant OS.lnk" "$INSTDIR\desktop\electron\main.js"
  WriteUninstaller "$INSTDIR\uninstall.exe"
SectionEnd
NSI;
    }

    private function renderElectronBuilderConfig(): string
    {
        return <<<'JSON'
{
  "productName": "Smart Restaurant OS",
  "appId": "com.smartrestaurant.os",
  "directories": {
    "output": "dist_electron",
    "buildResources": "desktop/assets"
  },
  "files": [
    "dist/**/*",
    "server.ts",
    "package.json",
    "desktop/electron/**/*",
    "desktop/preload/**/*"
  ],
  "win": {
    "target": [{ "target": "nsis", "arch": ["x64"] }],
    "icon": "desktop/assets/icon.ico"
  }
}
JSON;
    }
}
