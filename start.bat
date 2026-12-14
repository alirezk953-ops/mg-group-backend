@echo off
title MG Group Order System
cd /d "%~dp0"
echo Starting Backend (Port 3000)...
start "MG Backend (Port 3000)" cmd /k "pnpm run dev"

echo Starting Frontend (Port 5173)...
cd /d "%~dp0frontend"
start "MG Frontend (Port 5173)" cmd /k "pnpm run dev"

echo Opening Browser in 3 seconds...
ping -n 4 127.0.0.1 >nul
start http://localhost:5173
