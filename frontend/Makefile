BUILD_DIR=../backend/dist
SVELTE_KIT_DIR=.svelte-kit
NODE_MODULES=node_modules

# Domyślny cel wykonuje się przy samym 'make'
.PHONY: all build install dev test test-e2e lint format check security clean clean-all
all: install build

build:
	@echo "==> Building Svelte app..."
	npm run build
	@echo "==> Done! Built files are in $(BUILD_DIR)/"

install:
	@echo "==> Installing frontend dependencies..."
	npm install

dev:
	@echo "==> Starting Svelte dev server..."
	npm run dev

test:
	@echo "==> Running UI tests (Vitest + Playwright)..."
	npm test

test-e2e:
	@echo "==> Running E2E tests against real backend..."
	npm run test:e2e

lint:
	@echo "==> Running Svelte check (TypeScript & A11y)..."
	npm run check
	@echo "==> Running Prettier & ESLint..."
	npm run lint

format:
	@echo "==> Formatting frontend..."
	npm run format

check: lint test

security:
	@echo "==> Running npm audit..."
	npm audit --audit-level=high

clean:
	@echo "==> Cleaning up build directories..."
	rm -rf $(BUILD_DIR)
	rm -rf $(SVELTE_KIT_DIR)

clean-all: clean
	@echo "==> Removing node_modules..."
	rm -rf $(NODE_MODULES)
	rm -f package-lock.json
