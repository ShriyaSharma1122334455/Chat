import { createChatServer } from "./chat-server.js";

const port = Number(process.env.PORT ?? 3000);
const instanceId = process.env.INSTANCE_ID ?? `instance-${port}`;
const server = createChatServer({
  instanceId,
  port,
  redisUrl: process.env.REDIS_URL,
  rateLimitCapacity: process.env.RATE_LIMIT_CAPACITY ? Number(process.env.RATE_LIMIT_CAPACITY) : undefined,
  rateLimitRefillPerSecond: process.env.RATE_LIMIT_REFILL_PER_SECOND ? Number(process.env.RATE_LIMIT_REFILL_PER_SECOND) : undefined,
  rateLimitLeaseSize: process.env.RATE_LIMIT_LEASE_SIZE ? Number(process.env.RATE_LIMIT_LEASE_SIZE) : undefined,
  roomMessageCapacity: process.env.ROOM_MESSAGE_CAPACITY ? Number(process.env.ROOM_MESSAGE_CAPACITY) : undefined,
  roomMessageRefillPerSecond: process.env.ROOM_MESSAGE_REFILL_PER_SECOND ? Number(process.env.ROOM_MESSAGE_REFILL_PER_SECOND) : undefined,
  maxConnections: process.env.MAX_CONNECTIONS ? Number(process.env.MAX_CONNECTIONS) : undefined
});

server.start().then(() => {
  console.log(`Chat server ${instanceId} listening on ${port}`);
});

export { server };
