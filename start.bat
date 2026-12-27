@echo off
setlocal DisableDelayedExpansion
set "game=%~dp0play\Lingshan-Ferry-1.0.1.html"
if not exist "%game%" (
  echo Extract the entire archive before launching. The play folder is missing.
  exit /b 1
)
start "" "%game%"
