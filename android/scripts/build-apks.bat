@echo off
REM Smart Restaurant OS — Android Capacitor Multi-Flavor APK Build Script (Windows)

set FLAVOR=%1
if "%FLAVOR%"=="" set FLAVOR=all
set BUILD_TYPE=%2
if "%BUILD_TYPE%"=="" set BUILD_TYPE=release

echo ==========================================
echo Smart Restaurant OS — Android APK Builder
echo Target Flavor: %FLAVOR%
echo Build Type:    %BUILD_TYPE%
echo ==========================================

if not exist dist (
    echo Compiling React Vite distribution...
    call npm run build
)

if not exist dist_android mkdir dist_android

if "%FLAVOR%"=="all" (
    call :build_flavor pos
    call :build_flavor kds
    call :build_flavor waiter
    call :build_flavor customer
) else (
    call :build_flavor %FLAVOR%
)

echo.
echo Android packaging script completed.
exit /b 0

:build_flavor
set F=%1
echo.
echo >>> Packaging APK Flavor: %F% ...
copy /Y "android\flavors\%F%\capacitor.config.json" "capacitor.config.json" >nul
call npx cap sync android
if exist "android\gradlew.bat" (
    cd android
    call gradlew.bat assemble%F%%BUILD_TYPE%
    cd ..
)
exit /b 0
