FROM node:24.11.1-alpine

WORKDIR /app

# Installer les dépendances de production uniquement
COPY package*.json ./
RUN npm install --omit=dev

# Copier le code source
COPY . .

# Sécurité : exécution en tant qu'utilisateur non-root
RUN chown -R node:node /app
USER node

EXPOSE 3001

CMD ["node", "index.js"]
