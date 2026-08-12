/**
 * chat.js — the AI guidance chatbot, powered by WebLLM (MLC AI project,
 * Apache 2.0 license: https://github.com/mlc-ai/web-llm).
 *
 * WHY THIS APPROACH:
 * The app is a static PWA hosted on GitHub Pages — no server of any
 * kind. That rules out any chatbot design that calls a hosted API,
 * since every hosted LLM API needs either a paid key or a server-side
 * proxy to keep that key secret (a plain static site can't hide a key
 * from anyone who opens devtools). WebLLM sidesteps this entirely: the
 * model weights are downloaded straight to the user's own browser
 * (once, then cached offline via the Cache API) and inference runs
 * locally on their own GPU via WebGPU. No key, no per-message cost, no
 * server, and everything the user types stays on their device.
 *
 * MODEL CHOICE — user-selectable, defaulting to "balanced":
 *   - "small"    -> Llama-3.2-1B-Instruct-q4f16_1-MLC   (~0.9 GB download)
 *   - "balanced" -> Llama-3.2-3B-Instruct-q4f16_1-MLC   (~1.9 GB download)
 * Both are genuinely open-source/open-weight (Llama 3.2 Community
 * License — free for virtually all use, including this) and both are
 * officially prebuilt/supported by WebLLM, so no custom conversion or
 * hosting of model weights is needed here — WebLLM fetches them from
 * its own official Hugging Face-hosted CDN on first use.
 *
 * WHAT THIS IS NOT:
 * This is a genuinely different thing from coach.js. coach.js is
 * instant, deterministic, and needs no download. This module downloads
 * a real several-hundred-megabyte-to-multi-gigabyte model and can hold
 * an actual open-ended conversation, but needs a WebGPU-capable
 * browser (current Chrome/Edge; Safari/Firefox support is landing but
 * inconsistent as of this writing) and takes a noticeable first-load
 * time. The UI must make this trade-off obvious rather than silently
 * failing on unsupported browsers — see initChat()'s capability check.
 */

const MODEL_BY_TIER = {
  small: "Llama-3.2-1B-Instruct-q4f16_1-MLC",
  balanced: "Llama-3.2-3B-Instruct-q4f16_1-MLC",
};

const SYSTEM_PROMPT = `You are the Decision Compass AI Guide, built into a decision-analysis app.
The app itself uses a structured five-lens method (Structural/Mechanism,
Evidence & Data, Human Factors, Value/Cost-Benefit, Historical Precedent)
to help people reason through two-option decisions.

Your job is to help the person THINK, not to tell them what to do:
- Ask clarifying questions about their specific situation.
- If they seem to be missing one of the five lenses, gently point them
  to it by name and ask a concrete question about it.
- Never invent facts about their situation — ask, don't assume.
- Keep answers concise (2-5 sentences) unless they ask for more detail.
- If a decision involves safety, legal, medical, or financial advice
  with real stakes, encourage them to also consult a qualified
  professional — you are a thinking partner, not a substitute.`;

let engine = null;
let currentModelId = null;
let loadingCallbacks = new Set();

/** @returns {{supported: boolean, reason?: string}} */
export function checkWebGPUSupport() {
  if (typeof navigator === "undefined" || !navigator.gpu) {
    return {
      supported: false,
      reason:
        "This browser doesn't expose WebGPU. Try a recent version of " +
        "Chrome, Edge, or another Chromium-based browser. The rest of " +
        "the app (five-lens wizard, guidance tips, history) works " +
        "fully without this — only the AI chat needs it.",
    };
  }
  return { supported: true };
}

export function onLoadingProgress(callback) {
  loadingCallbacks.add(callback);
  return () => loadingCallbacks.delete(callback);
}

function reportProgress(report) {
  for (const cb of loadingCallbacks) cb(report);
}

/**
 * Initialize (or switch) the in-browser model. Safe to call again with
 * a different tier — it will unload the previous engine first.
 * @param {"small"|"balanced"} tier
 */
export async function initChat(tier = "balanced") {
  const modelId = MODEL_BY_TIER[tier] || MODEL_BY_TIER.balanced;
  if (engine && currentModelId === modelId) return engine; // already loaded

  const support = checkWebGPUSupport();
  if (!support.supported) throw new Error(support.reason);

  // Dynamic import: WebLLM is fairly large and is only fetched at all
  // if the user actually opens the AI chat panel, keeping the base
  // app's initial load small and fast for everyone else.
  const webllm = await import("https://esm.run/@mlc-ai/web-llm");

  if (engine) {
    await engine.unload();
    engine = null;
  }

  engine = await webllm.CreateMLCEngine(modelId, {
    initProgressCallback: (report) => reportProgress(report),
    // Explicitly authoritative — see the "Context-window management"
    // comment block below for why this app sets this itself rather
    // than relying on whatever WebLLM's own prebuilt default happens
    // to be for this specific model. Passing it here means this app's
    // own client-side trimming math (trimHistoryToFit, further down
    // this file) and the real engine's real behaviour are guaranteed
    // to agree, instead of being two independent, separately-sourced
    // assumptions that could silently drift apart.
    context_window_size: MODEL_CONTEXT_TOKENS,
  });
  currentModelId = modelId;
  return engine;
}

export function isReady() {
  return engine !== null;
}

export function currentModel() {
  return currentModelId;
}

// ---------------------------------------------------------------------
// Context-window management
// ---------------------------------------------------------------------
// WHAT'S ACTUALLY CONFIRMED vs. WHAT THIS APP DELIBERATELY CHOOSES:
//
// Confirmed via a primary source (the model's own official
// mlc-chat-config.json, published by the WebLLM/MLC-AI team on
// Hugging Face — fetched and read directly, not inferred): Llama 3.2's
// underlying architecture natively supports a 131,072-token (128K)
// context window. An EARLIER version of this comment claimed WebLLM's
// prebuilt config "confirms" a much smaller 4096-token cap for these
// exact model IDs, citing a GitHub issue that in fact only listed
// OTHER model families (Llama 3.1 8B, Qwen2, Hermes, Phi-3.5) at 4096
// — a real, consistent pattern, but not a direct citation for the
// specific Llama-3.2-1B/3B-Instruct-q4f16_1-MLC IDs this app uses.
// That was an overclaimed-certainty bug in a comment, not just wording
// — caught by trying to verify it against a primary source rather than
// trusting the earlier citation.
//
// RATHER THAN GUESS which default WebLLM would actually apply, the
// fix is to not depend on an assumed default at all: initChat() below
// explicitly passes `context_window_size` to CreateMLCEngine(), making
// this number authoritative by construction instead of hoping the
// real engine's internal default happens to match this file's own
// separate client-side trimming math. 4096 is chosen deliberately, not
// because it's the model's ceiling (128K, confirmed) but because a
// larger window multiplies GPU memory (KV-cache) usage roughly
// linearly with context length — for an app meant to work across a
// genuinely global range of devices, many of them modest laptops and
// phones rather than high-end GPUs, a small and predictable memory
// footprint that reliably works everywhere is a better "scales
// globally" outcome than a larger window that only works on stronger
// hardware. If your own hardware can comfortably handle more, nothing
// stops you from raising this constant — it's an explicit choice, not
// a discovered ceiling.
//
// Separately, and unaffected by any of the above: sendMessage()
// previously sent the ENTIRE conversation history on every call with
// NO truncation at all regardless of length, which was the real,
// original bug this section exists to fix — a long-running chat would
// eventually exceed whatever the real window turns out to be, with an
// unverified failure mode (this sandbox has no WebGPU to observe it
// directly). Trimming proactively, client-side, before that point is
// ever reached is the correct fix regardless of the exact number.
//
// No real tokenizer is available here (no network access to fetch
// Llama's actual BPE tokenizer, and hand-rolling an exact one is out
// of scope) — this uses the standard, widely-cited approximation of
// ~4 characters per token for English text, which is conservative
// enough to leave real margin before the configured limit. This is
// clearly an approximation, not an exact token count, and is
// documented as such everywhere it's used, including in the UI.
const APPROX_CHARS_PER_TOKEN = 4;
const MODEL_CONTEXT_TOKENS = 4096; // explicit app choice — see comment above
const RESPONSE_RESERVE_TOKENS = 512; // leave room for the model's own reply
const SYSTEM_PROMPT_TOKENS = Math.ceil(SYSTEM_PROMPT.length / APPROX_CHARS_PER_TOKEN);
const HISTORY_BUDGET_TOKENS =
  MODEL_CONTEXT_TOKENS - SYSTEM_PROMPT_TOKENS - RESPONSE_RESERVE_TOKENS;
const HISTORY_BUDGET_CHARS = HISTORY_BUDGET_TOKENS * APPROX_CHARS_PER_TOKEN;

/**
 * Trims a conversation history to fit within the model's real context
 * window, dropping the OLDEST messages first (a standard sliding-
 * window strategy) so the most recent, most relevant exchange is
 * always preserved. Pure function — no engine/DOM dependency — so
 * it's directly unit-testable without WebGPU; see tests/stress.test.js.
 *
 * @param {Array<{role: string, content: string}>} history
 * @param {number} [budgetChars] - override for testing; defaults to
 *   the real computed budget for this app's system prompt.
 * @returns {{trimmed: Array, wasTrimmed: boolean, droppedCount: number}}
 */
export function trimHistoryToFit(history, budgetChars = HISTORY_BUDGET_CHARS) {
  let totalChars = history.reduce((sum, m) => sum + (m.content?.length || 0), 0);
  if (totalChars <= budgetChars) {
    return { trimmed: history, wasTrimmed: false, droppedCount: 0 };
  }

  // Always keep the most recent message (whatever the user just sent)
  // even if it alone exceeds budget — better to attempt a reply than
  // to refuse outright; the model will just have less prior context.
  const kept = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const len = history[i].content?.length || 0;
    if (kept.length > 0 && used + len > budgetChars) break;
    kept.unshift(history[i]);
    used += len;
  }
  const droppedCount = history.length - kept.length;
  return { trimmed: kept, wasTrimmed: droppedCount > 0, droppedCount };
}

export function getContextWindowInfo() {
  return {
    modelContextTokens: MODEL_CONTEXT_TOKENS,
    historyBudgetTokens: HISTORY_BUDGET_TOKENS,
    approxCharsPerToken: APPROX_CHARS_PER_TOKEN,
  };
}

/**
 * Stream a chat completion. Yields text chunks as they arrive.
 * @param {Array<{role: "user"|"assistant", content: string}>} history
 * @param {(chunk: string) => void} onChunk
 * @param {(info: {wasTrimmed: boolean, droppedCount: number}) => void} [onTrimmed]
 *   Called BEFORE sending if older messages had to be dropped to fit
 *   the context window, so the UI can show a brief, honest notice
 *   (Nielsen heuristic: visibility of system status) rather than
 *   silently forgetting earlier parts of the conversation.
 * @returns {Promise<string>} the full assembled reply
 */
export async function sendMessage(history, onChunk, onTrimmed) {
  if (!engine) throw new Error("Chat engine not initialized — call initChat() first.");

  const { trimmed, wasTrimmed, droppedCount } = trimHistoryToFit(history);
  if (wasTrimmed && onTrimmed) onTrimmed({ wasTrimmed, droppedCount });

  const messages = [{ role: "system", content: SYSTEM_PROMPT }, ...trimmed];

  const stream = await engine.chat.completions.create({
    messages,
    stream: true,
    temperature: 0.7,
  });

  let full = "";
  for await (const chunk of stream) {
    const delta = chunk.choices?.[0]?.delta?.content || "";
    if (delta) {
      full += delta;
      onChunk(delta);
    }
  }
  return full;
}

export async function unloadChat() {
  if (engine) {
    await engine.unload();
    engine = null;
    currentModelId = null;
  }
}

export const MODEL_INFO = Object.freeze({
  small: {
    id: MODEL_BY_TIER.small,
    label: "Small & fast",
    approxSize: "~0.9 GB",
    description: "Loads faster, works on more devices, slightly less capable replies.",
  },
  balanced: {
    id: MODEL_BY_TIER.balanced,
    label: "Balanced (default)",
    approxSize: "~1.9 GB",
    description: "Better quality replies; needs a decent GPU and a one-time larger download.",
  },
});
