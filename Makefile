.PHONY: all build build-frontend build-backend \
	clean clean-frontend clean-backend \
	install install-frontend install-backend \
	dev dev-frontend dev-backend \
	test test-frontend test-backend test-e2e \
	lint lint-frontend lint-backend \
	format format-frontend format-backend \
	check security security-frontend security-backend deploy

all: build

build: build-frontend build-backend

clean: clean-frontend clean-backend

install: install-frontend install-backend

test: test-frontend test-backend

lint: lint-frontend lint-backend

format: format-frontend format-backend

check: build-frontend lint test

backend/dist:
	@$(MAKE) build-frontend

build-frontend:
	@echo "Building frontend..."
	@$(MAKE) -C frontend build

build-backend:
	@echo "Building backend..."
	@$(MAKE) -C backend build

clean-frontend:
	@echo "Cleaning frontend..."
	@$(MAKE) -C frontend clean

clean-backend:
	@echo "Cleaning backend..."
	@$(MAKE) -C backend clean

install-frontend:
	@echo "Installing frontend dependencies..."
	@$(MAKE) -C frontend install

install-backend:
	@echo "Installing backend dependencies..."
	@$(MAKE) -C backend install

dev: backend/dist
	@echo "Starting backend (:9090) and frontend (:5173)..."
	@trap 'trap - INT TERM; kill 0 2>/dev/null' INT TERM; \
	(cd backend && exec go run .) & \
	(cd frontend && exec npm run dev) & \
	wait

dev-frontend:
	@echo "Starting frontend..."
	@$(MAKE) -C frontend dev

dev-backend: backend/dist
	@echo "Starting backend..."
	@$(MAKE) -C backend dev

test-frontend:
	@echo "Testing frontend..."
	@$(MAKE) -C frontend test

test-backend: backend/dist
	@echo "Testing backend..."
	@$(MAKE) -C backend test

test-e2e: build
	@echo "Running E2E tests..."
	@$(MAKE) -C frontend test-e2e

lint-frontend:
	@echo "Linting frontend..."
	@$(MAKE) -C frontend lint

lint-backend: backend/dist
	@echo "Linting backend..."
	@$(MAKE) -C backend lint

format-frontend:
	@echo "Formatting frontend..."
	@$(MAKE) -C frontend format

format-backend:
	@echo "Formatting backend..."
	@$(MAKE) -C backend format

security: security-frontend security-backend

security-frontend:
	@echo "Running frontend security audit..."
	@$(MAKE) -C frontend security

security-backend: backend/dist
	@echo "Running backend security checks..."
	@$(MAKE) -C backend security

deploy: build-frontend
	@$(MAKE) -C backend deploy
