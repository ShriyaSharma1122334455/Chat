import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import cors from "cors";
import express from "express";
import { Server } from "socket.io";
import type { ClientToServerEvents, ChatMessage, ServerToClientEvents } from "./types.js";

const port = Number(process.env.PORT ?? 3000);
const instanceId = process.env.INSTANCE_ID ?? `instance-${port}`;
const app = express();
app.use(cors());
app.get("/health", (_request, response) => {
  response.json({ ok: true, instanceId });
});

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents>(httpServer, {
  cors: { origin: "*" }
});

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
      instanceId
    };
    io.emit("message", message);
    acknowledge?.({ ok: true });
  });
});

httpServer.listen(port, () => {
  console.log(`Chat server ${instanceId} listening on ${port}`);
});

export { app, httpServer, io };
