# Build log

This log records the working increments of the distributed real-time chat demo. It is intended to stand alone for reviewers.

## Step 1: Single-instance Socket.io chat connection layer

- **Why:** Establishes the WebSocket contract and verifies local fan-out before distributed concerns are introduced.
- **Files changed or added:** `.gitignore`, `package.json`, `package-lock.json`, `tsconfig.json`, `src/server.ts`, `src/types.ts`, `tests/single-instance.test.ts`, `BUILD_LOG.md`.
- **Design decision:** Socket.io was selected over raw WebSockets for a compact typed event API, acknowledgements, and a clear upgrade path to a Redis adapter. A message is broadcast to every connection on the local instance; rooms and Redis are intentionally not present yet.
- **Verification:** `npm.cmd run build` passed. `npm.cmd test` passed: 1 integration test connects two clients to one ephemeral server and confirms a message from Alice reaches Bob.
- **Not yet done:** Cross-instance routing, rooms, Redis-backed presence, rate limits, slow-consumer handling, React demo client, load testing, and bottleneck investigation.
