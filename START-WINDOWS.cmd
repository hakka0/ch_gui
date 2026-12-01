@echo off
setlocal
pushd "%~dp0" || exit /b 1
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22 or newer from https://nodejs.org/ and reopen this file.
  popd
  pause
  exit /b 1
)
node launch.mjs %*
set "launch_status=%errorlevel%"
popd
if not "%launch_status%"=="0" pause
exit /b %launch_status%
