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

function join(socket: Socket, roomId: string): Promise<{ ok: boolean; users?: string[] }> {
  return new Promise((resolve) => socket.emit("join_room", { roomId }, resolve));
}

beforeAll(async () => {
  instanceA = createChatServer({ instanceId: "instance-a", port: 0, redisUrl, presenceTtlSeconds: 1 });
  instanceB = createChatServer({ instanceId: "instance-b", port: 0, redisUrl, presenceTtlSeconds: 1 });
  await Promise.all([instanceA.start(), instanceB.start()]);
  urlA = urlFor(instanceA);
  urlB = urlFor(instanceB);
});

afterAll(async () => {
  await Promise.all([instanceA.stop(), instanceB.stop()]);
});

describe("rooms and Redis presence", () => {
  it("scopes messages by room and reports active users across instances", async () => {
    const alice = createClient(urlA, { auth: { userId: "alice" }, forceNew: true, transports: ["websocket"] });
    const bob = createClient(urlB, { auth: { userId: "bob" }, forceNew: true, transports: ["websocket"] });
    const charlie = createClient(urlB, { auth: { userId: "charlie" }, forceNew: true, transports: ["websocket"] });
    const sockets: Socket[] = [alice, bob, charlie];

    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.on("connect", () => resolve()))));
    await expect(join(alice, "engineering")).resolves.toMatchObject({ ok: true, users: ["alice"] });
    await expect(join(bob, "engineering")).resolves.toMatchObject({ ok: true, users: ["alice", "bob"] });
    await expect(join(charlie, "support")).resolves.toMatchObject({ ok: true, users: ["charlie"] });

    const bobReceives = new Promise<{ roomId: string; text: string }>((resolve) => bob.once("message", resolve));
    let charlieReceived = false;
    charlie.once("message", () => { charlieReceived = true; });
    alice.emit("message", { roomId: "engineering", text: "room scoped message" });

    await expect(bobReceives).resolves.toMatchObject({ roomId: "engineering", text: "room scoped message" });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(charlieReceived).toBe(false);
    const stale = createClient(urlA, { auth: { userId: "stale-user" }, forceNew: true, transports: ["websocket"] });
    await new Promise<void>((resolve) => stale.on("connect", () => resolve()));
    await expect(join(stale, "ephemeral")).resolves.toMatchObject({ ok: true, users: ["stale-user"] });
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const observer = createClient(urlB, { auth: { userId: "observer" }, forceNew: true, transports: ["websocket"] });
    await new Promise<void>((resolve) => observer.on("connect", () => resolve()));
    await expect(join(observer, "ephemeral")).resolves.toMatchObject({ ok: true, users: ["observer"] });
    sockets.forEach((socket) => socket.close());
    stale.close();
    observer.close();
  }, 10_000);
});
