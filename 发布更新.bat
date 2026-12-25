@echo off
rem IMPORTANT: Keep this BAT file 100% ASCII and CRLF line endings.
rem Do NOT write Chinese comments/text inside a BAT unless saved in GBK/ANSI;
rem otherwise CMD parses it before chcp 65001 takes effect and produces garbled text.
chcp 65001 >nul
cd /d "%~dp0"

rem --- Locate git ---
if exist "%USERPROFILE%\Apps\Git\cmd\git.exe" set "PATH=%USERPROFILE%\Apps\Git\cmd;%PATH%"
where git >nul 2>nul
if errorlevel 1 (
  for /d %%R in ("%USERPROFILE%\.workbuddy" "%USERPROFILE%\.workbuddy-ai") do (
    for /d %%D in ("%%R\binaries\PortableGit\versions\*") do (
      if exist "%%D\cmd\git.exe" set "PATH=%%D\cmd;%%D\mingw64\bin;%PATH%"
    )
  )
)
if exist "C:\Program Files\Git\cmd\git.exe" (
  where git >nul 2>nul || set "PATH=C:\Program Files\Git\cmd;%PATH%"
)
for /d %%D in ("D:\Program Files\WorkBuddyAI\versions\*") do (
  if exist "%%D\resources\vendor\PortableGit\cmd\git.exe" set "PATH=%%D\resources\vendor\PortableGit\cmd;%%D\resources\vendor\PortableGit\mingw64\bin;%PATH%"
)

rem --- Locate node ---
set "NODEBIN=node"
where node >nul 2>nul
if errorlevel 1 (
  set "NODEBIN="
  for /d %%R in ("%USERPROFILE%\.workbuddy" "%USERPROFILE%\.workbuddy-ai") do (
    for /d %%D in ("%%R\binaries\node\versions\*") do (
      if exist "%%D\node.exe" set "NODEBIN=%%D\node.exe"
    )
  )
)
if not defined NODEBIN set "NODEBIN=node"

"%NODEBIN%" scripts\publish.js %*
echo.
pause
