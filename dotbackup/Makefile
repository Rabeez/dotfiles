GO ?= go
BINDIR ?= /usr/local/bin
BIN := $(CURDIR)/bin/dotbackup
LINK := $(BINDIR)/dotbackup

.PHONY: build test install

build:
	mkdir -p bin
	$(GO) build -mod=readonly -o "$(BIN)" ./cmd/dotbackup

test:
	$(GO) test -mod=readonly ./...

install: build
	mkdir -p "$(BINDIR)"
	@if [ "$$(readlink "$(LINK)")" = "$(BIN)" ]; then exit 0; fi; \
	if [ -e "$(LINK)" ] || [ -L "$(LINK)" ]; then \
		printf 'Refusing to replace %s\n' "$(LINK)" >&2; exit 1; \
	fi; \
	ln -s "$(BIN)" "$(LINK)"
