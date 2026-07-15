import { randomUUID } from "node:crypto";
import { createServer, type Server as HttpServer } from "node:http";
import cors from "cors";
import express, { type Express } from "express";
import { createAdapter } from "@socket.io/redis-adapter";
import { createClient, type RedisClientType } from "redis";
import { Server } from "socket.io";
import type { ClientToServerEvents, ChatMessage, ServerToClientEvents } from "./types.js";

export interface ChatServerOptions {
  instanceId: string;
  port: number;
  redisUrl?: string;
  presenceTtlSeconds?: number;
  rateLimitCapacity?: number;
  rateLimitRefillPerSecond?: number;
  rateLimitLeaseSize?: number;
  roomMessageCapacity?: number;
  roomMessageRefillPerSecond?: number;
  maxConnections?: number;
}

export interface ChatServer {
  app: Express;
  httpServer: HttpServer;
  io: Server<ClientToServerEvents, ServerToClientEvents>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

export function createChatServer(options: ChatServerOptions): ChatServer {
  const app = express();
  app.use(cors());
  app.get("/health", (_request, response) => {
    response.json({ ok: true, instanceId: options.instanceId });
  });

  const httpServer = createServer(app);
  const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
    cors: { origin: "*" }
  });
  io.use((_socket, next) => {
    if (io.engine.clientsCount > (options.maxConnections ?? 100)) {
      next(new Error("SERVER_AT_CAPACITY"));
      return;
    }
    next();
  });
  let publisher: RedisClientType | undefined;
  let subscriber: RedisClientType | undefined;
  let closing = false;
  const presenceTtlSeconds = options.presenceTtlSeconds ?? 30;
  const rateLimitCapacity = options.rateLimitCapacity ?? 4;
  const rateLimitRefillPerSecond = options.rateLimitRefillPerSecond ?? 2;
  const rateLimitLeaseSize = options.rateLimitLeaseSize ?? 4;
  const roomMessageCapacity = options.roomMessageCapacity ?? 100;
  const roomMessageRefillPerSecond = options.roomMessageRefillPerSecond ?? 100;
  const localBuckets = new Map<string, { tokens: number; updatedAt: number }>();
  const distributedLeases = new Map<string, { tokens: number; blockedUntil: number }>();
  const roomBuckets = new Map<string, { tokens: number; updatedAt: number }>();

  const tokenBucketScript = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local capacity = tonumber(ARGV[2])
local refill = tonumber(ARGV[3])
local requested = tonumber(ARGV[4])
local values = redis.call('HMGET', key, 'tokens', 'updatedAt')
local tokens = tonumber(values[1]) or capacity
local updatedAt = tonumber(values[2]) or now
tokens = math.min(capacity, tokens + math.max(0, now - updatedAt) * refill / 1000)
if tokens < 1 then
  local retryAfterMs = math.ceil((1 - tokens) * 1000 / refill)
  redis.call('HMSET', key, 'tokens', tokens, 'updatedAt', now)
  redis.call('PEXPIRE', key, math.ceil(capacity * 1000 / refill))
  return {0, retryAfterMs}
end
local granted = math.min(requested, math.floor(tokens))
redis.call('HMSET', key, 'tokens', tokens - granted, 'updatedAt', now)
redis.call('PEXPIRE', key, math.ceil(capacity * 1000 / refill))
return {granted, 0}
`;

  const presenceKey = (roomId: string, socketId: string) =>
    `presence:room:${encodeURIComponent(roomId)}:socket:${socketId}`;

  const roomUsers = async (roomId: string): Promise<string[]> => {
    if (!publisher) return [];
    const keys: string[] = [];
    for await (const batch of publisher.scanIterator({ MATCH: `presence:room:${encodeURIComponent(roomId)}:socket:*` })) {
      const scannedKeys = batch as unknown as string[] | string;
      keys.push(...(Array.isArray(scannedKeys) ? scannedKeys : [scannedKeys]));
    }
    if (keys.length === 0) return [];
    const values = await publisher.mGet(keys);
    return [...new Set(values.filter((userId): userId is string => userId !== null))].sort();
  };

  const emitPresence = async (roomId: string) => {
    io.to(roomId).emit("presence", { roomId, users: await roomUsers(roomId) });
  };

  const consumeToken = async (userId: string): Promise<{ allowed: boolean; retryAfterMs: number }> => {
    const now = Date.now();
    if (publisher) {
      const lease = distributedLeases.get(userId);
      if (lease && lease.tokens > 0) {
        lease.tokens -= 1;
        return { allowed: true, retryAfterMs: 0 };
      }
      if (lease && lease.blockedUntil > now) {
        return { allowed: false, retryAfterMs: lease.blockedUntil - now };
      }
      const result = await publisher.eval(tokenBucketScript, {
        keys: [`rate:user:${encodeURIComponent(userId)}`],
        arguments: [String(now), String(rateLimitCapacity), String(rateLimitRefillPerSecond), String(rateLimitLeaseSize)]
      }) as unknown as [number, number];
      if (result[0] > 0) {
        distributedLeases.set(userId, { tokens: result[0] - 1, blockedUntil: 0 });
        return { allowed: true, retryAfterMs: 0 };
      }
      distributedLeases.set(userId, { tokens: 0, blockedUntil: now + result[1] });
      return { allowed: false, retryAfterMs: result[1] };
    }
    const bucket = localBuckets.get(userId) ?? { tokens: rateLimitCapacity, updatedAt: now };
    const elapsedSeconds = Math.max(0, now - bucket.updatedAt) / 1000;
    bucket.tokens = Math.min(rateLimitCapacity, bucket.tokens + elapsedSeconds * rateLimitRefillPerSecond);
    bucket.updatedAt = now;
    if (bucket.tokens < 1) {
      localBuckets.set(userId, bucket);
      return { allowed: false, retryAfterMs: Math.ceil((1 - bucket.tokens) * 1000 / rateLimitRefillPerSecond) };
    }
    bucket.tokens -= 1;
    localBuckets.set(userId, bucket);
    return { allowed: true, retryAfterMs: 0 };
  };

  const consumeRoomToken = (roomId: string): { allowed: boolean; retryAfterMs: number } => {
    const now = Date.now();
    const bucket = roomBuckets.get(roomId) ?? { tokens: roomMessageCapacity, updatedAt: now };
    const elapsedSeconds = Math.max(0, now - bucket.updatedAt) / 1000;
    bucket.tokens = Math.min(roomMessageCapacity, bucket.tokens + elapsedSeconds * roomMessageRefillPerSecond);
    bucket.updatedAt = now;
    if (bucket.tokens < 1) {
      roomBuckets.set(roomId, bucket);
      return { allowed: false, retryAfterMs: Math.ceil((1 - bucket.tokens) * 1000 / roomMessageRefillPerSecond) };
    }
    bucket.tokens -= 1;
    roomBuckets.set(roomId, bucket);
    return { allowed: true, retryAfterMs: 0 };
  };

  io.on("connection", (socket) => {
    const userId = typeof socket.handshake.auth.userId === "string" ? socket.handshake.auth.userId : socket.id;
    const activeRooms = new Set<string>();

    const refreshPresence = async (roomId: string) => {
      if (!publisher) return;
      await publisher.set(presenceKey(roomId, socket.id), userId, { EX: presenceTtlSeconds });
    };

    const leaveRoom = async (roomId: string) => {
      activeRooms.delete(roomId);
      socket.leave(roomId);
      if (publisher) await publisher.del(presenceKey(roomId, socket.id));
      await emitPresence(roomId);
    };

    socket.on("join_room", async (request, acknowledge) => {
      const roomId = request?.roomId?.trim();
      if (!roomId) {
        socket.emit("error", { code: "INVALID_ROOM", message: "A room ID is required." });
        acknowledge?.({ ok: false });
        return;
      }
      socket.join(roomId);
      activeRooms.add(roomId);
      await refreshPresence(roomId);
      const users = await roomUsers(roomId);
      await emitPresence(roomId);
      acknowledge?.({ ok: true, users });
    });

    socket.on("leave_room", async (request, acknowledge) => {
      const roomId = request?.roomId?.trim();
      if (!roomId || !activeRooms.has(roomId)) {
        acknowledge?.({ ok: false });
        return;
      }
      await leaveRoom(roomId);
      acknowledge?.({ ok: true });
    });

    socket.on("presence_heartbeat", async (acknowledge) => {
      await Promise.all([...activeRooms].map(refreshPresence));
      acknowledge?.({ ok: true });
    });

    socket.on("message", async (incoming, acknowledge) => {
      const text = incoming?.text?.trim();
      const roomId = incoming?.roomId?.trim();
      if (!text || !roomId) {
        socket.emit("error", { code: "INVALID_MESSAGE", message: "A room ID and message text are required." });
        acknowledge?.({ ok: false });
        return;
      }
      if (!activeRooms.has(roomId)) {
        socket.emit("error", { code: "ROOM_NOT_JOINED", message: "Join the room before sending a message." });
        acknowledge?.({ ok: false });
        return;
      }
      const roomLimit = consumeRoomToken(roomId);
      if (!roomLimit.allowed) {
        socket.emit("error", {
          code: "ROOM_OVERLOADED",
          message: `Room is temporarily overloaded. Try again in ${roomLimit.retryAfterMs}ms.`,
          retryAfterMs: roomLimit.retryAfterMs
        });
        acknowledge?.({ ok: false, retryAfterMs: roomLimit.retryAfterMs });
        return;
      }
      const rateLimit = await consumeToken(userId);
      if (!rateLimit.allowed) {
        socket.emit("error", {
          code: "RATE_LIMITED",
          message: `Message limit reached. Try again in ${rateLimit.retryAfterMs}ms.`,
          retryAfterMs: rateLimit.retryAfterMs
        });
        acknowledge?.({ ok: false, retryAfterMs: rateLimit.retryAfterMs });
        return;
      }

      const message: ChatMessage = {
        id: randomUUID(),
        roomId,
        userId,
        text,
        sentAt: new Date().toISOString(),
        instanceId: options.instanceId
      };
      io.to(roomId).volatile.emit("message", message);
      acknowledge?.({ ok: true });
    });

    socket.on("disconnect", () => {
      if (closing) return;
      Promise.all([...activeRooms].map(leaveRoom)).catch(() => undefined);
    });
  });

  return {
    app,
    httpServer,
    io,
    async start() {
      if (options.redisUrl) {
        publisher = createClient({ url: options.redisUrl });
        subscriber = publisher.duplicate();
        await Promise.all([publisher.connect(), subscriber.connect()]);
        io.adapter(createAdapter(publisher, subscriber));
      }
      await new Promise<void>((resolve) => httpServer.listen(options.port, resolve));
    },
    async stop() {
      closing = true;
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await Promise.all([publisher?.quit(), subscriber?.quit()]);
    }
  };
}
