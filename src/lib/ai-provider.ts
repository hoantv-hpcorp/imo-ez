import "server-only";

import type { AidAction, AidSection } from "./paper-types";

// The only inputs that leave the server: published question content, the action and the output
// language (FR-21, OQ-07). No learner data, response or canonical answer is part of this type.
export type AidPrompt = {
  action: AidAction;
  language: "VI" | "EN" | "BILINGUAL";
  questionText: string;
  options: { id: string; text: string | null; image: string | null }[];
  figures: string[];
};

export type AidCompletion = { sections: AidSection[]; finalAnswer: string };

/** The provider answered, but not with usable content. The call still counts toward quota. */
export class AidContentError extends Error {}

const requestTimeoutMs = 45_000;
const maxSectionLength = 4_000;

export function aiConfig() {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_MODEL;
  if (!apiKey || !model) return null;
  return { apiKey, model, baseUrl: (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, "") };
}

const languagesFor = { VI: ["vi"], EN: ["en"], BILINGUAL: ["vi", "en"] } as const;

function instructions(prompt: AidPrompt): string {
  const language = {
    VI: "Write one section in Vietnamese (language \"vi\").",
    EN: "Write one section in simple English (language \"en\").",
    BILINGUAL: "Write two sections with the same content: Vietnamese (language \"vi\") first, then simple English (language \"en\").",
  }[prompt.language];
  const task = prompt.action === "EXPLAIN"
    ? "Briefly restate what the question asks and explain its important terms. Do not calculate, "
      + "do not give solution steps, and do not reveal or hint at the answer. Set final_answer to an empty string."
    : "Solve the question with concise, numbered steps. Set final_answer to the answer alone: for a "
      + "multiple-choice question, the option id exactly as given; otherwise only the number or word, "
      + "without units or punctuation.";
  return "You help a primary-school child and their parent with a published mathematics competition question. "
    + "Use short sentences suited to ages 6 to 8. Write plain text without Markdown or LaTeX. "
    + `${task} ${language}`;
}

function userContent(prompt: AidPrompt) {
  const content: Record<string, unknown>[] = [{ type: "input_text", text: `Question:\n${prompt.questionText}` }];
  for (const figure of prompt.figures) content.push({ type: "input_image", image_url: figure });
  for (const option of prompt.options) {
    content.push({ type: "input_text", text: `Option ${option.id}: ${option.text ?? "(see the image)"}` });
    if (option.image) content.push({ type: "input_image", image_url: option.image });
  }
  return content;
}

const responseSchema = {
  type: "object",
  additionalProperties: false,
  required: ["sections", "final_answer"],
  properties: {
    sections: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["language", "text"],
        properties: { language: { type: "string", enum: ["vi", "en"] }, text: { type: "string" } },
      },
    },
    final_answer: { type: "string" },
  },
};

function outputText(payload: unknown): string {
  const output = (payload as { output?: { content?: { type?: string; text?: unknown }[] }[] } | null)?.output;
  if (!Array.isArray(output)) throw new AidContentError("NO_OUTPUT");
  return output
    .flatMap((item) => item.content ?? [])
    .map((part) => (part.type === "output_text" && typeof part.text === "string" ? part.text : ""))
    .join("");
}

export function parseAidCompletion(text: string, language: AidPrompt["language"]): AidCompletion {
  let data: { sections?: unknown; final_answer?: unknown };
  try {
    data = JSON.parse(text) as typeof data;
  } catch {
    throw new AidContentError("NOT_JSON");
  }
  if (!Array.isArray(data?.sections) || typeof data.final_answer !== "string") {
    throw new AidContentError("INVALID_SHAPE");
  }
  const raw = data.sections as { language?: unknown; text?: unknown }[];
  const sections = languagesFor[language].map((code) => {
    const match = raw.find((section) => section?.language === code);
    const body = typeof match?.text === "string" ? match.text.replaceAll("\0", "").trim() : "";
    if (!body || body.length > maxSectionLength) throw new AidContentError("INVALID_SECTION");
    return { language: code, text: body };
  });
  return { sections, finalAnswer: data.final_answer };
}

export async function requestAidCompletion(prompt: AidPrompt): Promise<AidCompletion & { model: string }> {
  const config = aiConfig();
  if (!config) throw new Error("AI provider is not configured");
  const response = await fetch(`${config.baseUrl}/responses`, {
    method: "POST",
    headers: { authorization: `Bearer ${config.apiKey}`, "content-type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      store: false,
      instructions: instructions(prompt),
      input: [{ role: "user", content: userContent(prompt) }],
      text: { format: { type: "json_schema", name: "question_aid", strict: true, schema: responseSchema } },
    }),
    redirect: "error",
    signal: AbortSignal.timeout(requestTimeoutMs),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`AI provider returned ${response.status}`);
  }
  return { ...parseAidCompletion(outputText(await response.json()), prompt.language), model: config.model };
}
