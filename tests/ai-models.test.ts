import { beforeEach, describe, expect, it, vi } from "vitest";

// Control env overrides (VISION_MODEL / COACH_MODEL) per test.
const env: Record<string, string | undefined> = {};
vi.mock("@/lib/cf", () => ({ getVar: (k: string) => env[k] }));

import {
  GEMMA_4,
  LLAMA_32_VISION,
  LLAMA_33_70B,
  LLAMA_4_SCOUT,
  MOONDREAM_31,
  RETIRED_MODELS,
  TEXT_MODELS,
  VISION_MODELS,
  buildTextInput,
  buildVisionInput,
  chain,
  extractText,
  runText,
  runVision,
} from "@/lib/ai/run";

const IMG = new Uint8Array([255, 216, 255, 0, 17, 128]); // tiny fake JPEG
const SYS = "system rules";
const PROMPT = "return JSON";

beforeEach(() => {
  delete env.VISION_MODEL;
  delete env.COACH_MODEL;
});

describe("model registry", () => {
  it("keeps Gemma 4 26B as the primary model for vision and coach", () => {
    expect(VISION_MODELS[0].id).toBe(GEMMA_4);
    expect(TEXT_MODELS[0].id).toBe(GEMMA_4);
  });
  it("vision fallback order: Gemma 4 → Llama 3.2 Vision → Moondream 3.1", () => {
    expect(chain(VISION_MODELS, undefined, "vision").map((m) => m.id)).toEqual([GEMMA_4, LLAMA_32_VISION, MOONDREAM_31]);
  });
  it("coach fallback order: Gemma 4 → Llama 3.3 70B → Llama 4 Scout", () => {
    expect(chain(TEXT_MODELS, undefined, "text").map((m) => m.id)).toEqual([GEMMA_4, LLAMA_33_70B, LLAMA_4_SCOUT]);
  });
  it("contains no retired models", () => {
    for (const m of [...VISION_MODELS, ...TEXT_MODELS]) expect(RETIRED_MODELS.has(m.id), m.id).toBe(false);
    expect(RETIRED_MODELS.has("@cf/llava-hf/llava-1.5-7b-hf")).toBe(true);
    expect(RETIRED_MODELS.has("@cf/meta/llama-3.1-8b-instruct")).toBe(true);
  });
  it("marks Llama 3.2 Vision as needing the one-time licence acceptance", () => {
    expect(VISION_MODELS.find((m) => m.id === LLAMA_32_VISION)?.requiresLicense).toBe(true);
  });
});

describe("env overrides", () => {
  it("ignores an override that names a retired model", () => {
    expect(chain(VISION_MODELS, "@cf/llava-hf/llava-1.5-7b-hf", "vision").map((m) => m.id)).toEqual([GEMMA_4, LLAMA_32_VISION, MOONDREAM_31]);
    expect(chain(TEXT_MODELS, "@cf/meta/llama-3.1-8b-instruct", "text")[0].id).toBe(GEMMA_4);
  });
  it("moves a known override to the front without duplicating it", () => {
    const ids = chain(VISION_MODELS, MOONDREAM_31, "vision").map((m) => m.id);
    expect(ids).toEqual([MOONDREAM_31, GEMMA_4, LLAMA_32_VISION]);
  });
  it("gives an unknown override the common format without Gemma-only params", () => {
    const [spec] = chain(VISION_MODELS, "@cf/acme/new-vision", "vision");
    const input = buildVisionInput(spec, IMG, "image/jpeg", SYS, PROMPT) as Record<string, unknown>;
    expect(input.max_tokens).toBe(1200);
    expect(input).not.toHaveProperty("chat_template_kwargs");
    expect(input).not.toHaveProperty("max_completion_tokens");
  });
});

describe("vision input formats", () => {
  const spec = (id: string) => VISION_MODELS.find((m) => m.id === id)!;

  it("Gemma 4: OpenAI content parts with a data-URI image_url, max_completion_tokens, thinking off", () => {
    const input = buildVisionInput(spec(GEMMA_4), IMG, "image/jpeg", SYS, PROMPT) as {
      messages: Array<{ role: string; content: unknown }>;
      max_completion_tokens: number;
      chat_template_kwargs: { enable_thinking: boolean };
    };
    expect(input.messages[0]).toEqual({ role: "system", content: SYS });
    const parts = input.messages[1].content as Array<{ type: string; text?: string; image_url?: { url: string } }>;
    expect(parts[0]).toEqual({ type: "text", text: PROMPT });
    expect(parts[1].type).toBe("image_url");
    expect(parts[1].image_url!.url).toBe(`data:image/jpeg;base64,${Buffer.from(IMG).toString("base64")}`);
    expect(input.max_completion_tokens).toBe(1200);
    expect(input).not.toHaveProperty("max_tokens"); // deprecated for Gemma 4
    expect(input.chat_template_kwargs.enable_thinking).toBe(false);
  });

  it("Llama 3.2 Vision: documented prompt + image byte array, no messages", () => {
    const input = buildVisionInput(spec(LLAMA_32_VISION), IMG, "image/jpeg", SYS, PROMPT) as Record<string, unknown>;
    expect(input.prompt).toBe(`${SYS}\n\n${PROMPT}`);
    expect(input.image).toEqual([255, 216, 255, 0, 17, 128]);
    expect((input.image as number[]).every((b) => Number.isInteger(b) && b >= 0 && b <= 255)).toBe(true);
    expect(input).not.toHaveProperty("messages");
    expect(input.max_tokens).toBe(1200);
  });

  it("Moondream 3.1: task=query, image as base64 data URI, question carries the instructions", () => {
    const input = buildVisionInput(spec(MOONDREAM_31), IMG, "image/png", SYS, PROMPT) as Record<string, unknown>;
    expect(input.task).toBe("query");
    expect(input.image).toBe(`data:image/png;base64,${Buffer.from(IMG).toString("base64")}`);
    expect(input.question).toBe(`${SYS}\n\n${PROMPT}`);
    expect(input.reasoning).toBe(false);
    expect(input).not.toHaveProperty("messages");
    expect(input).not.toHaveProperty("prompt");
  });

  it("defaults the MIME type to image/jpeg", () => {
    const input = buildVisionInput(spec(MOONDREAM_31), IMG, "", SYS, PROMPT) as Record<string, unknown>;
    expect(String(input.image).startsWith("data:image/jpeg;base64,")).toBe(true);
  });
});

describe("text input formats", () => {
  const msgs = [{ role: "user" as const, content: "כמה חלבון נשאר לי?" }];
  it("Gemma 4: max_completion_tokens and thinking off", () => {
    const input = buildTextInput(TEXT_MODELS[0], msgs, { maxTokens: 300 }) as Record<string, unknown>;
    expect(input.max_completion_tokens).toBe(300);
    expect(input).not.toHaveProperty("max_tokens");
    expect(input.chat_template_kwargs).toEqual({ enable_thinking: false });
  });
  it.each([LLAMA_33_70B, LLAMA_4_SCOUT])("%s: messages + max_tokens", (id) => {
    const input = buildTextInput(TEXT_MODELS.find((m) => m.id === id)!, msgs, { maxTokens: 300 }) as Record<string, unknown>;
    expect(input).toEqual({ messages: msgs, max_tokens: 300, temperature: 0.4 });
  });
});

describe("output parsing", () => {
  it("reads each model's response shape", () => {
    expect(extractText({ choices: [{ message: { content: "gemma" } }] })).toBe("gemma");
    expect(extractText({ response: "llama" })).toBe("llama");
    expect(extractText({ answer: "moondream", caption: null, finish_reason: "stop" })).toBe("moondream");
    expect(extractText({ caption: "a plate", answer: null })).toBe("a plate");
  });
});

function fakeAi(handlers: Record<string, (input: unknown) => unknown>) {
  const calls: Array<{ id: string; input: unknown }> = [];
  const ai = {
    run: async (id: string, input: unknown) => {
      calls.push({ id, input });
      const h = handlers[id];
      if (!h) throw new Error(`model not found: ${id}`);
      return h(input);
    },
  } as unknown as Ai;
  return { ai, calls };
}

describe("fallback behaviour", () => {
  it("vision: Gemma fails → Llama 3.2 licence error → Moondream answers", async () => {
    const { ai, calls } = fakeAi({
      [GEMMA_4]: () => {
        throw new Error("5007: model capacity");
      },
      [LLAMA_32_VISION]: () => {
        throw new Error("5016: Prior to using this model, you must submit the prompt: 'agree'");
      },
      [MOONDREAM_31]: () => ({ answer: '{"is_food":true,"items":[]}', finish_reason: "stop" }),
    });
    const res = await runVision(ai, IMG, "image/jpeg", SYS, PROMPT);
    expect(calls.map((c) => c.id)).toEqual([GEMMA_4, LLAMA_32_VISION, MOONDREAM_31]);
    expect(res.model).toBe(MOONDREAM_31);
    expect(res.text).toContain("is_food");
    expect(res.errors[1]).toContain('"agree"'); // tells the owner how to enable Llama 3.2
    expect((calls[2].input as Record<string, unknown>).task).toBe("query");
  });

  it("vision: never calls a retired model, even when the env override names one", async () => {
    env.VISION_MODEL = "@cf/llava-hf/llava-1.5-7b-hf";
    const { ai, calls } = fakeAi({ [GEMMA_4]: () => ({ choices: [{ message: { content: "{}" } }] }) });
    const res = await runVision(ai, IMG, "image/jpeg", SYS, PROMPT);
    expect(calls.map((c) => c.id)).toEqual([GEMMA_4]);
    expect(res.model).toBe(GEMMA_4);
  });

  it("vision: all models failing returns empty text (caller shows an honest failure)", async () => {
    const { ai, calls } = fakeAi({});
    const res = await runVision(ai, IMG, "image/jpeg", SYS, PROMPT);
    expect(res.text).toBe("");
    expect(res.model).toBeNull();
    expect(calls).toHaveLength(3);
  });

  it("coach: empty Gemma answer falls through to Llama 3.3", async () => {
    const { ai, calls } = fakeAi({
      [GEMMA_4]: () => ({ choices: [{ message: { content: "" } }] }),
      [LLAMA_33_70B]: () => ({ response: "נשארו לך 40 גרם חלבון." }),
    });
    const res = await runText(ai, [{ role: "user", content: "?" }]);
    expect(calls.map((c) => c.id)).toEqual([GEMMA_4, LLAMA_33_70B]);
    expect(res.model).toBe(LLAMA_33_70B);
  });

  it("coach: retired COACH_MODEL override is ignored", async () => {
    env.COACH_MODEL = "@cf/meta/llama-3.1-8b-instruct";
    const { ai, calls } = fakeAi({ [GEMMA_4]: () => ({ choices: [{ message: { content: "ok" } }] }) });
    await runText(ai, [{ role: "user", content: "?" }]);
    expect(calls.map((c) => c.id)).toEqual([GEMMA_4]);
  });

  it("coach: Llama 4 Scout is the last resort", async () => {
    const { ai, calls } = fakeAi({ [LLAMA_4_SCOUT]: () => ({ response: "ok" }) });
    const res = await runText(ai, [{ role: "user", content: "?" }]);
    expect(calls.map((c) => c.id)).toEqual([GEMMA_4, LLAMA_33_70B, LLAMA_4_SCOUT]);
    expect(res.model).toBe(LLAMA_4_SCOUT);
  });
});
