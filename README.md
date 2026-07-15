# Distributed real-time chat demo

A TypeScript demonstration of horizontally scalable room chat using Node.js, Express, Socket.io, and Redis. The reviewer-facing evolution and measured results are in [BUILD_LOG.md](BUILD_LOG.md).

## Run locally

Start Redis with `docker compose up redis` or make an existing Redis service available at `redis://127.0.0.1:6379`.

In three terminals, run two chat instances and the optional local WebSocket load balancer:

```powershell
$env:PORT=3000; $env:INSTANCE_ID="instance-a"; $env:REDIS_URL="redis://127.0.0.1:6379"; npm.cmd start
$env:PORT=3001; $env:INSTANCE_ID="instance-b"; $env:REDIS_URL="redis://127.0.0.1:6379"; npm.cmd start
$env:PROXY_PORT=8080; $env:CHAT_UPSTREAMS="http://127.0.0.1:3000,http://127.0.0.1:3001"; npm.cmd run start:proxy
```

Run `npm.cmd run client` and open the URL Vite prints. Use `http://localhost:3000`, `http://localhost:3001`, or `http://localhost:8080` as the server URL.

## Verify and load test

```powershell
npm.cmd run build
npm.cmd run client:build
npm.cmd test
npm.cmd run load
npx.cmd artillery run load-tests/chat-stress.yml
```

The load scripts use Socket.io acknowledgements and report accepted and rejected message latency separately. `chat-stress.yml` intentionally offers traffic above the local capacity envelope to demonstrate bounded overload behavior.
