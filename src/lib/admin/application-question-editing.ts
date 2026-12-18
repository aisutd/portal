import { z } from "zod";
import { personalFields } from "@/lib/data";
import { normalizeFieldLabel } from "@/lib/application-form";
import { parseApplicationQuestions } from "@/lib/application-questions";

const reserved = new Set(["__proto__", "prototype", "constructor", ...personalFields.map(normalizeFieldLabel)]);

export const applicationQuestionsSchema = z.array(z.object({
  id: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/).refine((id) => !reserved.has(id)),
  label: z.string().trim().min(1).max(2000),
  description: z.string().max(10000).optional(),
  placeholder: z.string().max(2000).optional(),
  type: z.enum(["TEXT", "LONG_TEXT", "DROPDOWN", "CHECKBOX", "FILE"]),
  required: z.boolean(),
  options: z.array(z.string().trim().min(1).max(2000)).max(200),
})).max(200).superRefine((questions, ctx) => {
  const ids = new Set<string>();
  const labels = new Set<string>();
  const questionIds = new Set(questions.map((question) => question.id));
  questions.forEach((question, index) => {
    const label = normalizeFieldLabel(question.label);
    if (!label || ids.has(question.id) || labels.has(label) || reserved.has(label) || questionIds.has(label)) {
      ctx.addIssue({ code: "custom", path: [index], message: "Questions must have unique IDs and labels, and cannot reuse personal fields." });
    }
    if (["DROPDOWN", "CHECKBOX"].includes(question.type) && !question.options.length) {
      ctx.addIssue({ code: "custom", path: [index, "options"], message: "Choice questions need at least one option." });
    }
    ids.add(question.id);
    labels.add(label);
  });
});

/** Derive compatibility keys from the stored definition, never from client input. */
export function prepareApplicationQuestions(questions: z.infer<typeof applicationQuestionsSchema>, previous: unknown) {
  const existing = new Map(parseApplicationQuestions(previous).map((question) => [question.id, question]));
  return questions.map((question) => {
    const original = existing.get(question.id);
    return {
      ...question,
      legacyLabels: original ? [...new Set(original.legacyLabels ?? [original.label])] : [],
    };
  });
}
