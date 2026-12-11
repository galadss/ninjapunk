@echo off
rem Servidor multiplayer do ninjapunk (porta 8787). Deixe esta janela aberta enquanto joga online.
cd /d "%~dp0"
if not exist node_modules\ws (
  echo Instalando dependencias...
  call npm install
)
call npm run server
pause
