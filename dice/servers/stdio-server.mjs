// A dependency-free MCP server over stdio: newline-delimited JSON-RPC 2.0 on stdin and stdout.
// Only the methods a tools-only server needs are handled.
import { createInterface } from "node:readline";

const PROTOCOL_VERSION = "2025-06-18";

/**
 * @param {{ name: string, version: string, tools: Array<{ name: string, description: string, inputSchema: object, call: (args: Record<string, unknown>) => string }> }} server
 */
export function serveStdio(server) {
  const toolsByName = new Map(server.tools.map((tool) => [tool.name, tool]));

  const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const reply = (id, result) => send({ jsonrpc: "2.0", id, result });
  const fail = (id, code, message) => send({ jsonrpc: "2.0", id, error: { code, message } });

  const handle = (request) => {
    const { id, method, params } = request;
    // Notifications carry no id and get no response.
    if (id === undefined) return;
    switch (method) {
      case "initialize":
        return reply(id, {
          protocolVersion: params?.protocolVersion ?? PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: server.name, version: server.version },
        });
      case "ping":
        return reply(id, {});
      case "tools/list":
        return reply(id, {
          tools: server.tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        });
      case "tools/call": {
        const tool = toolsByName.get(params?.name);
        if (!tool) return fail(id, -32602, `Unknown tool "${params?.name}".`);
        try {
          return reply(id, { content: [{ type: "text", text: tool.call(params?.arguments ?? {}) }] });
        } catch (error) {
          return reply(id, {
            content: [{ type: "text", text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          });
        }
      }
      default:
        return fail(id, -32601, `Method "${method}" is not supported.`);
    }
  };

  createInterface({ input: process.stdin }).on("line", (line) => {
    if (line.trim() === "") return;
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return fail(null, -32700, "Request is not valid JSON.");
    }
    handle(request);
  });
}
