@echo off
REM Smart Restaurant OS — Android Capacitor Multi-Flavor APK Build Script (Windows)

set FLAVOR=%1
if "%FLAVOR%"=="" set FLAVOR=all
set BUILD_TYPE=%2
if "%BUILD_TYPE%"=="" set BUILD_TYPE=debug

echo ==========================================
echo Smart Restaurant OS — Android APK Builder
echo Target Flavor: %FLAVOR%
echo Build Type:    %BUILD_TYPE%
echo ==========================================

echo Building production web bundle...
call npm run build
if errorlevel 1 exit /b 1

if not exist dist_android mkdir dist_android

call npx cap sync android
if errorlevel 1 exit /b 1

if "%FLAVOR%"=="all" (
    call :build_flavor pos
    call :build_flavor kds
    call :build_flavor waiter
    call :build_flavor customer
) else (
    call :build_flavor %FLAVOR%
)

echo.
echo Android APK build completed. Outputs in dist_android\:
dir /b dist_android
exit /b 0

:build_flavor
set F=%1
echo.
echo ^>^>^> Assembling APK Flavor: %F% (%BUILD_TYPE%) ...
pushd android
call gradlew.bat assemble%F%%BUILD_TYPE%
set GRADLE_EXIT=%errorlevel%
popd
if not "%GRADLE_EXIT%"=="0" exit /b %GRADLE_EXIT%

if exist "android\app\build\outputs\apk\%F%\%BUILD_TYPE%\app-%F-%BUILD_TYPE%.apk" (
    copy /Y "android\app\build\outputs\apk\%F%\%BUILD_TYPE%\app-%F-%BUILD_TYPE%.apk" "dist_android\SmartRestaurant-%F-%BUILD_TYPE%.apk" >nul
    echo Built: dist_android\SmartRestaurant-%F-%BUILD_TYPE%.apk
) else if exist "android\app\build\outputs\apk\%F%\%BUILD_TYPE%\app-%F-%BUILD_TYPE%-unsigned.apk" (
    copy /Y "android\app\build\outputs\apk\%F%\%BUILD_TYPE%\app-%F-%BUILD_TYPE%-unsigned.apk" "dist_android\SmartRestaurant-%F-%BUILD_TYPE%-unsigned.apk" >nul
    echo Built unsigned: dist_android\SmartRestaurant-%F-%BUILD_TYPE%-unsigned.apk
)
exit /b 0
