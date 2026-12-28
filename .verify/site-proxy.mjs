// Serves the deployed app at the root of a local port, so checks written for the preview run against it.
import { createServer } from "node:http";
const [port, site] = process.argv.slice(2);
createServer(async (request, response) => {
  try {
    const answer = await fetch(site + (request.url.startsWith("/motes/") ? request.url : "/motes" + request.url), { method: request.method });
    const headers = Object.fromEntries([...answer.headers].filter(([name]) => !["content-encoding", "content-length", "transfer-encoding", "connection", "strict-transport-security", "alt-svc"].includes(name)));
    response.writeHead(answer.status, headers);
    response.end(Buffer.from(await answer.arrayBuffer()));
  } catch (error) { response.writeHead(502); response.end(String(error)); }
}).listen(Number(port), "127.0.0.1");
