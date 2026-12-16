// The AI tab. This is the only file that talks to a model provider.
import { readFileSync } from "node:fs";

const configPath = new URL("./config.json", import.meta.url);
const Anthropic = await import("@anthropic-ai/sdk").then(module => module.default, () => null);
// Paid credit is for Claude Haiku only, so any other Claude model is refused, whatever config.json says.
const allowedModels = { claude: "claude-haiku-", gemini: "gemini-" };
const providers = { claude: askClaude, gemini: askGemini };
const refusal = "這個問題我沒辦法回答，換個問題試試。";
let client;
let settings = parseSettings();     // a broken config.json stops the server at startup

function parseSettings() {
  const { ai } = JSON.parse(readFileSync(configPath, "utf8"));
  for (const name of ["dailyLimit", "dailyLimitAllUsers", "maxReplyTokens", "rememberedTurns"]) {
    if (!Number.isInteger(ai[name]) || ai[name] < 0) throw new Error(`config.json: ai.${name} must be a whole number, 0 or more`);
  }
  for (const name of ["provider", "effort", "systemPrompt", "sharePrompt"]) {
    if (typeof ai[name] !== "string" || !ai[name]) throw new Error(`config.json: ai.${name} must be text`);
  }
  if (!Object.hasOwn(providers, ai.provider)) throw new Error(`config.json: ai.provider must be ${Object.keys(providers).join(" or ")}`);
  const model = ai.models?.[ai.provider], start = allowedModels[ai.provider];
  if (typeof model !== "string" || !model.startsWith(start)) throw new Error(`config.json: ai.models.${ai.provider} must start with ${start}`);
  return { ...ai, model };
}

// Read again on every use, so a change applies without a restart.
export function aiSettings() {
  try {
    settings = parseSettings();
  } catch (error) {
    console.error(`${error.message}. Keeping the previous AI settings.`);
  }
  return settings;
}

// turns: earlier exchanges, oldest first, as { prompt, reply, image }. question: { prompt, image }. An image is a JPEG Buffer.
// Errors carry a reason when one is known:
// "not_ready" (no usable key) or "busy" (the provider's rate limit or free allowance is used up).
export const askAi = (turns, question, chosen) => providers[chosen.provider](turns, question, chosen);

const failure = (message, reason) => Object.assign(new Error(message), { reason });
function answer(text, cutOff, usage) {
  if (!text.trim()) throw failure("The model returned no text");
  return { ...usage, status: "done", reply: cutOff ? text.trim() + "…" : text.trim() };
}

async function askClaude(turns, question, { model, effort, maxReplyTokens, systemPrompt }) {
  if (!Anthropic) throw failure("@anthropic-ai/sdk is not installed. Run: npm ci", "not_ready");
  const said = ({ prompt, image }) => ({ role: "user", content: !image ? prompt
    : [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: image.toString("base64") } }, { type: "text", text: prompt }] });
  let response;
  try {
    client ??= new Anthropic({ timeout: 30000, maxRetries: 1 });
    response = await client.messages.create({
      model,
      max_tokens: maxReplyTokens,
      system: systemPrompt,
      output_config: { effort },
      messages: [...turns.flatMap(turn => [said(turn), { role: "assistant", content: turn.reply }]), said(question)],
    });
  } catch (error) {
    // Anything that is not an API error here means no usable credentials were found.
    if (error instanceof Anthropic.AuthenticationError || !(error instanceof Anthropic.APIError)) throw failure(error.message, "not_ready");
    throw failure(error.message, error instanceof Anthropic.RateLimitError ? "busy" : undefined);
  }
  const usage = { model: response.model, input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens };
  if (response.stop_reason === "refusal") return { ...usage, status: "refused", reply: refusal };
  return answer(response.content.filter(block => block.type === "text").map(block => block.text).join(""), response.stop_reason === "max_tokens", usage);
}

async function askGemini(turns, question, { model, effort, maxReplyTokens, systemPrompt }) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw failure("GEMINI_API_KEY is not set", "not_ready");
  const said = ({ prompt, image }) => ({ role: "user", parts: [...(image ? [{ inlineData: { mimeType: "image/jpeg", data: image.toString("base64") } }] : []), { text: prompt }] });
  const base = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com";
  const send = () => fetch(`${base}/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": key },
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [...turns.flatMap(turn => [said(turn), { role: "model", parts: [{ text: turn.reply }] }]), said(question)],
      generationConfig: { maxOutputTokens: maxReplyTokens, thinkingConfig: { thinkingLevel: effort.toUpperCase() } },
    }),
  });
  // Google is overloaded or very slow now and then, so an attempt gets 20 seconds and there are three in all.
  let response;
  for (const wait of [0, 1500, 3000]) {
    await new Promise(done => setTimeout(done, wait));
    await response?.body?.cancel();
    response = await send().catch(() => null);
    if (response && ![500, 503].includes(response.status)) break;
  }
  if (!response) throw failure("Gemini did not answer in time", "busy");
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const badKey = [401, 403].includes(response.status) || body.error?.details?.some(detail => detail.reason === "API_KEY_INVALID");
    throw failure(`Gemini ${response.status}: ${body.error?.message ?? "no details"}`, badKey ? "not_ready" : [429, 503].includes(response.status) ? "busy" : undefined);
  }
  const { promptTokenCount = null, candidatesTokenCount = 0, thoughtsTokenCount = 0 } = body.usageMetadata ?? {};
  const usage = { model: body.modelVersion ?? model, input_tokens: promptTokenCount, output_tokens: candidatesTokenCount + thoughtsTokenCount };
  const candidate = body.candidates?.[0];
  if (body.promptFeedback?.blockReason || ["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"].includes(candidate?.finishReason)) {
    return { ...usage, status: "refused", reply: refusal };
  }
  return answer((candidate?.content?.parts ?? []).filter(part => part.text && !part.thought).map(part => part.text).join(""), candidate?.finishReason === "MAX_TOKENS", usage);
}
