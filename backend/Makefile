BINARY_NAME=goShop

# The directory to place the final binary into
BUILD_DIR=target

# The 'all' target is the default one executed when you just run 'make'
.PHONY: all build dev test lint format check security clean install deploy
all: build

build:
	@echo "==> Building..."
	@mkdir -p $(BUILD_DIR)
	go build -o $(BUILD_DIR)/$(BINARY_NAME) .
	@echo "==> Done! Binary is at $(BUILD_DIR)/$(BINARY_NAME)"

dev:
	@echo "==> Starting Go backend..."
	go run .

test:
	@echo "==> Testing..."
	go test -race -timeout 60s -v ./...

lint:
	@echo "==> Linting..."
	@unformatted=$$(gofmt -s -l .); \
	if [ -n "$$unformatted" ]; then \
		echo "Go code is not formatted:"; \
		echo "$$unformatted"; \
		exit 1; \
	fi
	go vet ./...

format:
	@echo "==> Formatting..."
	gofmt -s -w .

check: lint test

clean:
	@echo "==> Cleaning..."
	rm -rf $(BUILD_DIR)

install:
	@echo "==> Installing..."
	go mod tidy

security:
	@echo "==> Running govulncheck..."
	go run golang.org/x/vuln/cmd/govulncheck@latest ./...
	@echo "==> Running gosec..."
	go run github.com/securego/gosec/v2/cmd/gosec@latest ./...

deploy:
	@echo "==> Deploying..."
	./deploy.sh
