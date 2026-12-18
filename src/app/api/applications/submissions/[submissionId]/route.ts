import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { createErrorResponse } from "@/lib/api-error";
import { prisma } from "@/lib/prisma";
import { normalizeQuestions } from "@/lib/application-form";
import { parseApplicationQuestions, questionAnswersForForm, questionAnswersForStorage } from "@/lib/application-questions";

async function getCurrentUser() {
  const session = await auth();

  if (!session.userId) {
    return {
      error: createErrorResponse("Unauthorized", "UNAUTHENTICATED", 401),
    } as const;
  }

  const user = await prisma.user.findUnique({
    where: {
      clerkId: session.userId,
    },
    select: {
      id: true,
    },
  });

  if (!user) {
    return {
      error: createErrorResponse("User not found", "USER_NOT_FOUND", 404),
    } as const;
  }

  return { userId: user.id } as const;
}

export async function GET(
  _request: Request,
  ctx: { params: Promise<{ submissionId: string }> }
) {
  const currentUser = await getCurrentUser();
  if ("error" in currentUser) {
    return currentUser.error;
  }

  const { submissionId } = await ctx.params;

  const submission = await prisma.applicationSubmission.findFirst({
    where: {
      id: submissionId,
      userId: currentUser.userId,
    },
    select: {
      id: true,
      status: true,
      submittedAt: true,
      formPayloadJson: true,
      application: {
        select: {
          title: true,
          retentionUntil: true,
          questionsJson: true,
        },
      },
    },
  });

  if (!submission) {
    return createErrorResponse("Submission not found", "NOT_FOUND", 404);
  }

  const { application, ...rest } = submission;
  const { questionsJson, ...applicationRest } = application;
  const questions = parseApplicationQuestions(questionsJson);
  const storedAnswers = questionAnswersForStorage(rest.formPayloadJson, questions);
  const answers = questionAnswersForForm(storedAnswers, questions);
  // This response serves label-based desktop/mobile readers; storage remains ID-based.
  for (const question of questions) delete answers[question.id];

  return NextResponse.json({
    submission: {
      ...rest,
      formPayloadJson: answers,
      application: {
        ...applicationRest,
        // The read-only view needs the admin-authored questions to label the
        // answers stored in formPayloadJson.
        questions: normalizeQuestions(questions),
      },
    },
  });
}
