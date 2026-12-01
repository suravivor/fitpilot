// Workers AI adapter.
//
// Cloudflare's catalog changes (models are added and deprecated), and
// different models take different input shapes and return different
// output shapes (`{ response }` vs OpenAI-style `{ choices }`). Everything
// that talks to a model goes through here, so:
//  - model ids live in one place and can be overridden with env vars
//    (VISION_MODEL / COACH_MODEL) without a code change;
//  - each call tries a short fallback chain, so one unavailable model
//    degrades to the next instead of breaking the feature;
//  - callers always get plain text back (or "" on total failure — they
//    must have a deterministic fallback).
import { getVar } from "../cf";

// Catalog verified against Cloudflare's model pages (Dec 2026):
//  - @cf/google/gemma-4-26b-a4b-it: current; OpenAI-style chat schema,
//    `max_completion_tokens` (max_tokens is deprecated), reasoning on by
//    default (chat_template_kwargs.enable_thinking).
//  - @cf/meta/llama-3.2-11b-vision-instruct: current; documented input is
//    `prompt` + `image` (byte array). Requires a ONE-TIME Meta licence
//    acceptance per Cloudflare account (a request with prompt "agree") —
//    until then its calls fail and the chain moves on. FitPilot never sends
//    "agree" itself: accepting a licence is the account owner's decision.
//  - @cf/moondream/moondream3.1-9B-A2B: current; task-based schema
//    (`task`, `image` as data URI, `question`), answer in `answer`.
//  - @cf/meta/llama-3.3-70b-instruct-fp8-fast, @cf/meta/llama-4-scout-17b-16e-instruct:
//    current; `messages` + `max_tokens`, answer in `response`.
// Retired and therefore removed: llava-1.5-7b-hf, llama-3.1-8b-instruct.

/** How a model expects a vision request. */
export type VisionStyle = "openai_parts" | "prompt_image_bytes" | "moondream_query";
/** How a model expects a text-chat request. */
export type TextStyle = "openai_chat" | "workers_chat";

export interface ModelSpec {
  id: string;
  text?: TextStyle;
  vision?: VisionStyle;
  /** Needs a one-time licence acceptance on the Cloudflare account. */
  requiresLicense?: boolean;
  /** Gemma-4-style params: max_completion_tokens + chat_template_kwargs.enable_thinking. */
  openaiParams?: boolean;
}

export const GEMMA_4 = "@cf/google/gemma-4-26b-a4b-it";
export const LLAMA_32_VISION = "@cf/meta/llama-3.2-11b-vision-instruct";
export const MOONDREAM_31 = "@cf/moondream/moondream3.1-9B-A2B";
export const LLAMA_33_70B = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
export const LLAMA_4_SCOUT = "@cf/meta/llama-4-scout-17b-16e-instruct";

/** Text models for the coach, best first. */
export const TEXT_MODELS: ModelSpec[] = [
  { id: GEMMA_4, text: "openai_chat", openaiParams: true },
  { id: LLAMA_33_70B, text: "workers_chat" },
  { id: LLAMA_4_SCOUT, text: "workers_chat" },
];

/** Vision models for meal photos, best first. */
export const VISION_MODELS: ModelSpec[] = [
  { id: GEMMA_4, vision: "openai_parts", openaiParams: true },
  { id: LLAMA_32_VISION, vision: "prompt_image_bytes", requiresLicense: true },
  { id: MOONDREAM_31, vision: "moondream_query" },
];

/**
 * Models Cloudflare has retired. Never called — even if an env override
 * (VISION_MODEL / COACH_MODEL) still names one of them.
 */
export const RETIRED_MODELS = new Set<string>([
  "@cf/llava-hf/llava-1.5-7b-hf",
  "@cf/meta/llama-3.1-8b-instruct",
  "@cf/meta/llama-3.1-8b-instruct-awq",
  "@cf/meta/llama-3.1-8b-instruct-fp8",
  "@cf/meta/llama-3.1-70b-instruct",
  "@cf/meta/llama-3-8b-instruct",
  "@cf/meta/llama-3-8b-instruct-awq",
  "@cf/google/gemma-3-12b-it",
  "@cf/unum/uform-gen2-qwen-500m",
]);

/** Fallback order, with an optional override first. Retired ids are dropped. */
export function chain(list: ModelSpec[], override: string | undefined, kind: "text" | "vision"): ModelSpec[] {
  const active = list.filter((m) => !RETIRED_MODELS.has(m.id));
  if (!override || RETIRED_MODELS.has(override)) return active;
  const known = active.find((m) => m.id === override);
  // An unknown override is assumed to speak the common format for its kind.
  const spec: ModelSpec = known ?? (kind === "text" ? { id: override, text: "workers_chat" } : { id: override, vision: "openai_parts" });
  return [spec, ...active.filter((m) => m.id !== override)];
}

export function extractText(r: unknown): string {
  if (r == null) return "";
  if (typeof r === "string") return r;
  const o = r as Record<string, unknown>;
  if (typeof o.response === "string") return o.response;
  if (o.response && typeof o.response === "object") return JSON.stringify(o.response);
  const choices = o.choices as Array<{ message?: { content?: unknown } }> | undefined;
  const content = choices?.[0]?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.map((p) => (typeof p === "string" ? p : (p as { text?: string }).text ?? "")).join("");
  if (typeof o.answer === "string") return o.answer; // Moondream `query`
  if (typeof o.caption === "string") return o.caption; // Moondream `caption`
  if (typeof o.description === "string") return o.description;
  return "";
}

/** Remove reasoning blocks some models emit inline. */
export function stripThinking(s: string): string {
  return s.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/^\s*<\|?channel\|?>.*$/gim, "").trim();
}

/** Rejects if `p` doesn't settle within `ms` (the model call itself is abandoned). */
export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

// Per-attempt and total time budgets: a slow or unavailable model must not
// leave the user staring at a spinner — after the budget, callers fall back.
const TEXT_ATTEMPT_MS = 20_000;
const TEXT_BUDGET_MS = 30_000;
const VISION_ATTEMPT_MS = 35_000;
const VISION_BUDGET_MS = 50_000;

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface RunResult {
  text: string;
  model: string | null;
  errors: string[];
}

/** Request body for a text model, in the shape that model documents. */
export function buildTextInput(m: ModelSpec, messages: ChatMessage[], opts: { maxTokens?: number; temperature?: number } = {}) {
  const maxTokens = opts.maxTokens ?? 500;
  const temperature = opts.temperature ?? 0.4;
  if (m.text === "openai_chat" && m.openaiParams) {
    // Gemma 4: max_tokens is deprecated; reasoning would spend the token budget on hidden thoughts.
    return { messages, max_completion_tokens: maxTokens, temperature, chat_template_kwargs: { enable_thinking: false } };
  }
  return { messages, max_tokens: maxTokens, temperature };
}

export async function runText(
  ai: Ai,
  messages: ChatMessage[],
  opts: { maxTokens?: number; temperature?: number } = {}
): Promise<RunResult> {
  const errors: string[] = [];
  const started = Date.now();
  for (const m of chain(TEXT_MODELS, getVar("COACH_MODEL"), "text")) {
    const left = TEXT_BUDGET_MS - (Date.now() - started);
    if (left < 3000) {
      errors.push("budget exhausted");
      break;
    }
    try {
      const r = await withTimeout(
        (ai as unknown as { run: (id: string, input: unknown) => Promise<unknown> }).run(m.id, buildTextInput(m, messages, opts)),
        Math.min(TEXT_ATTEMPT_MS, left)
      );
      const text = stripThinking(extractText(r));
      if (text) return { text, model: m.id, errors };
      errors.push(`${m.id}: empty`);
    } catch (e) {
      errors.push(`${m.id}: ${String(e).slice(0, 200)}`);
    }
  }
  return { text: "", model: null, errors };
}

function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** Request body for a vision model, in the shape that model documents. */
export function buildVisionInput(m: ModelSpec, image: Uint8Array, contentType: string, system: string, prompt: string, opts: { maxTokens?: number } = {}) {
  const dataUri = `data:${contentType || "image/jpeg"};base64,${toBase64(image)}`;
  const maxTokens = opts.maxTokens ?? 1200;
  switch (m.vision) {
    case "prompt_image_bytes":
      // Llama 3.2 Vision: documented schema is prompt + image (array of 0-255 integers); no `messages` field.
      return { prompt: `${system}\n\n${prompt}`, image: Array.from(image), max_tokens: maxTokens, temperature: 0.1 };
    case "moondream_query":
      // Moondream 3.1: one question about one image (data URI); answer comes back in `answer`.
      return { task: "query", image: dataUri, question: `${system}\n\n${prompt}`, reasoning: false, temperature: 0.1, max_tokens: maxTokens };
    case "openai_parts":
    default:
      return {
        messages: [
          { role: "system", content: system },
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: dataUri } },
            ],
          },
        ],
        temperature: 0.1,
        ...(m.openaiParams ? { max_completion_tokens: maxTokens, chat_template_kwargs: { enable_thinking: false } } : { max_tokens: maxTokens }),
      };
  }
}

export async function runVision(
  ai: Ai,
  image: Uint8Array,
  contentType: string,
  system: string,
  prompt: string,
  opts: { maxTokens?: number } = {}
): Promise<RunResult> {
  const errors: string[] = [];
  const run = (ai as unknown as { run: (id: string, input: unknown) => Promise<unknown> }).run.bind(ai);
  const started = Date.now();
  for (const m of chain(VISION_MODELS, getVar("VISION_MODEL"), "vision")) {
    const left = VISION_BUDGET_MS - (Date.now() - started);
    if (left < 5000) {
      errors.push("budget exhausted");
      break;
    }
    try {
      const input = buildVisionInput(m, image, contentType, system, prompt, opts);
      const r = await withTimeout(run(m.id, input), Math.min(VISION_ATTEMPT_MS, left));
      const text = stripThinking(extractText(r));
      if (text) return { text, model: m.id, errors };
      errors.push(`${m.id}: empty`);
    } catch (e) {
      const msg = String(e).slice(0, 200);
      errors.push(m.requiresLicense ? `${m.id}: ${msg} (if this mentions the licence: send {"prompt":"agree"} once from the Cloudflare account)` : `${m.id}: ${msg}`);
    }
  }
  return { text: "", model: null, errors };
}

/** Pull the first JSON object/array out of model text (handles code fences and prose). */
export function extractJson(text: string): unknown | null {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const starts = [cleaned.indexOf("{"), cleaned.indexOf("[")].filter((i) => i >= 0);
  if (!starts.length) return null;
  const start = Math.min(...starts);
  const open = cleaned[start];
  const close = open === "{" ? "}" : "]";
  let depth = 0;
  let inStr = false;
  for (let i = start; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inStr) {
      if (ch === "\\") i++;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(cleaned.slice(start, i + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}
