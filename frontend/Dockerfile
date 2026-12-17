# Build stage
FROM node:20-alpine AS builder

WORKDIR /app

# Install dependencies
COPY package.json package-lock.json* ./
RUN npm ci

# Copy source code
COPY tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY index.html ./
COPY vite.config.ts tailwind.config.js postcss.config.js ./
COPY public ./public
COPY src ./src

# Build the app
RUN npm run build

# Production stage with nginx
FROM nginx:alpine

# Copy build output to nginx
COPY --from=builder /app/dist /usr/share/nginx/html

# Copy nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf
# Our config already enables IPv6; skip the upstream checksum script which can
# hang on `apk manifest nginx` and block nginx from starting.
RUN rm -f /docker-entrypoint.d/10-listen-on-ipv6-by-default.sh

# Create non-root user
RUN addgroup -g 1001 -S nginx || true && adduser -S nginx -u 1001 || true

# Health check
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1:80/ || exit 1

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
