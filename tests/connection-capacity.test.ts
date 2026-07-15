import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient } from "socket.io-client";
import { createChatServer, type ChatServer } from "../src/chat-server.js";

let chatServer: ChatServer;
let baseUrl: string;

beforeAll(async () => {
  chatServer = createChatServer({ instanceId: "test-instance", port: 0, maxConnections: 1 });
  await chatServer.start();
  const address = chatServer.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await chatServer.stop();
});

describe("connection shedding", () => {
  it("rejects a connection beyond the configured local capacity", async () => {
    const first = createClient(baseUrl, { forceNew: true, transports: ["websocket"] });
    await new Promise<void>((resolve) => first.on("connect", () => resolve()));
    const second = createClient(baseUrl, { forceNew: true, transports: ["websocket"] });
    const error = await new Promise<Error>((resolve) => second.once("connect_error", resolve));
    expect(error.message).toBe("SERVER_AT_CAPACITY");
    first.close();
    second.close();
  });
});
