import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { io as createClient, type Socket } from "socket.io-client";
import { createChatServer, type ChatServer } from "../src/chat-server.js";
import { createLoadBalancer, type LoadBalancer } from "../src/load-balancer.js";

let instanceA: ChatServer;
let instanceB: ChatServer;
let balancer: LoadBalancer;
let balancerUrl: string;

function urlFor(server: ChatServer): string {
  const address = server.httpServer.address();
  if (!address || typeof address === "string") throw new Error("Server did not bind to a TCP port");
  return `http://127.0.0.1:${address.port}`;
}

beforeAll(async () => {
  instanceA = createChatServer({ instanceId: "instance-a", port: 0 });
  instanceB = createChatServer({ instanceId: "instance-b", port: 0 });
  await Promise.all([instanceA.start(), instanceB.start()]);
  balancer = createLoadBalancer({ port: 0, upstreams: [urlFor(instanceA), urlFor(instanceB)] });
  await balancer.start();
  balancerUrl = urlFor({ httpServer: balancer.httpServer } as ChatServer);
});

afterAll(async () => {
  await balancer.stop();
  await Promise.all([instanceA.stop(), instanceB.stop()]);
});

describe("round-robin WebSocket load balancer", () => {
  it("distributes Socket.io upgrades across local instances", async () => {
    const sockets = ["one", "two", "three", "four"].map((userId) =>
      createClient(balancerUrl, { auth: { userId }, forceNew: true, transports: ["websocket"] })
    );
    await Promise.all(sockets.map((socket) => new Promise<void>((resolve) => socket.on("connect", () => resolve()))));
    expect(instanceA.io.sockets.sockets.size).toBe(2);
    expect(instanceB.io.sockets.sockets.size).toBe(2);
    sockets.forEach((socket: Socket) => socket.close());
  });
});
