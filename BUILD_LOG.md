# Build log

This log records the working increments of the distributed real-time chat demo. It is intended to stand alone for reviewers.

## Step 1: Single-instance Socket.io chat connection layer

- **Why:** Establishes the WebSocket contract and verifies local fan-out before distributed concerns are introduced.
- **Files changed or added:** `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `src/server.ts`, `src/types.ts`, `tests/single-instance.test.ts`, `BUILD_LOG.md`.
- **Design decision:** Socket.io was selected over raw WebSockets for a compact typed event API, acknowledgements, and a clear upgrade path to a Redis adapter. A message is broadcast to every connection on the local instance; rooms and Redis are intentionally not present yet.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 1 integration test connects two clients to one ephemeral server and confirms a message from Alice reaches Bob.
- **Not yet done:** Cross-instance routing, rooms, Redis-backed presence, rate limits, slow-consumer handling, React demo client, load testing, and bottleneck investigation.

## Step 2: Redis pub/sub cross-instance message routing

- **Why:** A local Socket.io broadcast only reaches connections owned by one process. The Redis adapter relays broadcasts so independently running instances can reach each other's clients.
- **Files changed or added:** `package.json`, `package-lock.json`, `src/chat-server.ts`, `src/server.ts`, `tests/single-instance.test.ts`, `tests/redis-pubsub.test.ts`, `docker-compose.yml`, `BUILD_LOG.md`.
- **Design decision:** Each server creates a dedicated Redis publisher and duplicated subscriber, then installs Socket.io's Redis adapter. The adapter carries broadcasts between instance-local Socket.io registries; it does not make application state depend on one process.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 2 integration tests, including two distinct ephemeral ports configured against Redis; a message from Alice on instance A arrived at Bob on instance B. `docker compose up -d redis` could not reach the local Docker engine, but Redis was already reachable at `127.0.0.1:6379`, allowing the real Redis-backed test to run.
- **Not yet done:** Room scoping, TTL-backed presence, rate limits, slow-consumer handling, React demo client, load testing, and bottleneck investigation.

## Step 3: Room-scoped chat and TTL-backed Redis presence

- **Why:** Users need isolated conversations, and each instance needs a shared source of truth for who is active even when a connection dies without a clean disconnect.
- **Files changed or added:** `package.json`, `package-lock.json`, `src/chat-server.ts`, `src/types.ts`, `tests/single-instance.test.ts`, `tests/redis-pubsub.test.ts`, `tests/rooms-presence.test.ts`, `BUILD_LOG.md`.
- **Design decision:** A message requires a joined `roomId` and is emitted only to that Socket.io room. Presence uses one Redis key per `(room, socket)` with a 30-second TTL (configurable); clients renew all room keys through a heartbeat. Values are user IDs, so room presence is deduplicated across multiple connections by the same user. Redis client 4.x is pinned because it is compatible with the installed Socket.io Redis adapter.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 3 integration tests verify single-instance delivery, Redis delivery between two instances, room isolation, cross-instance user lists, and expiry of a connected client that misses its heartbeat (using a 1-second test TTL).
- **Not yet done:** Token-bucket rate limiting, slow-consumer/backpressure policy, React demo client, load testing, and bottleneck investigation.

## Step 4: Distributed rate limiting and slow-consumer policy

- **Why:** A chat endpoint must protect shared resources from a noisy user, and it must avoid retaining an ever-growing outbound queue for clients that cannot read at the room's message rate.
- **Files changed or added:** `src/chat-server.ts`, `src/server.ts`, `src/types.ts`, `tests/rate-limit.test.ts`, `BUILD_LOG.md`.
- **Design decision:** The limiter is an atomic Redis Lua token bucket keyed by user ID, with a default capacity of 20 and refill rate of 10 messages/second. It is shared by all instances, gives short bursts without a fixed-window boundary effect, and returns `RATE_LIMITED` with a retry duration. Chat fan-out uses Socket.io volatile packets: when a transport is not writable, the packet is dropped rather than buffered. This favors current conversation state and protects process memory; clients can recover context from a future durable-history feature, which is intentionally out of scope.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 4 integration tests. The new test spends a two-message allowance on instance A then confirms the same user is rejected on instance B with the clear `RATE_LIMITED` error.
- **Not yet done:** Minimal React demo client, load-test script and execution, measured bottleneck remediation, and final operational documentation.

## Step 5: React demo client and Artillery WebSocket load test

- **Why:** The client makes the distributed flow demonstrable without distracting UI work, while a repeatable workload provides measured evidence for the next performance decision.
- **Files changed or added:** `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `client/index.html`, `client/src/main.tsx`, `load-tests/chat.yml`, `load-tests/processor.cjs`, `BUILD_LOG.md`.
- **Design decision:** The React client is intentionally plain: it can select an instance URL, user, and room; it displays instance IDs, presence, messages, and rate-limit errors. Artillery uses Socket.io acknowledgements and a custom histogram for `chat.ack_latency_ms`, giving message-admission latency instead of only connection/session timing. Each virtual user sends twenty room messages 100 ms apart.
- **Verification:** `npm.cmd run build`, `npm.cmd run client:build`, and `npm.cmd test` passed (4 tests). With Redis shared by two healthy local instances on ports 3000 and 3001, `npm.cmd run load -- --output load-tests\\before.json` created and completed 525 virtual users with no failures. At the 20 new-connections/second phase (about 40 simultaneously active clients), acknowledgement latency was p50 8.8 ms, p95 15.0 ms, and p99 21.5 ms.
- **Not yet done:** Higher-stress measurement to find the first genuine degradation point, a targeted bottleneck fix, before/after results, and final operating/scale guidance.
