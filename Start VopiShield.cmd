@echo off
cd /d "%~dp0"
if not exist node_modules\.bin\electron.cmd goto deps
if exist node_modules\ffmpeg-static\ffmpeg.exe goto check
:deps
call npm ci
if errorlevel 1 goto failed
:check
if not exist build\VopiRecorder.exe goto native
if not exist build\VopiShieldGuard.exe goto native
if not exist build\VopiCameraSetup.exe goto native
if exist build\VopiCapture.node goto ui
:native
call npm run build:native
if errorlevel 1 goto failed
:ui
if not exist dist\main\index.js (
  call npm run build
  if errorlevel 1 goto failed
)
call npm start
if not errorlevel 1 exit /b 0
:failed
echo Could not launch VopiShield. Check the messages above.
pause
