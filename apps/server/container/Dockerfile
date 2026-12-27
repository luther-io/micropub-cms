FROM alpine:3.22@sha256:49340b346798875b5592e5d420241f2f9cfba5f47e62ebb1446a1b34734e898f
RUN apk add --no-cache ffmpeg nodejs && adduser -D converter
WORKDIR /app
COPY server.mjs ./
USER converter
EXPOSE 8080
CMD ["node", "server.mjs"]
