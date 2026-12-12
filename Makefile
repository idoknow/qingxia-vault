SHELL := /bin/sh
.PHONY: help install dev-backend dev-frontend build test test-integration lint kek up down logs psql fmt

help:
	@echo "青匣 QingXia 常用命令："
	@echo "  make install        安装前端依赖"
	@echo "  make dev-backend    本地启动 Go API（需本机 PostgreSQL/Redis）"
	@echo "  make dev-frontend   启动 Vite 开发服务器（代理 /api 到 :8080）"
	@echo "  make build          构建前端产物并编译后端二进制"
	@echo "  make kek            生成 KEK 密钥文件"
	@echo "  make up / down      Docker Compose 启动/停止整套服务"
	@echo "  make test           后端单元测试"
	@echo "  make test-integration 端到端集成测试（内嵌 PostgreSQL + miniredis）"
	@echo "  make fmt            gofmt 格式化"

install:
	cd frontend && npm install

dev-backend:
	cd backend && go run ./cmd/server

dev-frontend:
	cd frontend && npm run dev

build:
	cd frontend && npm run build
	cd backend && go build -trimpath -o bin/qingxia ./cmd/server

test:
	cd backend && go test ./...

test-integration:
	cd backend && go test -tags integration ./internal/app -run TestEndToEndFlow -v

fmt:
	cd backend && gofmt -w .

kek:
	sh scripts/gen-kek.sh

up:
	docker compose up -d --build

down:
	docker compose down

logs:
	docker compose logs -f api

psql:
	docker compose exec postgres psql -U qingxia -d qingxia
