# ---------- Stage 1: build ----------
# Has ALL dependencies (incl. dev ones like the Nest CLI and TypeScript) to compile the code.
FROM node:24-alpine AS build
WORKDIR /app

# Copy only the package files first: Docker caches this layer,
# so `npm ci` re-runs only when dependencies change, not on every code edit.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build


# ---------- Stage 2: runtime ----------
# A fresh, small image with ONLY what is needed to run: production deps + compiled JS.
# No TypeScript, no test tools, no source code -> smaller and less to attack.
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY --from=build /app/dist ./dist

# Don't run as root inside the container (the node image ships a "node" user)
USER node

EXPOSE 4000
CMD ["node", "dist/main.js"]
