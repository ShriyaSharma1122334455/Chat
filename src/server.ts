import { createChatServer } from "./chat-server.js";

const port = Number(process.env.PORT ?? 3000);
const instanceId = process.env.INSTANCE_ID ?? `instance-${port}`;
const server = createChatServer({ instanceId, port, redisUrl: process.env.REDIS_URL });

server.start().then(() => {
  console.log(`Chat server ${instanceId} listening on ${port}`);
});

export { server };
