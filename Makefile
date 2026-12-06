.PHONY: install build test bench verify run clean docker-build docker-run

install:
	npm ci

build:
	npm run build

test:
	npm test

bench:
	npm run bench

verify: build test
	node dist/benchmark/runBenchmark.js --quick

run: build test
	node dist/benchmark/runBenchmark.js --quick
	npm start

clean:
	rm -rf dist yubi-audit.db yubi-audit.db-shm yubi-audit.db-wal

docker-build:
	docker build -t yubi-sentinel-voice-safety:1.0.0 .

docker-run:
	docker run --rm -p 3001:3001 yubi-sentinel-voice-safety:1.0.0
