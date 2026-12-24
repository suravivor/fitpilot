// MCP server (streamable HTTP, JSON responses) over FitPilot's existing Connect tools — connection phase 2.
// Every tools/call goes through the SAME handler as the REST API (handleTool): same key check, scopes, rate limit,
// proposals (pending / chat-confirmed / self-reported rules), audit. MCP adds no new permission of its own.
import { authenticate } from "./auth";
import { handleTool } from "./dispatch";
import { zodToJson } from "./openapi";
import { ALL_READ_TOOLS, PROPOSE_TOOLS, REPORT_TOOLS } from "./registry";
import { BRIEFING_VERSION } from "./guidance";
import type { Scope } from "./scopes";

export const MCP_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

type RpcRequest = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const rpc = (id: RpcRequest["id"], result: unknown) => ({ jsonrpc: "2.0", id: id ?? null, result });
const rpcError = (id: RpcRequest["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

function allTools() {
  return [
    ...ALL_READ_TOOLS.map((t) => ({ name: t.name, scope: t.scope, method: t.method, summary: t.summary, input: t.input })),
    ...PROPOSE_TOOLS.map((t) => ({ name: t.name, scope: t.scope, method: t.method, summary: t.summary, input: t.input })),
    ...REPORT_TOOLS.map((t) => ({ name: t.name, scope: t.scope, method: t.method, summary: t.summary, input: t.input })),
  ];
}

/** Tools this key may call (its scopes), in MCP form. */
export function toolsFor(scopes: Scope[]) {
  return allTools()
    .filter((t) => scopes.includes(t.scope as Scope))
    .map((t) => {
      const schema = zodToJson(t.input) as Record<string, unknown>;
      return { name: t.name, description: t.summary, inputSchema: schema.type === "object" ? schema : { type: "object", properties: {} } };
    });
}

export function unauthorizedResponse(origin: string): Response {
  return new Response(JSON.stringify(rpcError(null, -32001, "Unauthorized: sign in with OAuth (see WWW-Authenticate) or send a FitPilot key.")), {
    status: 401,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      "www-authenticate": `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`,
    },
  });
}

export async function handleMcp(req: Request, db: D1Database): Promise<Response> {
  const origin = new URL(req.url).origin;
  const auth = await authenticate(db, req);
  if (!auth.ok) return auth.status === 429 ? new Response(JSON.stringify(rpcError(null, -32002, "Rate limited")), { status: 429, headers: { "content-type": "application/json" } }) : unauthorizedResponse(origin);
  let msg: RpcRequest;
  try {
    msg = (await req.json()) as RpcRequest;
  } catch {
    return Response.json(rpcError(null, -32700, "Parse error"), { status: 400 });
  }
  if (Array.isArray(msg) || msg?.jsonrpc !== "2.0" || typeof msg.method !== "string") return Response.json(rpcError(null, -32600, "Invalid Request"), { status: 400 });
  const isNotification = msg.id === undefined;
  const headers = { "cache-control": "no-store" };

  switch (msg.method) {
    case "initialize": {
      const asked = String((msg.params?.protocolVersion as string) ?? "");
      return Response.json(
        rpc(msg.id, {
          protocolVersion: MCP_PROTOCOL_VERSIONS.includes(asked) ? asked : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: "FitPilot", version: BRIEFING_VERSION },
          instructions: "Call get_briefing first in every conversation and follow assistant_guidance. Writes are proposals; read approvalRequired in each answer.",
        }),
        { headers }
      );
    }
    case "notifications/initialized":
    case "notifications/cancelled":
      return new Response(null, { status: 202 });
    case "ping":
      return Response.json(rpc(msg.id, {}), { headers });
    case "tools/list":
      return Response.json(rpc(msg.id, { tools: toolsFor(auth.token.scopes) }), { headers });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      const tool = allTools().find((t) => t.name === name);
      if (!tool) return Response.json(rpcError(msg.id, -32602, `Unknown tool: ${name}`), { headers });
      const url = new URL(`${origin}/api/connect/v1/tools/${name}`);
      const init: RequestInit = { method: tool.method, headers: { authorization: req.headers.get("authorization") ?? "", "user-agent": req.headers.get("user-agent") ?? "mcp" } };
      if (tool.method === "GET") {
        for (const [k, v] of Object.entries(args)) if (v != null) url.searchParams.set(k, String(v));
      } else {
        (init.headers as Record<string, string>)["content-type"] = "application/json";
        init.body = JSON.stringify(args);
      }
      const res = await handleTool(new Request(url, init), name);
      const text = await res.text();
      return Response.json(rpc(msg.id, { content: [{ type: "text", text }], isError: res.status >= 400 }), { headers });
    }
    default:
      if (isNotification) return new Response(null, { status: 202 });
      return Response.json(rpcError(msg.id, -32601, `Method not found: ${msg.method}`), { headers });
  }
}
