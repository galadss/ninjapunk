@echo off
setlocal
title NinjaPunk
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js nao foi encontrado.
  echo  Instale a versao LTS em https://nodejs.org e rode este arquivo de novo.
  echo.
  start "" https://nodejs.org
  pause
  exit /b 1
)

for /f "tokens=1 delims=." %%v in ('node -p "process.versions.node"') do set NODE_MAJOR=%%v
if %NODE_MAJOR% LSS 20 (
  echo.
  echo  Seu Node.js e antigo demais para o Vite 8. Instale a versao LTS em https://nodejs.org
  echo.
  start "" https://nodejs.org
  pause
  exit /b 1
)

if not exist node_modules\ws (
  echo Instalando dependencias, so na primeira vez...
  call npm install
  if errorlevel 1 (
    echo.
    echo  O npm install falhou. Veja a mensagem acima.
    pause
    exit /b 1
  )
)

rem servidor multiplayer (porta 8787) numa janela propria, para o JOGAR ONLINE do lobby
start "NinjaPunk servidor online" /min cmd /c "npm run server"

echo.
echo  Abrindo http://localhost:5173 ... feche esta janela para parar o servidor.
echo.
call npm run dev -- --open
pause
