// The AI tab. This is the only file that talks to the model provider.
import { readFileSync } from "node:fs";

const configPath = new URL("./config.json", import.meta.url);
const Anthropic = await import("@anthropic-ai/sdk").then(module => module.default, () => null);
let client;
let settings = parseSettings();     // a broken config.json stops the server at startup

function parseSettings() {
  const { ai } = JSON.parse(readFileSync(configPath, "utf8"));
  for (const name of ["dailyLimit", "dailyLimitAllUsers", "maxReplyTokens", "rememberedTurns"]) {
    if (!Number.isInteger(ai[name]) || ai[name] < 0) throw new Error(`config.json: ai.${name} must be a whole number, 0 or more`);
  }
  for (const name of ["model", "effort", "systemPrompt"]) {
    if (typeof ai[name] !== "string" || !ai[name]) throw new Error(`config.json: ai.${name} must be text`);
  }
  // The API credit is for Haiku only. Any other model is refused here, whatever config.json says.
  if (!ai.model.startsWith("claude-haiku-")) throw new Error(`config.json: ai.model must be a Claude Haiku model, not ${ai.model}`);
  return ai;
}

// Read again on every use, so a new limit applies without a restart (a restart changes the public link).
export function aiSettings() {
  try {
    settings = parseSettings();
  } catch (error) {
    console.error(`${error.message}. Keeping the previous AI settings.`);
  }
  return settings;
}

// turns: earlier exchanges, oldest first, as { prompt, reply }.
export async function askAi(turns, prompt, { model, effort, maxReplyTokens, systemPrompt }) {
  if (!Anthropic) throw Object.assign(new Error("@anthropic-ai/sdk is not installed. Run: npm ci"), { notReady: true });
  try {
    client ??= new Anthropic({ timeout: 30000, maxRetries: 1 });
    const response = await client.messages.create({
      model,
      max_tokens: maxReplyTokens,
      system: systemPrompt,
      output_config: { effort },
      messages: [...turns.flatMap(turn => [{ role: "user", content: turn.prompt }, { role: "assistant", content: turn.reply }]), { role: "user", content: prompt }],
    });
    const usage = { model: response.model, input_tokens: response.usage.input_tokens, output_tokens: response.usage.output_tokens };
    if (response.stop_reason === "refusal") return { ...usage, status: "refused", reply: "這個問題我沒辦法回答，換個問題試試。" };
    const text = response.content.filter(block => block.type === "text").map(block => block.text).join("").trim();
    if (!text) throw new Error(`The model returned no text (${response.stop_reason})`);
    return { ...usage, status: "done", reply: response.stop_reason === "max_tokens" ? text + "…" : text };
  } catch (error) {
    // Anything that is not an API error here means no usable credentials were found.
    const unauthorised = error instanceof Anthropic.AuthenticationError;
    const noCredentials = !(error instanceof Anthropic.APIError) && !/returned no text/.test(error.message);
    throw Object.assign(error, { notReady: unauthorised || noCredentials });
  }
}
