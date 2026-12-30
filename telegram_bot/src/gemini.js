/**
 * Lightweight Gemini topic & duration estimator for @devloermathbot pre-render preview.
 * Uses DEVLOERMATH_GEMINI_API_KEY if configured in Vercel; otherwise returns a crisp fallback proposal.
 */

const MODELS = ["gemini-3.8-flash", "gemini-2.5-flash"];

export async function proposeTopicPreview({
  apiKey,
  mode = "short",
  topicHint = "",
  durationMin = "auto",
  fetchImpl = globalThis.fetch,
} = {}) {
  const isLong = mode === "long";
  const defaultEstimate = isLong
    ? durationMin === "auto"
      ? "~2–4 دقائق (تلقائي حسب عمق الموضوع)"
      : `${durationMin} دقائق`
    : "~40 ثانية";

  const cleanHint = String(topicHint || "").trim();
  if (cleanHint) {
    return {
      topic: cleanHint,
      estimatedDuration: defaultEstimate,
      source: "user-input",
    };
  }

  const fallbackTopic = isLong
    ? "Gabriel's Horn Paradox & 3D Volume vs Surface"
    : "Why e^(iπ) + 1 = 0 Rotates on the Unit Circle";

  if (!apiKey) {
    return {
      topic: fallbackTopic,
      estimatedDuration: defaultEstimate,
      source: "fallback",
    };
  }

  const prompt = isLong
    ? `Suggest ONE compelling, visual 3D math or computer science paradox/proof topic for a 16:9 Manim animation on @DevloerMath. Also estimate its ideal duration in minutes (2 to 5 min).
Return ONLY valid JSON: {"topic": "Short crisp English topic title (3-6 words)", "estimatedMinutes": 3}`
    : `Suggest ONE punchy visual math or CS concept for a 40-second 9:16 Manim Short on @DevloerMath.
Return ONLY valid JSON: {"topic": "Short crisp English topic title (3-6 words)", "estimatedSeconds": 40}`;

  for (const model of MODELS) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetchImpl(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.9, responseMimeType: "application/json" },
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) continue;

      const json = await res.json();
      const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      const parsed = JSON.parse(raw.replace(/^```json\s*/i, "").replace(/\s*```$/, "").trim());
      if (parsed?.topic) {
        const est = isLong
          ? durationMin === "auto"
            ? `~${Math.max(2, Math.min(8, Number(parsed.estimatedMinutes) || 3))} دقائق (تقدير AI)`
            : `${durationMin} دقائق`
          : `~${Math.max(35, Math.min(45, Number(parsed.estimatedSeconds) || 40))} ثانية`;
        return {
          topic: String(parsed.topic).trim().slice(0, 60),
          estimatedDuration: est,
          source: `gemini:${model}`,
        };
      }
    } catch {
      clearTimeout(timer);
    }
  }

  return {
    topic: fallbackTopic,
    estimatedDuration: defaultEstimate,
    source: "fallback",
  };
}
