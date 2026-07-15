import { createServer, type Server as HttpServer } from "node:http";
import httpProxy from "http-proxy";

export interface LoadBalancerOptions {
  port: number;
  upstreams: string[];
}

export interface LoadBalancer {
  httpServer: HttpServer;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

export function createLoadBalancer(options: LoadBalancerOptions): LoadBalancer {
  if (options.upstreams.length === 0) throw new Error("At least one upstream is required.");
  const proxy = httpProxy.createProxyServer({ ws: true, xfwd: true });
  let upstreamIndex = 0;
  const nextUpstream = () => {
    const target = options.upstreams[upstreamIndex % options.upstreams.length];
    upstreamIndex += 1;
    return target;
  };
  const httpServer = createServer((request, response) => {
    if (request.url === "/health") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ ok: true, upstreams: options.upstreams }));
      return;
    }
    proxy.web(request, response, { target: nextUpstream() });
  });

  httpServer.on("upgrade", (request, socket, head) => {
    proxy.ws(request, socket, head, { target: nextUpstream() });
  });

  proxy.on("error", (error, _request, response) => {
    console.error(`Proxy error: ${error.message}`);
    if (response && "writeHead" in response) {
      response.writeHead(502);
      response.end();
    }
  });

  return {
    httpServer,
    start: () => new Promise((resolve) => httpServer.listen(options.port, resolve)),
    stop: () => new Promise((resolve) => httpServer.close(() => resolve()))
  };
}
