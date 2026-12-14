@echo off
setlocal EnableExtensions
title MG Group - Live Server & Mobile Tunnel
cd /d "%~dp0"

echo ==================================================
echo   MG Group - Local DB + Server + Mobile HTTPS
echo ==================================================
echo.

:: 1. Ensure Docker Desktop is running
echo [1/5] Checking Docker Desktop...
docker info >nul 2>&1
if %errorlevel% equ 0 (
    echo [OK] Docker is running.
    goto :check_postgres
)

set "DOCKER_DESKTOP=C:\Program Files\Docker\Docker\Docker Desktop.exe"
if not exist "%DOCKER_DESKTOP%" (
    echo [ERROR] Docker Desktop not found at "%DOCKER_DESKTOP%".
    pause
    exit /b 1
)

echo [INFO] Starting Docker Desktop...
start "" "%DOCKER_DESKTOP%"

set /a DOCKER_TRIES=0
:wait_docker
set /a DOCKER_TRIES+=1
if %DOCKER_TRIES% gtr 60 (
    echo [ERROR] Timed out waiting for Docker Engine.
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
echo [2/5] Starting PostgreSQL ^(mg-postgres on port 5433^)...
docker inspect mg-postgres >nul 2>&1
if %errorlevel% neq 0 (
    docker compose up -d postgres
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to create/start postgres container.
        pause
        exit /b 1
    )
    goto :wait_postgres
)

set "PG_RUNNING="
for /f "delims=" %%S in ('docker inspect -f "{{.State.Running}}" mg-postgres 2^>nul') do set "PG_RUNNING=%%S"
if /i "%PG_RUNNING%"=="true" (
    echo [OK] mg-postgres is already running.
) else (
    docker start mg-postgres >nul
    if %errorlevel% neq 0 (
        echo [ERROR] Failed to start mg-postgres.
        pause
        exit /b 1
    )
)

:wait_postgres
set /a PG_TRIES=0
:wait_pg_loop
set /a PG_TRIES+=1
if %PG_TRIES% gtr 30 (
    echo [ERROR] Timed out waiting for PostgreSQL.
    pause
    exit /b 1
)
docker exec mg-postgres pg_isready -h 127.0.0.1 -p 5432 >nul 2>&1
if %errorlevel% neq 0 (
    timeout /t 1 /nobreak >nul
    goto :wait_pg_loop
)
echo [OK] PostgreSQL is ready on localhost:5433.

echo.
echo [3/5] Applying Prisma migrations...
call npx prisma migrate deploy
if %errorlevel% neq 0 (
    echo [WARN] prisma migrate deploy returned an error. Check DB status if needed.
)

if not exist "dist\index.js" (
    echo [INFO] Building backend & frontend...
    call pnpm run build:all
)
if not exist "frontend\dist\index.html" (
    echo [INFO] Building frontend...
    call pnpm --filter frontend build
)

echo.
echo [4/5] Starting Backend + Frontend Server on http://127.0.0.1:3000 ...
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/ready' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel% equ 0 (
    echo [OK] Server is already running and ready on port 3000.
    goto :start_tunnel
)

start "MG Live Server (Port 3000)" cmd /k "cd /d ""%~dp0"" && node dist\index.js"

set /a SRV_TRIES=0
:wait_server
set /a SRV_TRIES+=1
if %SRV_TRIES% gtr 30 (
    echo [ERROR] Server on 127.0.0.1:3000 did not become ready. Check the "MG Live Server (Port 3000)" window!
    pause
    exit /b 1
)
timeout /t 1 /nobreak >nul
powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:3000/ready' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel% neq 0 (
    echo     Waiting for server /ready... ^(%SRV_TRIES%/30^)
    goto :wait_server
)
echo [OK] Server is ready on http://127.0.0.1:3000 !

:start_tunnel
echo.
echo [5/5] Opening Cloudflare HTTPS Tunnel for Mobile...
echo       Copy the https://....trycloudflare.com link below and open it on your phone!
echo       Keep BOTH this window and the Server window open while testing.
echo ==================================================
echo.
"C:\Program Files (x86)\cloudflared\cloudflared.exe" tunnel --url http://127.0.0.1:3000
pause
