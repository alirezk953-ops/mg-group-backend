# Multi-stage build for backend
FROM node:20-alpine AS builder

WORKDIR /app

# Install dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY prisma ./prisma
RUN npm install -g pnpm && pnpm install --frozen-lockfile --ignore-scripts

# Generate Prisma client first (required before TypeScript build)
RUN pnpm exec prisma generate

# Copy source code
COPY tsconfig.json ./
COPY src ./src

# Build TypeScript
RUN pnpm run build

# Production stage
FROM node:20-alpine

WORKDIR /app

# Install dumb-init and openssl for Prisma compatibility
RUN apk add --no-cache dumb-init openssl libc6-compat

# Copy only necessary files from builder
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/package.json ./package.json
COPY fonts ./fonts
# SECURITY: never bake environment files/secrets into the image.
# Provide DATABASE_URL, JWT_SECRET and integration keys at runtime.

# Rebuild Prisma client with correct binary target
RUN npm install -g pnpm && pnpm exec prisma generate

# Create writable runtime directories and non-root user for security
RUN addgroup -g 1001 -S nodejs && adduser -S nodejs -u 1001 \
  && mkdir -p /app/uploads/visits /app/auth_info_baileys \
  && chown -R nodejs:nodejs /app/uploads /app/auth_info_baileys
USER nodejs

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=40s --retries=3 \
  CMD node -e "require('http').get('http://localhost:3000/ready', (r) => {if (r.statusCode !== 200) throw new Error(r.statusCode)})"

EXPOSE 3000

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/index.js"]
