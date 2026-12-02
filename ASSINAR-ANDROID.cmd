@echo off
setlocal
cd /d "%~dp0"
if not exist "android\keystore.properties" (
 echo Configure android\keystore.properties com a chave de upload original.
 exit /b 1
)
call npm ci
if errorlevel 1 exit /b 1
call npm run android:sync
if errorlevel 1 exit /b 1
cd android
call gradlew.bat :app:bundleRelease
if errorlevel 1 exit /b 1
jarsigner -verify -verbose -certs "app\build\outputs\bundle\release\app-release.aab"
if errorlevel 1 exit /b 1
echo Confira se o resultado informa jar verified.
endlocal
