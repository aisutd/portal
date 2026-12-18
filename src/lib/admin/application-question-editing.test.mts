import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { z } from "zod";
import * as jsxRuntime from "react/jsx-runtime";
import type { BuilderQuestion } from "@/components/admin/question-builder";

// Run production helpers and handlers with isolated dependencies; never connect to a database.
function load<T = Record<string, unknown>>(path: string, dependencies: Record<string, unknown> = {}): T {
  const compiled = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function("exports", "require", "window", compiled)(exports, (name: string) => {
    assert.ok(name in dependencies, `Unexpected dependency: ${name}`);
    return dependencies[name];
  }, { confirm: () => true });
  return exports as T;
}

const data = load("../data.ts");
const form = load<typeof import("../application-form.ts")>("../application-form.ts", {
  "@/lib/data": data, "@/lib/email-domains": load("../email-domains.ts"),
});
const questions = load<typeof import("../application-questions.ts")>("../application-questions.ts", { "@/lib/application-form": form });
const editing = load<typeof import("./application-question-editing.ts")>("./application-question-editing.ts", {
  zod: { z }, "@/lib/data": data, "@/lib/application-form": form, "@/lib/application-questions": questions,
});
const question = { id: "98b3a720-4e81-42cd-8546-a457e15a02cb", label: "Why join?", type: "TEXT" as const, required: true, options: [] };
const updatedAt = new Date("2026-12-18T12:00:00.000Z");
type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
const dependencies = {
  "next/server": { NextResponse: Response },
  "@/lib/api-error": { createErrorResponse: (message: string, code: string, status: number) => Response.json({ error: { message, code } }, { status }) },
  "@/lib/application-form": form,
  "@/lib/application-questions": questions,
  "@/lib/admin/application-question-editing": editing,
  "@/lib/roles": load("../roles.ts"),
  zod: { z },
};

test("wording edits preserve UUIDs and legacy answers through repeated renames", () => {
  const renamed = editing.prepareApplicationQuestions([{ ...question, label: "What interests you?" }], [question]);
  assert.equal(renamed[0].id, question.id);
  assert.equal(questions.getQuestionAnswer({ "Why join?": "Legacy answer" }, renamed[0]), "Legacy answer");
  assert.equal(questions.getQuestionAnswer({ [question.id]: "New answer" }, renamed[0]), "New answer");
  const again = editing.prepareApplicationQuestions([{ ...question, label: "Why this program?" }], renamed);
  assert.equal(questions.getQuestionAnswer({ "Why join? *": "Legacy answer" }, again[0]), "Legacy answer");
});

test("replacement questions do not inherit old UUID/text answers even with identical wording", () => {
  const replacement = editing.prepareApplicationQuestions([{ ...question, id: "new-question" }], [question])[0];
  const old = { "Why join?": "Old answer", [question.id]: "Old answer" };
  assert.deepEqual(replacement.legacyLabels, []);
  assert.equal(questions.getQuestionAnswer(old, replacement), undefined);
  assert.equal(questions.questionAnswersForForm(old, [replacement])[question.label], undefined);
});

test("form round trips store IDs and preserve personal fields, files and checkbox values", () => {
  const defs = [{ ...question, legacyLabels: [] }, { ...question, id: "file-id", label: "Project file", type: "FILE" as const, legacyLabels: [] }];
  const file = JSON.stringify({ fileName: "project.pdf", url: "https://portal.test/project.pdf" });
  const stored = questions.questionAnswersForStorage({ "First Name *": "Ada", "Why join?": '["AI","ML"]', "Why join? *": '["AI","ML"]', "Project file": file }, defs, true);
  assert.deepEqual(stored, { "First Name *": "Ada", [question.id]: '["AI","ML"]', "file-id": file });
  const loaded = questions.questionAnswersForForm(stored, defs);
  assert.equal(loaded[question.label], '["AI","ML"]');
  assert.equal(loaded["Project file"], file);
  assert.equal(loaded["First Name *"], "Ada");
});

test("an intentionally empty UUID answer takes precedence over legacy text", () => {
  assert.equal(questions.getQuestionAnswer({ [question.id]: "", "Why join?": "stale" }, question), "");
});

test("legacy string questions retain deterministic IDs across reordering", () => {
  const defs = questions.parseApplicationQuestions(["Old question", JSON.stringify({ label: "Another question", type: "SELECT", options: ["A"] })]);
  assert.deepEqual(defs.map((q) => q.id), ["q_0", "q_1"]);
  const reordered = editing.prepareApplicationQuestions([defs[1], { ...defs[0], label: "Corrected question" }], defs);
  assert.equal(reordered[1].id, "q_0");
  assert.equal(questions.getQuestionAnswer({ "Old question": "answer" }, reordered[1]), "answer");
});

test("validation rejects duplicate IDs/labels, reserved fields and invalid choice definitions", () => {
  for (const value of [
    [question, question], [question, { ...question, id: "different" }],
    [{ ...question, label: "Resume" }], [{ ...question, id: "__proto__" }],
    [{ ...question, type: "DROPDOWN" }], [{ ...question, type: "UNKNOWN" }],
  ]) assert.equal(editing.applicationQuestionsSchema.safeParse(value).success, false);
  assert.equal(editing.applicationQuestionsSchema.safeParse([]).success, true);
});

function editor(role: string, stale = false) {
  let written: Record<string, unknown> | undefined;
  const route = load<{ PATCH: Handler }>("../../app/api/admin/applications/[id]/route.ts", {
    ...dependencies,
    "@/lib/admin-app-auth": { getAdminUser: async () => ({ user: { role } }) },
    "@/lib/prisma": { prisma: { programApplication: {
      findUnique: async () => ({ isArchived: false, updatedAt, questionsJson: [question] }),
      update: async ({ where, data }: { where: { updatedAt: Date }; data: Record<string, unknown> }) => {
        assert.equal(where.updatedAt, updatedAt);
        written = data;
        return { ...data, updatedAt };
      },
    } } },
  });
  return {
    written: () => written,
    save: () => route.PATCH(new Request("https://portal.test/api/admin/applications/a", {
      method: "PATCH", body: JSON.stringify({
        questions: [{ ...question, label: "Updated wording", legacyLabels: ["Injected key"] }],
        questionsUpdatedAt: stale ? "2020-01-01T00:00:00.000Z" : updatedAt.toISOString(),
      }),
    }), { params: Promise.resolve({ id: "a" }) }),
  };
}

for (const role of ["DIRECTOR", "EXECUTIVE"]) {
  test(`${role} can edit; compatibility keys are derived by the server`, async () => {
    const setup = editor(role);
    assert.equal((await setup.save()).status, 200);
    assert.deepEqual(setup.written()?.questionsJson, [{ ...question, label: "Updated wording", legacyLabels: [question.label] }]);
  });
}
for (const role of ["MEMBER", "OFFICER"]) {
  test(`${role} cannot bypass question editing permissions`, async () => {
    const setup = editor(role);
    assert.equal((await setup.save()).status, 403);
    assert.equal(setup.written(), undefined);
  });
}
test("stale editor saves cannot overwrite newer question definitions", async () => {
  const setup = editor("DIRECTOR", true);
  assert.equal((await setup.save()).status, 409);
  assert.equal(setup.written(), undefined);
});

for (const legacy of [false, true]) {
  test(`${legacy ? "legacy" : "UUID"} draft validates and submits custom answers under IDs`, async () => {
    let saved: Record<string, unknown> | undefined;
    const payload = {
      "First Name": "Ada", "Last Name": "Lovelace", "NetID": "abc123", "Year": "Freshman",
      "Major": "CS", "Degree": "BS", "UTD Email": "ada@utdallas.edu",
      [legacy ? question.label : question.id]: "I want to learn.",
    };
    const route = load<{ POST: Handler }>("../../app/api/applications/[id]/submit/route.ts", {
      ...dependencies,
      "@prisma/client": { Prisma: {}, ApplicationStatus: { SUBMITTED: "SUBMITTED" } },
      "@clerk/nextjs/server": { auth: async () => ({ userId: "clerk-user" }) },
      "@/lib/emails/submit-application": { sendApplicationConfirmationEmail: async () => {} },
      "@/lib/prisma": { prisma: {
        user: { findUnique: async () => ({ id: "user" }) },
        programApplication: { findFirst: async () => ({ questionsJson: [question], openAt: new Date(0), closeAt: new Date("2099-01-01") }) },
        $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
          user: { findUnique: async () => null },
          applicationDraft: { findUnique: async () => ({ formPayloadJson: payload, isSubmitted: false }), delete: async () => ({}) },
          applicationSubmission: {
            findFirst: async () => null,
            create: async ({ data }: { data: { formPayloadJson: Record<string, unknown> } }) => { saved = data.formPayloadJson; return { id: "submission" }; },
          },
        }),
      } },
    });
    assert.equal((await route.POST(new Request("https://portal.test/api/applications/a/submit", { method: "POST" }), { params: Promise.resolve({ id: "a" }) })).status, 200);
    assert.equal(saved?.[question.id], "I want to learn.");
    assert.equal(saved?.[question.label], undefined);
    assert.equal(saved?.["First Name"], "Ada");
  });
}

test("CSV exports resolve UUID and legacy answers after a rename", async () => {
  const renamed = editing.prepareApplicationQuestions([{ ...question, label: "Updated wording" }], [question]);
  const route = load<{ GET: Handler }>("../../app/api/admin/applications/[id]/export/route.ts", {
    ...dependencies,
    "@/lib/admin-app-auth": { getApplicationReviewer: async () => ({ user: { role: "DIRECTOR" }, allowedProgramTypes: null }) },
    "@/lib/prisma": { prisma: { programApplication: { findUnique: async () => ({
      title: "Application", questionsJson: renamed, programType: "OTHER", isArchived: false,
      submissions: [{ formPayloadJson: { [question.id]: "New answer" } }, { formPayloadJson: { [question.label]: "Old answer" } }],
    }) } } },
  });
  const response = await route.GET(new Request(`https://portal.test/api/admin/applications/a/export?fields=${encodeURIComponent(JSON.stringify([`q_${question.id}`]))}`), { params: Promise.resolve({ id: "a" }) });
  assert.equal(await response.text(), '"Updated wording"\n"New answer"\n"Old answer"');
});

test("draft saving canonicalizes legacy custom keys while preserving personal data", async () => {
  let saved: Record<string, unknown> | undefined;
  const renamed = editing.prepareApplicationQuestions([{ ...question, label: "Updated wording" }], [question]);
  const route = load<{ PUT: Handler }>("../../app/api/applications/[id]/draft/route.ts", {
    ...dependencies,
    "@prisma/client": { Prisma: {} },
    "@clerk/nextjs/server": { auth: async () => ({ userId: "clerk-user" }) },
    "@/lib/prisma": { prisma: {
      user: { findUnique: async () => ({ id: "user" }) },
      programApplication: { findUnique: async () => ({ questionsJson: renamed, openAt: new Date(0), closeAt: new Date("2099-01-01") }) },
      applicationSubmission: { findFirst: async () => null },
      applicationDraft: { upsert: async ({ create }: { create: { formPayloadJson: Record<string, unknown> } }) => { saved = create.formPayloadJson; return create; } },
    } },
  });
  const response = await route.PUT(new Request("https://portal.test/api/applications/a/draft", {
    method: "PUT", body: JSON.stringify({ stepIndex: 1, formPayloadJson: { "First Name": "Ada", [question.label]: "Existing draft" } }),
  }), { params: Promise.resolve({ id: "a" }) });
  assert.equal(response.status, 200);
  assert.deepEqual(saved, { "First Name": "Ada", [question.id]: "Existing draft" });
});

test("submitted desktop/mobile readers get current labels without duplicate legacy keys", async () => {
  const renamed = editing.prepareApplicationQuestions([{ ...question, label: "Updated wording" }], [question]);
  const route = load<{ GET: Handler }>("../../app/api/applications/submissions/[submissionId]/route.ts", {
    ...dependencies,
    "@clerk/nextjs/server": { auth: async () => ({ userId: "clerk-user" }) },
    "@/lib/prisma": { prisma: {
      user: { findUnique: async () => ({ id: "user" }) },
      applicationSubmission: { findFirst: async () => ({
        id: "submission", formPayloadJson: { "First Name": "Ada", [question.label]: "Legacy answer" },
        application: { title: "Application", questionsJson: renamed },
      }) },
    } },
  });
  const response = await route.GET(new Request("https://portal.test/api/applications/submissions/submission"), { params: Promise.resolve({ id: "submission", submissionId: "submission" }) });
  const payload = await response.json();
  assert.deepEqual(payload.submission.formPayloadJson, { "First Name": "Ada", "Updated wording": "Legacy answer" });
  assert.deepEqual(payload.submission.application.questions, ["Updated wording"]);
});

type Element = { type: unknown; props: Record<string, unknown> };
function elements(value: unknown): Element[] {
  if (Array.isArray(value)) return value.flatMap(elements);
  if (!value || typeof value !== "object" || !("props" in value)) return [];
  const element = value as Element;
  return [element, ...elements(element.props.children)];
}

test("editor controls preserve IDs on edits/reorder and generate UUIDs on duplicate/replace", () => {
  const builder = load<typeof import("../../components/admin/question-builder.tsx")>("../../components/admin/question-builder.tsx", {
    "react/jsx-runtime": jsxRuntime, "@/components/ui/button": { Button: "button" },
  });
  let changed: BuilderQuestion[] = [];
  const original = [question, { ...question, id: "second-id", label: "Another question" }];
  const tree = elements(builder.QuestionBuilder({ questions: original, onChange: (value) => { changed = value; }, allowReplace: true, allowEmpty: true }));
  const labelInput = tree.find((node) => node.type === "input" && node.props.value === question.label)!;
  (labelInput.props.onChange as (event: unknown) => void)({ target: { value: "Corrected wording" } });
  assert.equal(changed[0].id, question.id);
  assert.equal(changed[0].label, "Corrected wording");
  (tree.find((node) => node.props.title === "Move Down")!.props.onClick as () => void)();
  assert.deepEqual(changed.map((q) => q.id), ["second-id", question.id]);
  (tree.find((node) => node.props.children === "Duplicate")!.props.onClick as () => void)();
  assert.notEqual(changed[1].id, question.id);
  assert.match(changed[1].id, /^[0-9a-f-]{36}$/i);
  (tree.find((node) => node.props.children === "Replace")!.props.onClick as () => void)();
  assert.notEqual(changed[0].id, question.id);
  assert.equal(changed[0].label, "");
});
