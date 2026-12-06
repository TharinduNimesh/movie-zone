export interface ParsedCue {
  header?: string;
  timing: string;
  text: string;
}

export interface TranslateLanguageOption {
  code: string;
  label: string;
}

export const AUTO_TRANSLATE_LANGUAGES: TranslateLanguageOption[] = [
  { code: "si", label: "සිංහල (Sinhala)" },
  { code: "ta", label: "தமிழ் (Tamil)" },
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "en", label: "English" },
  { code: "es", label: "Español" },
  { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" },
  { code: "ar", label: "العربية" },
  { code: "ja", label: "日本語" },
  { code: "ko", label: "한국어" },
  { code: "zh-CN", label: "中文" },
  { code: "ru", label: "Русский" },
  { code: "pt", label: "Português" },
  { code: "id", label: "Bahasa Indonesia" },
  { code: "ms", label: "Bahasa Melayu" },
  { code: "th", label: "ไทย" },
  { code: "tr", label: "Türkçe" },
  { code: "it", label: "Italiano" },
  { code: "vi", label: "Tiếng Việt" },
];

const translatedVttCache = new Map<string, string>();

/**
 * Parse WebVTT (or SRT-converted) content into structured cues.
 */
function parseVttCues(vtt: string): ParsedCue[] {
  const normalized = vtt.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const blocks = normalized.split(/\n{2,}/);
  const cues: ParsedCue[] = [];

  for (const rawBlock of blocks) {
    const block = rawBlock.trim();
    if (!block || /^WEBVTT\b/i.test(block) || /^NOTE\b/i.test(block)) {
      continue;
    }

    const lines = block.split("\n");
    const timingIdx = lines.findIndex((l) => l.includes("-->"));
    if (timingIdx === -1) continue;

    const timing = lines[timingIdx].trim();
    const textLines = lines.slice(timingIdx + 1);
    const rawText = textLines.join("\n").trim();
    if (!rawText) continue;

    cues.push({ timing, text: rawText });
  }

  return cues;
}

/**
 * Clean a cue's text before translation:
 * - Strip HTML/ASS formatting tags so the translator doesn't corrupt them
 * - Merge wrapped lines into full sentences (crucial for natural Sinhala SOV word order)
 * - Keep dialogue speaker dashes separate so two speakers aren't merged
 */
function cleanCueForTranslation(raw: string): string {
  const noTags = raw
    .replace(/\{\\[^}]*\}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .trim();

  const lines = noTags
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length <= 1) return lines[0] || "";

  // Preserve two-speaker dialogue lines (starting with "- ")
  const isDialogue = lines.some((l) => /^[-–—]\s*/.test(l));
  if (isDialogue) {
    return lines.join(" / ");
  }

  // Otherwise join broken lines into one complete sentence for better Sinhala grammar
  return lines.join(" ");
}

/**
 * Post-process translated Sinhala text for clean on-screen readability.
 */
function polishSinhalaCue(translated: string, wasDialogue: boolean): string {
  let out = translated
    .replace(/\s+([.,!?;:])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .trim();

  if (wasDialogue && out.includes(" / ")) {
    out = out
      .split(/\s*\/\s*/)
      .map((part) => (part.startsWith("-") ? part : `- ${part}`))
      .join("\n");
  }

  return out;
}

async function googleTranslateRaw(
  text: string,
  targetLang: string,
  signal?: AbortSignal
): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(
    targetLang
  )}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(`Translate HTTP ${res.status}`);
  }
  const data = (await res.json()) as unknown;
  if (Array.isArray(data) && Array.isArray(data[0])) {
    return (data[0] as Array<[string, ...unknown[]]>)
      .map((seg) => (typeof seg?.[0] === "string" ? seg[0] : ""))
      .join("");
  }
  return text;
}

/**
 * Translate a batch of cleaned cue strings together using a rare marker token
 * so Google Translate keeps surrounding sentence context while preserving cue alignment.
 */
async function translateBatch(
  texts: string[],
  targetLang: string,
  signal?: AbortSignal
): Promise<string[]> {
  if (texts.length === 0) return [];
  const DELIM = "\n⟪MZSEP⟫\n";
  const joined = texts.join(DELIM);

  try {
    const translated = await googleTranslateRaw(joined, targetLang, signal);
    const parts = translated.split(/\s*⟪\s*MZSEP\s*⟫\s*/i);
    if (parts.length === texts.length) {
      return parts.map((p, idx) => p.trim() || texts[idx]);
    }
  } catch (err) {
    if (signal?.aborted) throw err;
  }

  // Fallback: translate in smaller sub-batches or individually if delimiter count drifted
  if (texts.length > 1) {
    const mid = Math.ceil(texts.length / 2);
    const left = await translateBatch(texts.slice(0, mid), targetLang, signal);
    const right = await translateBatch(texts.slice(mid), targetLang, signal);
    return [...left, ...right];
  }

  try {
    return [await googleTranslateRaw(texts[0], targetLang, signal)];
  } catch (err) {
    if (signal?.aborted) throw err;
    return [texts[0]];
  }
}

/**
 * Fetches a VTT/SRT subtitle URL, translates all cues to any target language
 * with sentence-joining & dialogue-preserving cleanup, and returns a WebVTT string.
 */
export async function translateSubtitleTrack(
  sourceUrl: string,
  targetLang: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<string> {
  const cacheKey = `${sourceUrl}::${targetLang}`;
  const cached = translatedVttCache.get(cacheKey);
  if (cached) {
    onProgress?.(100);
    return cached;
  }

  const res = await fetch(sourceUrl, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch subtitle (${res.status})`);
  }
  const raw = await res.text();
  // Ensure SRT timestamps are normalized to VTT if needed
  const asVtt = raw.trimStart().startsWith("WEBVTT")
    ? raw
    : "WEBVTT\n\n" +
      raw
        .replace(/^\uFEFF/, "")
        .replace(/\r\n/g, "\n")
        .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2");

  const cues = parseVttCues(asVtt);
  if (cues.length === 0) {
    throw new Error("No subtitle cues found");
  }

  const cleaned = cues.map((c) => {
    const isDialogue = c.text
      .split("\n")
      .some((l) => /^[-–—]\s*/.test(l.trim()));
    return {
      timing: c.timing,
      text: cleanCueForTranslation(c.text),
      isDialogue,
    };
  });

  // Group cues into ~1400-char batches for fast, context-aware translation
  const batches: Array<{ startIdx: number; items: string[] }> = [];
  let curItems: string[] = [];
  let curChars = 0;
  let startIdx = 0;

  for (let i = 0; i < cleaned.length; i++) {
    const t = cleaned[i].text;
    if (curItems.length > 0 && (curChars + t.length > 1350 || curItems.length >= 18)) {
      batches.push({ startIdx, items: curItems });
      curItems = [];
      curChars = 0;
      startIdx = i;
    }
    curItems.push(t);
    curChars += t.length + 10;
  }
  if (curItems.length > 0) {
    batches.push({ startIdx, items: curItems });
  }

  const translatedTexts = new Array<string>(cleaned.length);
  let completed = 0;
  const CONCURRENCY = 3;

  for (let b = 0; b < batches.length; b += CONCURRENCY) {
    if (signal?.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    const slice = batches.slice(b, b + CONCURRENCY);
    await Promise.all(
      slice.map(async (batch) => {
        const out = await translateBatch(batch.items, targetLang, signal);
        out.forEach((txt, offset) => {
          const idx = batch.startIdx + offset;
          translatedTexts[idx] = polishSinhalaCue(txt, cleaned[idx].isDialogue);
        });
        completed += batch.items.length;
        onProgress?.(Math.min(99, Math.round((completed / cleaned.length) * 100)));
      })
    );
  }

  const vttLines = ["WEBVTT", ""];
  for (let i = 0; i < cleaned.length; i++) {
    vttLines.push(cleaned[i].timing);
    vttLines.push(translatedTexts[i] || cleaned[i].text);
    vttLines.push("");
  }

  const finalVtt = vttLines.join("\n");
  if (translatedVttCache.size >= 20) {
    const oldest = translatedVttCache.keys().next().value;
    if (oldest !== undefined) translatedVttCache.delete(oldest);
  }
  translatedVttCache.set(cacheKey, finalVtt);
  onProgress?.(100);
  return finalVtt;
}

export async function translateSubtitleTrackToSinhala(
  sourceUrl: string,
  onProgress?: (percent: number) => void,
  signal?: AbortSignal
): Promise<string> {
  return translateSubtitleTrack(sourceUrl, "si", onProgress, signal);
}
