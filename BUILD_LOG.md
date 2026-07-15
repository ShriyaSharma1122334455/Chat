# Build log

This log records the working increments of the distributed real-time chat demo. It is intended to stand alone for reviewers.

## Step 1 (2026-07-15): Single-instance Socket.io chat connection layer

- **Why:** Establishes the WebSocket contract and verifies local fan-out before distributed concerns are introduced.
- **Files changed or added:** `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `src/server.ts`, `src/types.ts`, `tests/single-instance.test.ts`, `BUILD_LOG.md`.
- **Design decision:** Socket.io was selected over raw WebSockets for a compact typed event API, acknowledgements, and a clear upgrade path to a Redis adapter. A message is broadcast to every connection on the local instance; rooms and Redis are intentionally not present yet.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 1 integration test connects two clients to one ephemeral server and confirms a message from Alice reaches Bob.
- **Not yet done:** Cross-instance routing, rooms, Redis-backed presence, rate limits, slow-consumer handling, React demo client, load testing, and bottleneck investigation.

## Step 2 (2026-07-15): Redis pub/sub cross-instance message routing

- **Why:** A local Socket.io broadcast only reaches connections owned by one process. The Redis adapter relays broadcasts so independently running instances can reach each other's clients.
- **Files changed or added:** `package.json`, `package-lock.json`, `src/chat-server.ts`, `src/server.ts`, `tests/single-instance.test.ts`, `tests/redis-pubsub.test.ts`, `docker-compose.yml`, `BUILD_LOG.md`.
- **Design decision:** Each server creates a dedicated Redis publisher and duplicated subscriber, then installs Socket.io's Redis adapter. The adapter carries broadcasts between instance-local Socket.io registries; it does not make application state depend on one process.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 2 integration tests, including two distinct ephemeral ports configured against Redis; a message from Alice on instance A arrived at Bob on instance B. `docker compose up -d redis` could not reach the local Docker engine, but Redis was already reachable at `127.0.0.1:6379`, allowing the real Redis-backed test to run.
- **Not yet done:** Room scoping, TTL-backed presence, rate limits, slow-consumer handling, React demo client, load testing, and bottleneck investigation.

## Step 3 (2026-07-15): Room-scoped chat and TTL-backed Redis presence

- **Why:** Users need isolated conversations, and each instance needs a shared source of truth for who is active even when a connection dies without a clean disconnect.
- **Files changed or added:** `package.json`, `package-lock.json`, `src/chat-server.ts`, `src/types.ts`, `tests/single-instance.test.ts`, `tests/redis-pubsub.test.ts`, `tests/rooms-presence.test.ts`, `BUILD_LOG.md`.
- **Design decision:** A message requires a joined `roomId` and is emitted only to that Socket.io room. Presence uses one Redis key per `(room, socket)` with a 30-second TTL (configurable); clients renew all room keys through a heartbeat. Values are user IDs, so room presence is deduplicated across multiple connections by the same user. Redis client 4.x is pinned because it is compatible with the installed Socket.io Redis adapter.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 3 integration tests verify single-instance delivery, Redis delivery between two instances, room isolation, cross-instance user lists, and expiry of a connected client that misses its heartbeat (using a 1-second test TTL).
- **Not yet done:** Token-bucket rate limiting, slow-consumer/backpressure policy, React demo client, load testing, and bottleneck investigation.

## Step 4 (2026-07-15): Distributed rate limiting and slow-consumer policy

- **Why:** A chat endpoint must protect shared resources from a noisy user, and it must avoid retaining an ever-growing outbound queue for clients that cannot read at the room's message rate.
- **Files changed or added:** `src/chat-server.ts`, `src/server.ts`, `src/types.ts`, `tests/rate-limit.test.ts`, `BUILD_LOG.md`.
- **Design decision:** The limiter is an atomic Redis Lua token bucket keyed by user ID, with a default capacity of 20 and refill rate of 10 messages/second. It is shared by all instances, gives short bursts without a fixed-window boundary effect, and returns `RATE_LIMITED` with a retry duration. Chat fan-out uses Socket.io volatile packets: when a transport is not writable, the packet is dropped rather than buffered. This favors current conversation state and protects process memory; clients can recover context from a future durable-history feature, which is intentionally out of scope.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 4 integration tests. The new test spends a two-message allowance on instance A then confirms the same user is rejected on instance B with the clear `RATE_LIMITED` error.
- **Not yet done:** Minimal React demo client, load-test script and execution, measured bottleneck remediation, and final operational documentation.

## Step 5 (2026-07-15): React demo client and Artillery WebSocket load test

- **Why:** The client makes the distributed flow demonstrable without distracting UI work, while a repeatable workload provides measured evidence for the next performance decision.
- **Files changed or added:** `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `client/index.html`, `client/src/main.tsx`, `load-tests/chat.yml`, `load-tests/processor.cjs`, `BUILD_LOG.md`.
- **Design decision:** The React client is intentionally plain: it can select an instance URL, user, and room; it displays instance IDs, presence, messages, and rate-limit errors. Artillery uses Socket.io acknowledgements and a custom histogram for `chat.ack_latency_ms`, giving message-admission latency instead of only connection/session timing. Each virtual user sends twenty room messages 100 ms apart.
- **Verification:** `npm.cmd run build`, `npm.cmd run client:build`, and `npm.cmd test` passed (4 tests). With Redis shared by two healthy local instances on ports 3000 and 3001, `npm.cmd run load -- --output load-tests\\before.json` created and completed 525 virtual users with no failures. At the 20 new-connections/second phase (about 40 simultaneously active clients), acknowledgement latency was p50 8.8 ms, p95 15.0 ms, and p99 21.5 ms.
- **Not yet done:** Higher-stress measurement to find the first genuine degradation point, a targeted bottleneck fix, before/after results, and final operating/scale guidance.

## Step 6 (2026-07-15): Hot-room overload protection and connection shedding

- **Why:** The stress test showed that a single hot room plus 100 new WebSocket connections/second can create more connection and fan-out work than one local Node.js instance can finish, causing multi-second acknowledgements and unbounded scenario drain.
- **Files changed or added:** `package.json`, `package-lock.json`, `src/chat-server.ts`, `src/server.ts`, `src/load-balancer.ts`, `src/proxy.ts`, `tests/connection-capacity.test.ts`, `tests/load-balancer.test.ts`, `tests/room-backpressure.test.ts`, `tests/rooms-presence.test.ts`, `load-tests/chat.yml`, `load-tests/chat-stress.yml`, `load-tests/processor.cjs`, `README.md`, `BUILD_LOG.md`.
- **Design decision:** The per-user Redis limiter now reserves a small atomic token lease and locally caches a block-until time, avoiding a Redis round trip for every repeated or immediately rejected attempt. Each instance also caps active connections at 100 and room ingress at 100 messages/second. Excess work is explicitly rejected with `SERVER_AT_CAPACITY` or `ROOM_OVERLOADED`, while individual slow consumers still receive volatile (drop-on-pressure) messages. A lightweight round-robin WebSocket proxy is included for local two-instance demonstrations; it distributes connections but does not eliminate the intrinsic cost of a single giant room.
- **Verification:** `npm.cmd run build`, `npm.cmd run client:build`, and `npm.cmd test` passed (7 integration tests). The final Artillery stress run completed in 34 seconds with 2,700 created VUs: 483 completed within capacity and 2,217 were shed at the handshake boundary. Its accepted-message p50/p95/p99 were 68.7/262.5/407.5 ms; 6,448 messages were intentionally rejected by the configured admission controls.
- **Known limitation:** A single room still has an unavoidable all-members delivery cost. The guards protect a node rather than turning a hot global room into infinite capacity.

## Load test results

| Workload | Concurrency level | p50 latency | p95 latency | p99 latency | Point of degradation |
| --- | --- | ---: | ---: | ---: | --- |
| Baseline room test | about 40 active clients (20 new/s) | 8.8 ms | 15.0 ms | 21.5 ms | None; 525 VUs completed with no failures. |
| Uncapped hot-room stress | about 200 active clients (100 new/s) | 757.6 ms | 1826.6 ms | 2059.5 ms | At 100 new connections/s, the single instance fell behind; later periods exceeded 5 s and the run did not drain within the 120 s harness limit. |
| Protected hot-room stress | 100 admitted connections; 100 new/s offered | 68.7 ms | 262.5 ms | 407.5 ms | Excess handshakes and room messages were shed quickly; the run completed in 34 s instead of accumulating work. |

## Bottleneck found and fix

The bottleneck was not a hidden Socket.io bug: it was a red-hot room combined with unlimited connection admission. The test created 100 new WebSocket clients per second, each sending at 10 messages/second; one instance had to process the resulting fan-out while Redis was also asked to evaluate every rate-limit attempt. In the uncapped run, p99 acknowledgement latency reached 2059.5 ms in the sustained 100-new/s period and the run was still draining after 120 seconds.

The fix is bounded admission: Redis token leases and local rejection caching reduce limiter round trips, a 100-connection cap sheds excess handshakes, and a 100-message/second local room ingress bucket refuses work before it can create fan-out. The same offered load then completed in 34 seconds with accepted-message p99 of 407.5 ms. The trade-off is intentional and visible: 2,217 connections and 6,448 messages were rejected with explicit errors rather than consuming unbounded memory and event-loop time.

## Next steps for further scale

- Shard Redis pub/sub and rate-limit keys with Redis Cluster, and use room-aware placement to avoid one broker becoming the cross-instance fan-out point.
- Add deployment-aware connection draining and a load balancer with health checks so reconnects migrate safely during rolling releases.
- Export connection, room-ingress, dropped-message, event-loop-lag, and Redis latency metrics to drive horizontal pod autoscaling and capacity alerts.
