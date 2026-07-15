import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import { createChatServer, type ChatServer } from "../src/chat-server.js";

let chatServer: ChatServer;
let baseUrl: string;

beforeAll(async () => {
  chatServer = createChatServer({ instanceId: "test-instance", port: 0, roomMessageCapacity: 2, roomMessageRefillPerSecond: 0.1 });
  await chatServer.start();
  const address = chatServer.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port");
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await chatServer.stop();
});

describe("room ingress backpressure", () => {
  it("rejects a hot room before it creates more fan-out work", async () => {
    const socket = createClient(baseUrl, { auth: { userId: "sender" }, forceNew: true, transports: ["websocket"] });
    await new Promise<void>((resolve) => socket.on("connect", () => resolve()));
    await new Promise<void>((resolve) => socket.emit("join_room", { roomId: "hot-room" }, resolve));
    const send = (text: string) => new Promise<{ ok: boolean; retryAfterMs?: number }>((resolve) =>
      socket.emit("message", { roomId: "hot-room", text }, resolve)
    );
    await expect(send("one")).resolves.toMatchObject({ ok: true });
    await expect(send("two")).resolves.toMatchObject({ ok: true });
    const error = new Promise<{ code: string }>((resolve) => socket.once("error", resolve));
    await expect(send("three")).resolves.toMatchObject({ ok: false });
    await expect(error).resolves.toMatchObject({ code: "ROOM_OVERLOADED" });
    socket.close();
  });
});
