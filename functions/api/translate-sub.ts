interface TranslateSubEnv {
  GEMINI_API_KEY?: string;
  GOOGLE_AI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface TranslateSubContext {
  request: Request;
  env?: TranslateSubEnv;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function buildSubtitleSystemInstruction(
  targetLang: string,
  targetLangName?: string
): string {
  const langLabel = targetLangName ? `${targetLangName} (${targetLang})` : targetLang;
  const sinhalaRule =
    targetLang.toLowerCase() === "si"
      ? `
- Because the target is Sinhala (si), you MUST write natural everyday spoken Sri Lankan Sinhala (කථන සිංහල) used in real conversation and modern movie subtitles — NEVER stiff/textbook written Sinhala.
  - Prefer natural spoken forms like: ඔයා / මේක / ඒක / කරන්න බෑ / කරන්නේ නෑ / කොහොමද? / මොකක්ද? / මොකද වුණේ? / දන්නවා / දන්නේ නෑ / ඉන්නවා / ගියා / ආවා.
  - Use natural "ඔයා / ඔයාට" for everyday conversation, and only use harsh/casual "උඹ / තමුසේ" when the character's tone is genuinely angry or rough.
  - Avoid formal literary/bookish forms like: ඔබ / කළ නොහැක / නොමැත / කෙසේද? / කුමක්ද? / සිදු වූයේද? / සිටියි / පැවසීය / ගියේය.`
      : "";

  return `You are an expert movie and TV subtitle localizer translating sequential dialogue cues into ${langLabel}.

Rules:
- Read all lines together as one continuous scene so you understand speaker tone, gender/relationship context, and sentences split across adjacent cues.
- Return a JSON object with a "translations" array of strings whose length and index order MUST match the input array 1-to-1 (never merge, drop, or reorder indices).
- If one sentence spans 2 or 3 consecutive cues, translate the full sentence mentally for natural word order, then split the translated wording cleanly across those exact cue positions so each cue aligns with its timing.
- Use natural, conversational everyday spoken dialogue — never stiff, literal, or textbook phrasing. Translate idioms, slang, and exclamations by meaning and emotion.
- Keep cues concise and easy to read on screen, and preserve leading "- " speaker dashes for two-speaker dialogue cues.
- Preserve short sound tags like [sighs] or ♪ if present by adapting or keeping them brief.${sinhalaRule}`;
}

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function onRequestPost(
  context: TranslateSubContext
): Promise<Response> {
  let payload: { lines?: unknown; targetLang?: unknown; targetLangName?: unknown };
  try {
    payload = (await context.request.json()) as {
      lines?: unknown;
      targetLang?: unknown;
      targetLangName?: unknown;
    };
  } catch {
    return jsonResponse({ available: false, reason: "invalid_json" }, 400);
  }

  const rawLines = payload?.lines;
  const targetLang =
    typeof payload?.targetLang === "string" ? payload.targetLang.trim() : "";
  const targetLangName =
    typeof payload?.targetLangName === "string"
      ? payload.targetLangName.trim()
      : undefined;

  if (
    !Array.isArray(rawLines) ||
    rawLines.length === 0 ||
    rawLines.length > 60 ||
    !targetLang
  ) {
    return jsonResponse({ available: false, reason: "invalid_request" }, 400);
  }

  const lines = rawLines.map((item) => (typeof item === "string" ? item : String(item ?? "")));
  const apiKey = (
    context.env?.GEMINI_API_KEY ||
    context.env?.GOOGLE_AI_API_KEY ||
    ""
  ).trim();

  if (!apiKey) {
    return jsonResponse({ available: false, reason: "no_key" });
  }

  const configuredModel = (context.env?.GEMINI_MODEL || "").trim();
  const candidateModels = Array.from(
    new Set(
      (configuredModel
        ? [
            configuredModel,
            "gemini-flash-lite-latest",
            "gemini-3.5-flash-lite",
            "gemini-flash-latest",
          ]
        : [
            "gemini-flash-lite-latest",
            "gemini-3.5-flash-lite",
            "gemini-flash-latest",
          ]
      ).filter(Boolean)
    )
  );

  const requestBody = JSON.stringify({
    systemInstruction: {
      parts: [
        {
          text: buildSubtitleSystemInstruction(targetLang, targetLangName),
        },
      ],
    },
    contents: [
      {
        role: "user",
        parts: [
          {
            text: JSON.stringify({
              targetLang,
              count: lines.length,
              lines,
            }),
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.35,
      responseMimeType: "application/json",
      responseSchema: {
        type: "OBJECT",
        properties: {
          translations: {
            type: "ARRAY",
            items: { type: "STRING" },
          },
        },
        required: ["translations"],
      },
    },
  });

  for (const model of candidateModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      model
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);

    try {
      const upstream = await fetch(endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: requestBody,
      });

      if (!upstream.ok) {
        if (
          upstream.status === 404 ||
          upstream.status === 503 ||
          upstream.status === 429
        ) {
          continue;
        }
        return jsonResponse({ available: false, reason: "upstream_error" });
      }

      const data = (await upstream.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const rawText = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!rawText) {
        continue;
      }

      const parsed = JSON.parse(rawText) as { translations?: unknown };
      if (
        !Array.isArray(parsed.translations) ||
        parsed.translations.length !== lines.length
      ) {
        continue;
      }

      return jsonResponse({
        available: true,
        engine: "gemini",
        model,
        translations: parsed.translations.map((t, idx) => {
          const s = typeof t === "string" ? t.trim() : "";
          return s || lines[idx];
        }),
      });
    } catch {
      continue;
    } finally {
      clearTimeout(timer);
    }
  }

  return jsonResponse({ available: false, reason: "upstream_error" });
}
