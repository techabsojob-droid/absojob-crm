// ─── OpenAI client shared by the CRM's AI features (server only) ──
// Key: OPENAI_API_KEY (OPENAI-API-KEY is also read, as some .env files have it).
// Model: OPENAI_MODEL, default a small, cheap model with tool calling and structured output.

import OpenAI from "openai";
import type { ReasoningEffort } from "openai/resources/shared";

export const AI_MODEL = process.env.OPENAI_MODEL || "gpt-5.4-mini";

export const openaiKey = () => process.env.OPENAI_API_KEY || process.env["OPENAI-API-KEY"] || "";
export const aiConfigured = () => !!openaiKey();

let client: OpenAI | null = null;
export const openai = () => (client ??= new OpenAI({ apiKey: openaiKey() }));

/**
 * GPT-5 family models: reasoning off by default (cheapest, and Chat Completions takes tools
 * on them only that way). Other models don't take the setting at all.
 */
export function reasoningParams(): { reasoning_effort?: ReasoningEffort } {
    return /^(gpt-5|o\d)/.test(AI_MODEL) ? { reasoning_effort: (process.env.OPENAI_REASONING_EFFORT || "none") as ReasoningEffort } : {};
}
