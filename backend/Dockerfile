# syntax=docker/dockerfile:1
FROM golang:1.23-alpine AS builder
WORKDIR /src
ENV CGO_ENABLED=0 GOOS=linux GOFLAGS=-mod=mod
ARG GOPROXY=https://goproxy.cn,direct
ENV GOPROXY=${GOPROXY}
COPY go.mod ./
RUN go mod download || true
COPY . .
RUN go build -trimpath -ldflags "-s -w" -o /out/qingxia ./cmd/server

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata su-exec && \
    addgroup -S qingxia && adduser -S -G qingxia qingxia
ENV TZ=Asia/Shanghai
WORKDIR /app
COPY --from=builder /out/qingxia /app/qingxia
RUN mkdir -p /data/storage && chown -R qingxia:qingxia /data/storage
EXPOSE 8080
USER qingxia
ENTRYPOINT ["/app/qingxia"]
