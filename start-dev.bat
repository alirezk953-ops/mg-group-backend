@echo off
setlocal EnableExtensions
title MG Group - Unified Dev Launcher
cd /d "%~dp0"

echo ==================================================
echo   MG Group - Unified Development Environment
echo ==================================================
echo.

:: 1. Ensure Docker Engine is running
echo [1/3] Checking Docker Desktop...
docker info >nul 2>&1
if %errorlevel% equ 0 (
    echo [OK] Docker is already running.
    goto :check_postgres
)

set "DOCKER_DESKTOP=C:\Program Files\Docker\Docker\Docker Desktop.exe"
if not exist "%DOCKER_DESKTOP%" (
    echo [ERROR] Docker is not running and Docker Desktop was not found at:
    echo         "%DOCKER_DESKTOP%"
    echo         Please start Docker manually and try again.
    pause
    exit /b 1
)

echo [INFO] Starting Docker Desktop...
start "" "%DOCKER_DESKTOP%"

set /a DOCKER_TRIES=0
:wait_docker
set /a DOCKER_TRIES+=1
if %DOCKER_TRIES% gtr 60 (
    echo [ERROR] Timed out waiting for Docker Engine to start.
    pause
    exit /b 1
)
timeout /t 2 /nobreak >nul
docker info >nul 2>&1
if %errorlevel% neq 0 (
    echo     Waiting for Docker Engine... ^(%DOCKER_TRIES%/60^)
    goto :wait_docker
)
echo [OK] Docker Engine is ready.

:check_postgres
echo.
echo [2/3] Checking PostgreSQL container ^(mg-postgres on port 5433^)...
docker inspect mg-postgres >nul 2>&1
if %errorlevel% neq 0 (
    echo [INFO] Container mg-postgres not found. Creating via docker compose...
    docker compose up -d postgres
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to start postgres service via docker compose.
        pause
        exit /b 1
    )
    goto :wait_postgres
)

set "PG_RUNNING="
for /f "delims=" %%S in ('docker inspect -f "{{.State.Running}}" mg-postgres 2^>nul') do set "PG_RUNNING=%%S"
if /i "%PG_RUNNING%"=="true" (
    echo [OK] Container mg-postgres is already running.
) else (
    echo [INFO] Starting existing mg-postgres container...
    docker start mg-postgres >nul
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to start mg-postgres container.
        pause
        exit /b 1
    )
)

:wait_postgres
set /a PG_TRIES=0
:wait_pg_loop
set /a PG_TRIES+=1
if %PG_TRIES% gtr 30 (
    echo [ERROR] Timed out waiting for PostgreSQL to accept connections.
    pause
    exit /b 1
)
docker exec mg-postgres pg_isready -h 127.0.0.1 -p 5432 >nul 2>&1
if %errorlevel% neq 0 (
    echo     Waiting for PostgreSQL on port 5433... ^(%PG_TRIES%/30^)
    timeout /t 1 /nobreak >nul
    goto :wait_pg_loop
)
echo [OK] PostgreSQL is ready on localhost:5433.

echo.
echo [3/3] Starting Backend ^(port 3000^) and Frontend ^(port 5173^)...
echo       Press Ctrl+C to stop both servers.
echo       Frontend: http://localhost:5173
echo       Backend:  http://localhost:3000
echo ==================================================
echo.

start "" /b cmd /c "timeout /t 5 /nobreak >nul && start http://localhost:5173"
call pnpm -r --parallel --stream dev

echo.
echo [INFO] Dev servers stopped.
pause
