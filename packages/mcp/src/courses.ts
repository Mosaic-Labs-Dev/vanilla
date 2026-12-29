// Several courses in one data folder (#686): one saved record per course.
// The course the web app uses is the default, so existing data keeps working.

import { COURSE_NAME, DEFAULT_COURSE, type Store } from "@vanilla/core";
import { z } from "zod";

export { DEFAULT_COURSE };

export const courseName = z
  .string()
  .regex(COURSE_NAME)
  .optional()
  .describe(
    "The course's short name, e.g. labour-economics (lower-case letters, digits and hyphens). " +
      "Leave out when the learner has only one course.",
  );

/**
 * The record to use: the named course, the only saved course, or the default
 * when none is saved. With several saved and no name, the learner must choose.
 */
export async function chooseCourse(
  store: Store,
  course: string | undefined,
): Promise<{ id: string } | { choose: string[] }> {
  if (course) return { id: course };
  const saved = (await store.list?.()) ?? [];
  if (saved.length > 1) return { choose: saved };
  return { id: saved[0] ?? DEFAULT_COURSE };
}

export function chooseText(saved: string[]) {
  return {
    isError: true as const,
    content: [
      {
        type: "text" as const,
        text:
          `The learner has several courses: ${saved.join(", ")}. ` +
          "Ask which one they mean and call again with `course`.",
      },
    ],
  };
}
