import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import { createChatServer, type ChatServer } from "../src/chat-server.js";

let chatServer: ChatServer;
let baseUrl: string;

beforeAll(async () => {
  chatServer = createChatServer({ instanceId: "test-instance", port: 0 });
  await chatServer.start();
  const address = chatServer.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await chatServer.stop();
});

describe("single instance chat", () => {
  it("fans a message out to connected clients", async () => {
    const alice = createClient(baseUrl, { auth: { userId: "alice" }, forceNew: true, transports: ["websocket"] });
    const bob = createClient(baseUrl, { auth: { userId: "bob" }, forceNew: true, transports: ["websocket"] });
    const sockets: Socket[] = [alice, bob];

    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.on("connect", () => resolve()))));
    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.emit("join_room", { roomId: "lobby" }, resolve))));
    const received = new Promise<{ userId: string; text: string }>((resolve) => bob.once("message", resolve));
    alice.emit("message", { roomId: "lobby", text: "hello from one instance" });

    await expect(received).resolves.toMatchObject({ userId: "alice", text: "hello from one instance" });
    sockets.forEach((socket) => socket.close());
  });
});
