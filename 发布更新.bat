@echo off
chcp 65001 >nul
cd /d "%~dp0"

if exist "%USERPROFILE%\Apps\Git\cmd\git.exe" set "PATH=%USERPROFILE%\Apps\Git\cmd;%PATH%"

where git >nul 2>nul
if errorlevel 1 (
  for /d %%D in ("D:\Program Files\WorkBuddyAI\versions\*") do (
    if exist "%%D\resources\vendor\PortableGit\cmd\git.exe" set "PATH=%%D\resources\vendor\PortableGit\cmd;%%D\resources\vendor\PortableGit\mingw64\bin;%PATH%"
  )
)

set "NODEBIN=node"
where node >nul 2>nul
if errorlevel 1 (
  for /d %%D in ("%USERPROFILE%\.workbuddy-ai\binaries\node\versions\*") do (
    if exist "%%D\node.exe" set "NODEBIN=%%D\node.exe"
  )
)

"%NODEBIN%" scripts\publish.js %*
echo.
pause
