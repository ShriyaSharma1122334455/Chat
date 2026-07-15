import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import { createChatServer, type ChatServer } from "../src/chat-server.js";

const redisUrl = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";
let instanceA: ChatServer;
let instanceB: ChatServer;
let urlA: string;
let urlB: string;

function urlFor(server: ChatServer): string {
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port");
  return `http://127.0.0.1:${address.port}`;
}

beforeAll(async () => {
  instanceA = createChatServer({ instanceId: "instance-a", port: 0, redisUrl });
  instanceB = createChatServer({ instanceId: "instance-b", port: 0, redisUrl });
  await Promise.all([instanceA.start(), instanceB.start()]);
  urlA = urlFor(instanceA);
  urlB = urlFor(instanceB);
});

afterAll(async () => {
  await Promise.all([instanceA.stop(), instanceB.stop()]);
});

describe("Redis pub/sub adapter", () => {
  it("delivers an instance A message to a client connected to instance B", async () => {
    const alice = createClient(urlA, { auth: { userId: "alice" }, forceNew: true, transports: ["websocket"] });
    const bob = createClient(urlB, { auth: { userId: "bob" }, forceNew: true, transports: ["websocket"] });
    const sockets: Socket[] = [alice, bob];

    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.on("connect", () => resolve()))));
    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.emit("join_room", { roomId: "lobby" }, resolve))));
    const received = new Promise<{ text: string; instanceId: string }>((resolve) => bob.once("message", resolve));
    alice.emit("message", { roomId: "lobby", text: "cross-instance delivery" });

    await expect(received).resolves.toMatchObject({ text: "cross-instance delivery", instanceId: "instance-a" });
    sockets.forEach((socket) => socket.close());
  });
});
