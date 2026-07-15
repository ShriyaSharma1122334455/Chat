import { createLoadBalancer } from "./load-balancer.js";

const port = Number(process.env.PROXY_PORT ?? 8080);
const upstreams = (process.env.CHAT_UPSTREAMS ?? "http://127.0.0.1:3000,http://127.0.0.1:3001")
  .split(",")
  .map((upstream) => upstream.trim())
  .filter(Boolean);
const proxy = createLoadBalancer({ port, upstreams });

proxy.start().then(() => {
  console.log(`Chat load balancer listening on ${port}`);
});

export { proxy };
