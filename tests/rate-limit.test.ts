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

function join(socket: Socket): Promise<void> {
  return new Promise((resolve) => socket.emit("join_room", { roomId: "rate-test" }, resolve));
}

function send(socket: Socket, text: string): Promise<{ ok: boolean; retryAfterMs?: number }> {
  return new Promise((resolve) => socket.emit("message", { roomId: "rate-test", text }, resolve));
}

beforeAll(async () => {
  instanceA = createChatServer({ instanceId: "instance-a", port: 0, redisUrl, rateLimitCapacity: 2, rateLimitRefillPerSecond: 0.1 });
  instanceB = createChatServer({ instanceId: "instance-b", port: 0, redisUrl, rateLimitCapacity: 2, rateLimitRefillPerSecond: 0.1 });
  await Promise.all([instanceA.start(), instanceB.start()]);
  urlA = urlFor(instanceA);
  urlB = urlFor(instanceB);
});

afterAll(async () => {
  await Promise.all([instanceA.stop(), instanceB.stop()]);
});

describe("distributed token bucket", () => {
  it("enforces one user's allowance across two instances", async () => {
    const aliceOnA = createClient(urlA, { auth: { userId: "limited-alice" }, forceNew: true, transports: ["websocket"] });
    const aliceOnB = createClient(urlB, { auth: { userId: "limited-alice" }, forceNew: true, transports: ["websocket"] });
    const sockets: Socket[] = [aliceOnA, aliceOnB];
    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.on("connect", () => resolve()))));
    await Promise.all(sockets.map(join));

    await expect(send(aliceOnA, "one")).resolves.toMatchObject({ ok: true });
    await expect(send(aliceOnA, "two")).resolves.toMatchObject({ ok: true });
    const error = new Promise<{ code: string; retryAfterMs?: number }>((resolve) => aliceOnB.once("error", resolve));
    await expect(send(aliceOnB, "three")).resolves.toMatchObject({ ok: false });
    await expect(error).resolves.toMatchObject({ code: "RATE_LIMITED" });
    sockets.forEach((socket) => socket.close());
  });
});
