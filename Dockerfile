FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# Address the BROWSER uses to reach the backend (not the container-internal one)
ARG VITE_APP_BASE_URL=http://localhost:5000/
ENV VITE_APP_BASE_URL=$VITE_APP_BASE_URL
RUN npx vite build

FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
