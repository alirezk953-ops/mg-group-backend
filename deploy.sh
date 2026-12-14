#!/bin/bash
# Deployment guide for MG Group Order System

echo "🚀 Building Docker images..."
docker compose -f docker-compose.yml build

echo "📦 Starting services with postgres health check..."
docker compose -f docker-compose.yml up -d

# Wait for database to be ready
echo "⏳ Waiting for PostgreSQL to be ready..."
sleep 10

echo "🗄️ Running database migrations..."
docker compose exec -T backend npx prisma migrate deploy

echo "🌱 Seeding database (optional)..."
# docker compose exec -T backend npx ts-node seed-mggroup.ts

echo "✅ Deployment complete!"
echo ""
echo "🌐 Access your application:"
echo "   Frontend: http://localhost"
echo "   Backend API: http://localhost:3000"
echo "   Health Check: http://localhost:3000/health"
echo ""
echo "📊 View logs:"
echo "   All: docker compose logs -f"
echo "   Backend: docker compose logs -f backend"
echo "   Database: docker compose logs -f postgres"
echo ""
echo "🛑 To stop:"
echo "   docker compose down"
echo ""
echo "🗑️ To remove all data:"
echo "   docker compose down -v"
