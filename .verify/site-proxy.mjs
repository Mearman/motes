// Serves the deployed app at the root of a local port, so checks written for the preview run against it. Each file is fetched from the site once and held, and every fetch is logged with its outcome, so a stall of the network is told apart from a fault of the app.
import { createServer } from "node:http";
const [port, site] = process.argv.slice(2);
const DROPPED = ["content-encoding", "content-length", "transfer-encoding", "connection", "strict-transport-security", "alt-svc"];
const held = new Map();
async function load(path) {
  const from = new Date().toISOString();
  try {
    const answer = await fetch(site + path, { signal: AbortSignal.timeout(30_000) });
    const body = Buffer.from(await answer.arrayBuffer());
    console.log("PROXY", from, new Date().toISOString(), answer.status, body.length, path);
    return { body, headers: Object.fromEntries([...answer.headers].filter(([name]) => !DROPPED.includes(name))), status: answer.status };
  } catch (error) {
    console.log("PROXY FAILED", from, new Date().toISOString(), path, String(error));
    held.delete(path);
    throw error;
  }
}
createServer(async (request, response) => {
  const path = request.url.startsWith("/motes/") ? request.url : "/motes" + request.url;
  if (!held.has(path)) held.set(path, load(path));
  try {
    const { body, headers, status } = await held.get(path);
    response.writeHead(status, headers);
    response.end(request.method === "HEAD" ? undefined : body);
  } catch (error) { response.writeHead(502); response.end(String(error)); }
}).listen(Number(port), "127.0.0.1");
