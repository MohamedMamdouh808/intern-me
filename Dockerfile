
FROM node:22-alpine

WORKDIR /app

# Install dependencies required by Prisma and PostgreSQL
RUN apk add --no-cache openssl

# Install dependencies
COPY package*.json ./
RUN npm ci

# Copy application source
COPY . .

# Generate Prisma Client
# If you use a custom Prisma config, update this command accordingly.
RUN npx prisma generate

# Build NestJS application
RUN npm run build

# Application port
EXPOSE 3000

# Run as non-root user
USER node

CMD ["npm", "run", "start:prod"]
