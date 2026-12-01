# Classification: CONFIDENTIAL
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
COPY public ./public
COPY scripts ./scripts
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
