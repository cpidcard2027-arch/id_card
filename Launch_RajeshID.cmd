@echo off
setlocal EnableExtensions DisableDelayedExpansion
title RajeshID - Local demo
echo Opening RajeshID on this PC...
pushd "%~dp0" || goto :folder_error
for %%F in (launch.mjs api\server.ts web\index.html shared\fields.js vendor\jszip\jszip.cjs vendor\jpeg-js\index.js) do if not exist "%%F" goto :folder_error
set "NODE="
call :check_node "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe"
if not defined NODE call :check_node "%ProgramFiles%\nodejs\node.exe"
if not defined NODE for %%N in (node.exe) do if not "%%~$PATH:N"=="" call :check_node "%%~$PATH:N"
if not defined NODE goto :node_error
if not defined RAJESHID_PORT set "RAJESHID_PORT=4836"
set "RAJESHID_TEST=0"
"%NODE%" "%~dp0launch.mjs"
if errorlevel 1 goto :failed
popd
exit /b 0

:check_node
if not exist "%~1" exit /b 0
"%~1" -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>24||(a===24&&b>=12)?0:1)" >nul 2>&1
if not errorlevel 1 set "NODE=%~1"
exit /b 0

:folder_error
echo RajeshID could not find its application files.
echo Extract the entire project folder before running Launch_RajeshID.cmd.
goto :failed

:node_error
echo This demo needs Node.js 24.12 or newer.
echo Install the LTS edition from https://nodejs.org/ and reopen the launcher.

:failed
echo Check the message above. Your saved records have not been removed.
if not "%RAJESHID_NO_OPEN%"=="1" pause
exit /b 1
