import { z } from "zod";
import { locales, type Locale } from "./locales";
import { assistantShoppingAction } from "./assistant-shopping";

const assistantLocale = z.enum(locales);
const referencePath = z.string().regex(/^\/reference\/[a-f0-9-]{36}$/i);
const orderPath = z.string().regex(/^\/account\/orders\/[a-f0-9-]{36}$/i);

export const assistantRequestSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("knowledge"),
    question: z.string().trim().min(3).max(600),
    consent: z.literal(true),
    locale: assistantLocale.optional(),
  }),
  z.object({ mode: z.literal("order"), orderId: z.uuid() }),
]);
export const assistantSourceSchema = z
  .object({
    id: z.uuid(),
    title: z.string().max(160),
    text: z.string().max(30000),
    url: referencePath,
    approvedAt: z.string(),
    locale: assistantLocale.default("en"),
  })
  .refine((source) => source.url === `/reference/${source.id}`);
export const assistantVoiceText = z.object({
  text: z.string().trim().min(1).max(600),
});
export const assistantAudioFormats = {
  "audio/webm": "webm",
  "audio/mp4": "mp4",
} as const;
export function isAssistantAudioType(
  type: string,
): type is keyof typeof assistantAudioFormats {
  return Object.hasOwn(assistantAudioFormats, type);
}
export function isAssistantRateError(error: { code: string; message: string }) {
  return (
    error.code === "P0001" &&
    error.message === "Too many requests. Please try later."
  );
}
export type AssistantSource = z.infer<typeof assistantSourceSchema>;
export function restrictedQuestion(question: string) {
  return /\b(medic(al|ines?|ations?)|diagnos\w*|treat(ment)?|cur(e|es|ing)|disease|cancer|diabet\w*|pregnan\w*|breastfeed\w*|symptom\w*|dos(age|es?)|pain|therap\w*|side.effect\w*|prescri\w*|income|earnings|commission|payouts?)\b|治疗|治療|癌|糖尿病|怀孕|懷孕|疾病|ubat|penyakit|kanser|gamot|sakit|buntis/i.test(
    question.normalize("NFKC").replace(/\p{Cf}/gu, ""),
  );
}

const searchStopWords = new Set([
  "about",
  "and",
  "are",
  "can",
  "could",
  "for",
  "from",
  "have",
  "how",
  "please",
  "should",
  "that",
  "the",
  "this",
  "use",
  "what",
  "when",
  "where",
  "which",
  "with",
  "would",
  "you",
  "your",
  "ang",
  "ano",
  "ito",
  "mga",
  "paano",
  "para",
  "saan",
  "siya",
  "ada",
  "apa",
  "atau",
  "bagaimana",
  "boleh",
  "dari",
  "dan",
  "ini",
  "untuk",
  "yang",
]);
function termsIn(value: string, segmenter: Intl.Segmenter) {
  return [...segmenter.segment(value.normalize("NFKC").toLowerCase())]
    .filter(
      ({ isWordLike, segment }) =>
        isWordLike &&
        /^(?:\p{Script=Han}{1,16}|\p{L}{3,32})$/u.test(segment) &&
        !searchStopWords.has(segment),
    )
    .map(({ segment }) => segment);
}
export function selectCandidates(
  question: string,
  sources: AssistantSource[],
  locale: Locale = "en",
) {
  const segmenter = new Intl.Segmenter(locale, { granularity: "word" });
  const stripped = question.replace(
    /(?:https?:\/\/|www\.)\S+|\S+@\S+|\S*\d\S*/giu,
    " ",
  );
  const tokens = new Set(termsIn(stripped, segmenter));
  if (!tokens.size) return { sources: [], terms: [] };
  const scored = sources
    .flatMap((source) =>
      source.text
        .split(/\n\s*\n/)
        .map((paragraph, index) => ({ text: paragraph.trim(), index }))
        .filter(({ text }) => text.length > 0 && text.length <= 1800)
        .map(({ text, index }) => {
          const terms = [
            ...new Set(termsIn(source.title + " " + text, segmenter)),
          ].filter((token) => tokens.has(token));
          return { ...source, id: `${source.id}:${index}`, text, terms };
        }),
    )
    .filter((source) => source.terms.length > 0)
    .sort((a, b) => b.terms.length - a.terms.length);
  const preferred = scored.some((source) => source.locale === locale)
    ? locale
    : "en";
  const matches = scored
    .filter((source) => source.locale === preferred)
    .slice(0, 12);
  return {
    sources: matches.map(({ terms: _terms, ...source }) => source),
    terms: [...new Set(matches.flatMap((source) => source.terms))]
      .slice(0, 24)
      .sort(),
  };
}
export const assistantResponseSchema = z.object({
  message: z.string(),
  sources: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      text: z.string(),
      url: z.union([referencePath, orderPath]),
      locale: assistantLocale.optional(),
    }),
  ),
  handoff: z.literal("/support"),
  shopping: assistantShoppingAction.optional(),
});
