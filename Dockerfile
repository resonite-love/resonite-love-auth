FROM node:24-bookworm-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates git && rm -rf /var/lib/apt/lists/*
COPY . .
RUN npm ci && npx prisma generate && npm run build && npm run build:front && npm prune --omit=dev --ignore-scripts && node --input-type=module -e "await import('sharp')"
ENV NODE_ENV=production
CMD ["node", "."]
