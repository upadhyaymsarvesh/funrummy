FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json server.js rummy.js accounts.js ./
COPY public ./public
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=3000 DB_PATH=/data/funrummy.sqlite
EXPOSE 3000
CMD ["node", "server.js"]
