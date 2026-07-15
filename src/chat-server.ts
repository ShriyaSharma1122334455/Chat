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
  let publisher: RedisClientType | undefined;
  let subscriber: RedisClientType | undefined;
  let closing = false;
  const presenceTtlSeconds = options.presenceTtlSeconds ?? 30;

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

    socket.on("message", (incoming, acknowledge) => {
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

      const message: ChatMessage = {
        id: randomUUID(),
        roomId,
        userId,
        text,
        sentAt: new Date().toISOString(),
        instanceId: options.instanceId
      };
      io.to(roomId).emit("message", message);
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
