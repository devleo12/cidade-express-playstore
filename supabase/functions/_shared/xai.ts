type Json = Record<string, unknown>;

export async function grokText(input: Array<{ role: string; content: string }>, model = "grok-4.7", safetyIdentifier?: string) {
  const apiKey = Deno.env.get("XAI_API_KEY");
  if (!apiKey) throw new Error("XAI_API_KEY não configurada");
  const response = await fetch("https://api.x.ai/v1/responses", {
    method: "POST",
    headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      input,
      store: false,
      reasoning: { effort: "low" },
      max_output_tokens: 350,
      temperature: 0.4,
      prompt_cache_key: safetyIdentifier ? `cidade-express:${safetyIdentifier}` : undefined,
      safety_identifier: safetyIdentifier,
    }),
  });
  const payload = await response.json() as Json;
  if (!response.ok) throw new Error(`xAI ${response.status}`);
  const output = Array.isArray(payload.output) ? payload.output as Json[] : [];
  for (const item of output) {
    if (item.type !== "message" || !Array.isArray(item.content)) continue;
    const text = (item.content as Json[]).find((part) => part.type === "output_text")?.text;
    if (typeof text === "string" && text.trim()) return text.trim().slice(0, 4000);
  }
  throw new Error("xAI não retornou texto");
}
