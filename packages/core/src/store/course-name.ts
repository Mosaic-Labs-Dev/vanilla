// Names of saved courses (ADR-0146). Each course is one record named after it,
// so both apps must agree on which names are allowed.

/** The course used when none is named. */
export const DEFAULT_COURSE = "dev";

/** A name for a new course: lower-case letters, digits and hyphens. */
export const COURSE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/u;
