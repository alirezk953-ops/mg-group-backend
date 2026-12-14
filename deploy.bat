# Deployment script for Windows
@echo off
setlocal enabledelayedexpansion

echo.
echo 🚀 Building Docker images...
docker compose -f docker-compose.yml build
if errorlevel 1 (
    echo ❌ Build failed!
    exit /b 1
)

echo.
echo 📦 Starting services...
docker compose -f docker-compose.yml up -d
if errorlevel 1 (
    echo ❌ Container startup failed!
    exit /b 1
)

echo.
echo ⏳ Waiting for PostgreSQL to be ready...
timeout /t 10 /nobreak

echo.
echo 🗄️ Running database migrations...
docker compose exec -T backend npx prisma migrate deploy
if errorlevel 1 (
    echo ⚠️ Migration warning (database might already be migrated)
)

echo.
echo ✅ Deployment complete!
echo.
echo 🌐 Access your application:
echo    Frontend: http://localhost
echo    Backend API: http://localhost:3000
echo    Health Check: http://localhost:3000/health
echo.
echo 📊 View logs:
echo    All: docker compose logs -f
echo    Backend: docker compose logs -f backend
echo    Database: docker compose logs -f postgres
echo.
echo 🛑 To stop:
echo    docker compose down
echo.
echo 🗑️ To remove all data:
echo    docker compose down -v
echo.
pause
