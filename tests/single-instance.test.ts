import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";

let server: typeof import("../src/server.js").httpServer;
let baseUrl: string;

beforeAll(async () => {
  process.env.PORT = "0";
  process.env.INSTANCE_ID = "test-instance";
  const module = await import("../src/server.js");
  server = module.httpServer;
  await new Promise<void>((resolve) => server.on("listening", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
});

describe("single instance chat", () => {
  it("fans a message out to connected clients", async () => {
    const alice = createClient(baseUrl, { auth: { userId: "alice" }, forceNew: true, transports: ["websocket"] });
    const bob = createClient(baseUrl, { auth: { userId: "bob" }, forceNew: true, transports: ["websocket"] });
    const sockets: Socket[] = [alice, bob];

    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.on("connect", () => resolve()))));
    const received = new Promise<{ userId: string; text: string }>((resolve) => bob.once("message", resolve));
    alice.emit("message", { text: "hello from one instance" });

    await expect(received).resolves.toMatchObject({ userId: "alice", text: "hello from one instance" });
    sockets.forEach((socket) => socket.close());
  });
});
