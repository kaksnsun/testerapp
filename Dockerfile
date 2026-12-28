FROM node:22.23.1-alpine3.23
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional && npm cache clean --force

COPY server.mjs tiiny_pdf.html LICENSE-APACHE ./

USER node
EXPOSE 8080
CMD ["node", "server.mjs"]
