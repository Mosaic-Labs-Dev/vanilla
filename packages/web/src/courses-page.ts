// The list of saved courses (ADR-0163): one per paper or module.

import type { Store } from "@vanilla/core";
import { html } from "hono/html";
import { pageKeys, pageTheme } from "./page-theme.js";

export interface SavedCourse {
  name: string;
  /** Topics in the course's map, or null when its record can't be read. */
  topics: number | null;
}

/** Every saved course. One unreadable record doesn't hide the others. */
export async function savedCourses(store: Store): Promise<SavedCourse[]> {
  const names = (await store.list?.()) ?? [];
  return Promise.all(
    names.map(async (name) => {
      const data = await store.load(name).catch(() => null);
      return { name, topics: data?.learner.studentId === name ? data.map.items.length : null };
    }),
  );
}

export function coursesPage(courses: SavedCourse[]) {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Courses · Vanilla</title>
        ${pageTheme()} ${pageKeys()}
        <style>
          a {
            color: var(--ink);
          }
        </style>
      </head>
      <body>
        <main>
          <h1>Courses</h1>
          ${
            courses.length
              ? html`<ul data-key-list>
                  ${courses.map(
                    ({ name, topics }) =>
                      html`<li>
                        ${
                          topics === null
                            ? html`${name}: can’t be read`
                            : html`<a href="/courses/${name}">${name}</a> (${topics}
                                ${topics === 1 ? "topic" : "topics"})`
                        }
                      </li>`,
                  )}
                </ul>`
              : html`<p>No course is saved yet.</p>`
          }
          <p><a href="/new-course" data-key="n">Add a course</a></p>
          <p><button type="button" data-key-help>Keyboard shortcuts</button></p>
        </main>
      </body>
    </html>`;
}
