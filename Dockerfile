# ---- build the React client ----
FROM node:22-alpine AS client
WORKDIR /app/client
COPY client/package*.json ./
RUN npm install
COPY client ./
RUN npm run build

# ---- runtime: Express + Socket.IO (serves the built client too) ----
FROM node:22-alpine
RUN apk add --no-cache xz            # needed to stream-decompress .json.xz dumps
WORKDIR /app/server
COPY server/package*.json ./
RUN npm install --omit=dev
COPY server ./
COPY --from=client /app/client/dist /app/client/dist
ENV NODE_ENV=production CLIENT_DIST=/app/client/dist PORT=3001
EXPOSE 3001
CMD ["node", "src/index.js"]
