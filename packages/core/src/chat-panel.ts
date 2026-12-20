// The study loop in a chat host's side panel (ADR-0162). The panel shows the
// question, takes the answer and shows the mark; the chat model only marks a
// written answer after it is given. This module turns a chat brief into what
// the panel may show, and builds the marking request handed to the chat model.

import type { ChatBrief } from "./chat-study.js";
import type { StopSuggestion } from "./chat-stop.js";

type Brief = Extract<ChatBrief, { done: false }>;

/** What the panel shows for one question. Learner-facing fields only. */
export interface PanelQuestion {
  /** The question exactly as the learner sees it. */
  question: string;
  /** True during the opening placement check (ADR-0147). */
  placement: boolean;
  /** This placement question's number and the most the check asks. */
  placementCheck?: { number: number; of: number };
  /**
   * The course passage, shown before the question only when the learner is
   * taught first: a new topic's lesson, or an explanation they asked for
   * (ADR-0160). Never set for a placement or review question.
   */
  lesson?: { passage: string; fileName: string; pages: number[]; asked: boolean };
  /** Whether Explain is offered: not on the placement check (ADR-0160). */
  explainable: boolean;
  /** Set for a stretch question (ADR-0157), only when extras are on. */
  stretch?: { note: string };
  /** Set when the session stop rule suggests stopping (ADR-0054). */
  stopSuggestion?: StopSuggestion;
}

/**
 * The question the panel asks on a topic. Written in code, so neither the
 * question nor its reference passage passes through the conversation before
 * the learner answers (ADR-0162).
 */
export function panelQuestionText(topic: string, subtopic?: string): string {
  return `In a few sentences, explain: ${topic}${subtopic ? ` (${subtopic})` : ""}`;
}

/** The panel's view of a brief. The passage appears only as a lesson. */
export function panelQuestion(brief: Brief): PanelQuestion {
  const taught = !brief.placement && (brief.lesson || Boolean(brief.explanation));
  return {
    question: brief.stretch ? brief.sourceQuote : panelQuestionText(brief.topic, brief.subtopic),
    placement: brief.placement,
    ...(brief.placementCheck ? { placementCheck: brief.placementCheck } : {}),
    ...(taught && !brief.stretch
      ? {
          lesson: {
            passage: brief.sourceQuote,
            fileName: brief.fileName,
            pages: brief.pages,
            asked: Boolean(brief.explanation),
          },
        }
      : {}),
    explainable: !brief.placement && !brief.stretch && !brief.explanation,
    ...(brief.stretch ? { stretch: brief.stretch } : {}),
    ...(brief.stopSuggestion ? { stopSuggestion: brief.stopSuggestion } : {}),
  };
}

/** One written answer waiting for the chat model's mark. */
export interface MarkRequest {
  /** Server-minted id the chat model sends back with its mark. */
  markId: string;
  topic: string;
  question: string;
  answer: string;
  /** The course passage the answer is marked against. */
  passage: string;
}

/**
 * The marking request handed to the chat model after the learner answered.
 * It is the first time the passage reaches the conversation.
 */
export function markingRequest(request: MarkRequest): string {
  return [
    "Vanilla marking request. The learner has already answered in the study panel.",
    `Topic: ${request.topic}`,
    `Question: ${request.question}`,
    `Learner's answer: ${request.answer}`,
    `Course passage to mark against: "${request.passage}"`,
    "",
    `Mark the answer against the passage and call mark_answer with markId "${request.markId}", ` +
      "score (share of the marks earned, 0 to 1), markingConfidence (0 to 1) and one or two sentences of " +
      "feedback addressed to the learner. The panel shows the feedback. After the call, reply with " +
      "nothing more than a single word such as 'Marked.' Do not repeat the question, the answer, the passage " +
      "or the feedback in the chat.",
  ].join("\n");
}

/** The short visible message that asks the chat model to mark. */
export const MARK_PROMPT = "Mark my answer in the Vanilla study panel.";
