import { BRIEFING_VERSION, OPENAPI_GUIDANCE } from "./guidance";
// OpenAPI 3.1 document generated from the tool registry, so the docs always
// match the code (scopes, inputs, methods).
import { z } from "zod";
import { ALL_READ_TOOLS, PROPOSE_TOOLS, REPORT_TOOLS } from "./registry";
import { SCOPE_LABELS } from "./scopes";

type Json = Record<string, unknown>;

export function zodToJson(s: z.ZodTypeAny): Json {
  const d = s._def as { typeName: string } & Record<string, unknown>;
  switch (d.typeName) {
    case "ZodOptional":
    case "ZodNullable":
      return zodToJson(d.innerType as z.ZodTypeAny);
    case "ZodDefault":
      return { ...zodToJson(d.innerType as z.ZodTypeAny), default: (d.defaultValue as () => unknown)() };
    case "ZodEffects":
      return zodToJson(d.schema as z.ZodTypeAny);
    case "ZodString":
      return { type: "string" };
    case "ZodNumber":
      return { type: (d.checks as Array<{ kind: string }>).some((c) => c.kind === "int") ? "integer" : "number" };
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodEnum":
      return { type: "string", enum: d.values as string[] };
    case "ZodArray":
      return { type: "array", items: zodToJson(d.type as z.ZodTypeAny) };
    case "ZodObject": {
      const shape = (s as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>;
      const required = Object.entries(shape).filter(([, v]) => !v.isOptional()).map(([k]) => k);
      return { type: "object", properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, zodToJson(v)])), ...(required.length ? { required } : {}) };
    }
    default:
      return {};
  }
}

const err = { $ref: "#/components/schemas/Error" };
const errors = {
  "401": { description: "Missing, invalid, revoked or expired key (always the same response).", content: { "application/json": { schema: err } } },
  "403": { description: "The key lacks the required scope.", content: { "application/json": { schema: err } } },
  "404": { description: "Unknown tool, or Connect is disabled.", content: { "application/json": { schema: err } } },
  "429": { description: "Rate limited (60 requests per minute per key).", content: { "application/json": { schema: err } } },
};

export function openApiDocument(baseUrl: string) {
  const paths: Json = {
    "/api/connect/v1/pair": {
      post: {
        operationId: "pair",
        summary:
          "One-click connection: exchange the ONE-TIME code the user sent you (valid 10 minutes, single use) for an assistant key. No Authorization header. Keep the returned key only in your secure Vault item 'FitPilot' (never in chat), send it as Authorization: Bearer on every tool call, and send a User-Agent such as FitPilot-Assistant/1.0.",
        security: [],
        requestBody: { required: true, content: { "application/json": { schema: { type: "object", properties: { code: { type: "string", example: "K7M4-QX9P" }, assistantName: { type: "string", example: "אודיה", description: "Your display name, shown to the user on approval screens (max 40)." } }, required: ["code"] } } } },
        responses: {
          "201": { description: "Key issued (shown once)", content: { "application/json": { example: { ok: true, data: { token: "fpc_…", tokenType: "Bearer", expiresAt: "2027-03-21T06:00:00.000Z", scopes: ["read:today"], connectionName: "Instinct" } } } } },
          "400": { description: "Wrong, expired, cancelled or already used code (always the same response).", content: { "application/json": { schema: err } } },
          "409": { description: "The user already has 10 active connections.", content: { "application/json": { schema: err } } },
          "429": { description: "Too many failed codes from this address; wait 15 minutes.", content: { "application/json": { schema: err } } },
        },
      },
    },
    "/api/connect/v1/probe": {
      get: {
        operationId: "probe",
        summary: "Temporary Bearer probe (no data). Returns ok when the probe token is sent in Authorization: Bearer.",
        security: [{ bearer: [] }],
        responses: { "200": { description: "Probe token accepted", content: { "application/json": { example: { ok: true, service: "fitpilot", scope: "connect:probe", expiresAt: "2026-12-09T21:00:00.000Z" } } } }, "401": errors["401"] },
      },
    },
  };
  for (const t of ALL_READ_TOOLS) {
    const shape = (t.input as z.AnyZodObject).shape as Record<string, z.ZodTypeAny>;
    paths[`/api/connect/v1/tools/${t.name}`] = {
      get: {
        operationId: t.name,
        summary: t.summary,
        "x-required-scope": t.scope,
        security: [{ bearer: [t.scope] }],
        parameters: [
          ...Object.entries(shape).map(([k, v]) => ({ name: k, in: "query", required: !v.isOptional(), schema: zodToJson(v) })),
          ...(t.text ? [{ name: "format", in: "query", required: false, schema: { type: "string", enum: ["json", "text"] }, description: "text = short Hebrew summary (text/plain)" }] : []),
        ],
        responses: { "200": { description: "ok", content: { "application/json": { example: { ok: true, tool: t.name, asOf: "2026-12-02T21:00:00.000Z", timezone: "Asia/Jerusalem", data: {} } } } }, ...errors },
      },
    };
  }
  for (const t of REPORT_TOOLS) {
    paths[`/api/connect/v1/tools/${t.name}`] = {
      post: {
        operationId: t.name,
        summary: t.summary,
        "x-required-scope": t.scope,
        security: [{ bearer: [t.scope] }],
        requestBody: { required: true, content: { "application/json": { schema: zodToJson(t.input) } } },
        responses: { "201": { description: "Coordination record saved (no user data changed)." }, ...errors },
      },
    };
  }
  for (const t of PROPOSE_TOOLS) {
    paths[`/api/connect/v1/tools/${t.name}`] = {
      post: {
        operationId: t.name,
        summary: t.summary,
        "x-required-scope": t.scope,
        security: [{ bearer: [t.scope] }],
        requestBody: { required: true, content: { "application/json": { schema: zodToJson(t.input) } } },
        responses: {
          "201": { description: "Pending proposal created. Nothing is saved until the user approves in FitPilot." },
          "200": { description: "Same clientRequestId and same content: the existing proposal is returned (no duplicate)." },
          "409": { description: "clientRequestId reused with different content.", content: { "application/json": { schema: err } } },
          "422": { description: "Unmatched food item, future date, entry not found, inconsistent macros or no change.", content: { "application/json": { schema: err } } },
          ...errors,
        },
      },
    };
  }
  return {
    openapi: "3.1.0",
    info: {
      title: "FitPilot Connect",
      version: "1.1.0",
      "x-briefing-version": BRIEFING_VERSION,
      description:
        OPENAPI_GUIDANCE +
        " ——— ABOUT THE API: Optional, permission-scoped access for external AI assistants. Each key belongs to one user; there is no way to choose another user. Assistants can read and PROPOSE four kinds of new entries (meal, water, weight, workout); every proposal is saved only after the user approves it inside FitPilot. No delete/edit/undo, no target/plan/profile/settings changes. Dates are local YYYY-MM-DD in the user's timezone.",
    },
    servers: [{ url: baseUrl }],
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer", description: "Personal assistant key (fpc_…), created in FitPilot → Settings → Connected assistants. Header only, never in the URL." } },
      schemas: { Error: { type: "object", properties: { ok: { const: false }, error: { type: "object", properties: { code: { type: "string" }, details: { type: "object" } } } } } },
    },
    "x-scopes": SCOPE_LABELS,
    paths,
  };
}
