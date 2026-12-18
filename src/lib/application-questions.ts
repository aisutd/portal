import { normalizeFieldLabel, type QuestionConfig } from "@/lib/application-form";

export type ApplicationQuestion = QuestionConfig & {
  id: string;
  type: "TEXT" | "LONG_TEXT" | "DROPDOWN" | "CHECKBOX" | "FILE";
  required: boolean;
  options: string[];
  /** Lookup keys for answers written before UUID-based storage. */
  legacyLabels?: string[];
};

export function parseApplicationQuestions(value: unknown): ApplicationQuestion[] {
  if (typeof value === "string") {
    try { value = JSON.parse(value); }
    catch { return []; }
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown, index) => {
    let candidate = entry;
    if (typeof entry === "string") {
      try {
        const parsed: unknown = JSON.parse(entry);
        candidate = parsed && typeof parsed === "object" ? parsed : { label: entry };
      } catch { candidate = { label: entry }; }
    }
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) return [];
    const question = candidate as Record<string, unknown>;
    if (typeof question.label !== "string") return [];
    const label = question.label.trim();
    if (!label) return [];
    const type = String(question.type ?? "TEXT").toUpperCase().trim();
    const normalizedType: ApplicationQuestion["type"] = ["LONG_TEXT", "LONGTEXT", "TEXTAREA", "PARAGRAPH"].includes(type) ? "LONG_TEXT"
      : ["DROPDOWN", "SELECT"].includes(type) ? "DROPDOWN"
      : ["CHECKBOX", "MULTISELECT"].includes(type) ? "CHECKBOX"
      : type === "FILE" ? "FILE" : "TEXT";
    return [{
      id: typeof question.id === "string" && question.id ? question.id : `q_${index}`,
      label,
      type: normalizedType,
      required: typeof question.required === "boolean" ? question.required : label.endsWith("*"),
      options: Array.isArray(question.options) ? question.options.filter((option: unknown): option is string => typeof option === "string") : [],
      ...(typeof question.description === "string" ? { description: question.description } : {}),
      ...(typeof question.placeholder === "string" ? { placeholder: question.placeholder } : {}),
      ...(Array.isArray(question.legacyLabels) ? { legacyLabels: question.legacyLabels.filter((key: unknown): key is string => typeof key === "string") } : {}),
    }];
  });
}

function answerRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function legacyKeys(question: ApplicationQuestion): string[] {
  const labels = question.legacyLabels ?? [question.label];
  return labels.flatMap((label) => [label, normalizeFieldLabel(label), `${normalizeFieldLabel(label)} *`]);
}

export function getQuestionAnswer(value: unknown, question: ApplicationQuestion): unknown {
  const record = answerRecord(value);
  if (Object.hasOwn(record, question.id)) return record[question.id];
  const keys = new Set(legacyKeys(question).map((key) => key.trim()));
  const match = Object.keys(record).find((key) => keys.has(key.trim()));
  return match === undefined ? undefined : record[match];
}

/** Project stored UUID/legacy answers into the existing label-based form UI. */
export function questionAnswersForForm(value: unknown, questions: ApplicationQuestion[]): Record<string, unknown> {
  const record = { ...answerRecord(value) };
  for (const question of questions) {
    const answer = getQuestionAnswer(value, question);
    delete record[question.label];
    delete record[normalizeFieldLabel(question.label)];
    delete record[`${normalizeFieldLabel(question.label)} *`];
    if (answer !== undefined) record[question.label] = answer;
  }
  return record;
}

/** Personal fields keep their existing keys; custom answers are stored by ID. */
export function questionAnswersForStorage(value: unknown, questions: ApplicationQuestion[], fromForm = false): Record<string, unknown> {
  const source = answerRecord(value);
  const record = { ...source };
  for (const question of questions) {
    const answer = fromForm && Object.hasOwn(source, question.label) ? source[question.label] : getQuestionAnswer(source, question);
    for (const key of legacyKeys(question)) delete record[key];
    if (fromForm) {
      delete record[question.label];
      delete record[normalizeFieldLabel(question.label)];
      delete record[`${normalizeFieldLabel(question.label)} *`];
    }
    if (answer !== undefined) record[question.id] = answer;
  }
  return record;
}
