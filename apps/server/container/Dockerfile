FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e
RUN apk add --no-cache ffmpeg nodejs && adduser -D converter
WORKDIR /app
COPY server.mjs ./
USER converter
EXPOSE 8080
CMD ["node", "server.mjs"]
