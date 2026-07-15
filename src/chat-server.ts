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

  io.on("connection", (socket) => {
    const userId = typeof socket.handshake.auth.userId === "string" ? socket.handshake.auth.userId : socket.id;

    socket.on("message", (incoming, acknowledge) => {
      const text = incoming?.text?.trim();
      if (!text) {
        socket.emit("error", { code: "INVALID_MESSAGE", message: "Message text is required." });
        acknowledge?.({ ok: false });
        return;
      }

      const message: ChatMessage = {
        id: randomUUID(),
        userId,
        text,
        sentAt: new Date().toISOString(),
        instanceId: options.instanceId
      };
      io.emit("message", message);
      acknowledge?.({ ok: true });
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
      await new Promise<void>((resolve) => io.close(() => resolve()));
      await Promise.all([publisher?.quit(), subscriber?.quit()]);
    }
  };
}
