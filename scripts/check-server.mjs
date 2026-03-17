import { spawn } from "node:child_process";

const server = spawn(process.execPath, ["./src/server.mjs"], {
  cwd: new URL("..", import.meta.url),
  stdio: ["pipe", "pipe", "inherit"]
});

let buffer = Buffer.alloc(0);
const responses = [];

server.stdout.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (true) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd === -1) {
      return;
    }
    const header = buffer.subarray(0, headerEnd).toString("utf8");
    const match = header.match(/Content-Length:\s*(\d+)/i);
    if (!match) {
      throw new Error("Missing Content-Length");
    }
    const contentLength = Number.parseInt(match[1], 10);
    const messageEnd = headerEnd + 4 + contentLength;
    if (buffer.length < messageEnd) {
      return;
    }
    const payload = buffer.subarray(headerEnd + 4, messageEnd).toString("utf8");
    buffer = buffer.subarray(messageEnd);
    responses.push(JSON.parse(payload));
  }
});

function send(message) {
  const payload = Buffer.from(JSON.stringify(message), "utf8");
  server.stdin.write(`Content-Length: ${payload.length}\r\n\r\n`);
  server.stdin.write(payload);
}

send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    clientInfo: { name: "check-server", version: "0.1.0" },
    capabilities: {}
  }
});

send({
  jsonrpc: "2.0",
  method: "notifications/initialized",
  params: {}
});

send({
  jsonrpc: "2.0",
  id: 2,
  method: "tools/list",
  params: {}
});

setTimeout(() => {
  server.kill();
  const initializeResponse = responses.find((entry) => entry.id === 1);
  const toolsResponse = responses.find((entry) => entry.id === 2);

  if (!initializeResponse || !toolsResponse) {
    console.error("Server did not return expected responses.");
    process.exit(1);
  }

  const toolNames = toolsResponse.result.tools.map((tool) => tool.name);
  console.log(JSON.stringify({
    initialize: initializeResponse.result,
    toolNames
  }, null, 2));
  process.exit(0);
}, 500);
