// Public API of @vanilla/core. Front ends import from here only.

export { appDatabasePath, localDatabasePath, localDataDirectory } from "./data-paths.js";
export { moveDatabase } from "./move-database.js";

export * from "./map/types.js";
export * from "./learner/types.js";
export * from "./queue/types.js";
export { NumericalRule, hasNumericalRules } from "./queue/numerical.js";
export { generateFeedback } from "./marking/feedback.js";
export { markingResultSchema, type MarkingResult } from "./marking/result.js";
export { markChoice } from "./marking/choice.js";
export { markNumerical, type NumericalMarkingOutcome } from "./marking/numerical.js";
export { markInCode, type CodeAnswer, type CodeMarkingOutcome } from "./marking/code.js";
export type { ChatMarkOutcome } from "./db/chat-marking.js";

export { containsMarkingField } from "./queue/visible.js";
export { courseExamples } from "./map/course-examples.js";
export * from "./store/store.js";
export { MemoryStore } from "./store/memory-store.js";
export { JsonFileStore } from "./store/json-file-store.js";
export * from "./store/course-review.js";
export { initialCourse } from "./store/initial-course.js";
export { courseCopy } from "./store/course-copy.js";
export { COURSE_NAME, DEFAULT_COURSE } from "./store/course-name.js";

export * from "./tunables/spec.js";
export * from "./tunables/tunables.js";

export type {
  LlmClient,
  LlmImage,
  LlmImageMediaType,
  LlmMessage,
  LlmRequest,
  LlmResponse,
  LlmUsage,
} from "./llm/llm.js";
export { LLM_IMAGE_MEDIA_TYPES, TruncatedReplyError, UnsupportedInputError } from "./llm/llm.js";
export {
  DEFAULT_MODELS,
  EVALUATED_MODELS,
  LLM_PROVIDERS,
  type EvaluatedModel,
  type EvaluatedModels,
  type EvaluatedPassRates,
  type LlmProvider,
} from "./llm/evaluated-models.js";
export {
  isOfferedModel,
  listProviderModels,
  modelChoices,
  providerHost,
  type ModelChoiceInput,
  type ModelChoices,
  type ModelOption,
} from "./llm/model-choice.js";
export { FakeLlm } from "./llm/fake-llm.js";
export { FootprintLog, requestFootprint } from "./llm/footprint.js";
export type { FootprintEntry, StepFootprint } from "./llm/footprint.js";
export {
  generateShortAnswer,
  SHORT_ANSWER_PROMPTS,
  type ShortAnswerOptions,
} from "./questions/short-answer.js";
export {
  figuresForItems,
  generateShortAnswerWithFigures,
  prepareShortAnswerWithFigures,
  type Figure,
  type PageImageLookup,
} from "./questions/figures.js";
export {
  fadeWorkedExample,
  generateWorkedExample,
  prepareWorkedExample,
  visibleFadedExample,
  WORKED_EXAMPLE_PROMPTS,
  WorkedExample,
  WorkedStep,
  type FadedStep,
  type FadedWorkedExample,
} from "./questions/worked-example.js";
export {
  checkIsomorph,
  generateIsomorph,
  isomorphSource,
  ISOMORPH_PROMPTS,
  mayShowOriginal,
  prepareIsomorph,
  type IsomorphCheck,
  type IsomorphChecks,
  type IsomorphDraft,
  type IsomorphSource,
  type IsomorphVerdict,
  type IsomorphWithheldReason,
} from "./questions/isomorph.js";
export {
  mayUseAsStyleExamples,
  pickStyleExamples,
  styleExampleCount,
  stylePapersFromStore,
  type PaperChoice,
  type StyleExample,
  type StylePaper,
  type StylePart,
} from "./questions/style-examples.js";
export { PromptRef, PromptRefs, type Prompt } from "./prompts/prompts.js";
export {
  QuestionDropReason,
  type CheckedQuestion,
  generateCheckedShortAnswer,
  prepareQuestionReview,
  reviewQuestion,
} from "./questions/question-review.js";
export { QuestionReviews } from "./db/question-reviews.js";
export {
  LessonSpec,
  lessonSpecSchema,
  prepareTextLesson,
  generateTextLesson,
  TEXT_LESSON_PROMPTS,
} from "./questions/text-lesson.js";
export {
  LessonReview,
  prepareLessonReview,
  reviewTextLesson,
  generateCheckedTextLesson,
  CitedPages,
  type CheckedLesson,
  type LessonReviewOptions,
} from "./questions/lesson-review.js";
export { LessonReviews, type StoredLessonReview } from "./db/lesson-reviews.js";
export { ContestedMarks, type ContestedMark } from "./db/contested-marks.js";
export { completeJson, extractJson, LlmOutputError } from "./llm/json.js";
export { markFreeText } from "./marking/free-text.js";
export { markPhoto, type PhotoMarkingOutcome } from "./marking/photo.js";

export { pageHasText, type UploadedDocument } from "./extraction/document.js";
export * from "./extraction/classify.js";
export * from "./extraction/syllabus.js";
export * from "./extraction/lecture-items.js";
export * from "./extraction/links.js";
export * from "./extraction/merge.js";
export * from "./extraction/emergent-syllabus.js";
export * from "./extraction/past-papers.js";
export * from "./extraction/extract.js";
export * from "./extraction/validate.js";
export * from "./extraction/checkpoints.js";
export * from "./extraction/step-contracts.js";
export * from "./extraction/run-cost.js";

export { openDatabase, migrate, MigrationOrderError, MIGRATIONS_DIR } from "./db/database.js";
export { uuidv7, utcNow } from "./db/ids.js";
export {
  MapStore,
  type PaperReservation,
  type StoredPaper,
  type StoredPaperPart,
} from "./db/map-store.js";
export { ExtractionCheckpoints } from "./db/extraction-checkpoints.js";
export { SourcePages, type SourceFilePages } from "./db/source-pages.js";
export type { MapData } from "./db/map-data.js";
export { TutorLog, type LoggedAnswer, type LoggedNote } from "./db/tutor-log.js";
export * from "./db/learner-export.js";
export * from "./db/attempt-store.js";
export * from "./db/access-keys.js";
export * from "./db/content-cache.js";
export * from "./model/tested-share.js";
export * from "./model/topic-layer.js";
export {
  chanceCorrect,
  expectedChanceCorrect,
  guessingFloor,
  questionParams,
  startingAbility,
  STARTING_ABILITY_MEAN,
  updateAbility,
  updateAbilityWith,
  type QuestionParams,
} from "./model/irt.js";
export * from "./model/placement.js";
export { Fsrs, InvalidFsrsWeightsError, recallOn, reviewFsrs, type Grade } from "./model/fsrs.js";
export * from "./selector/score.js";
export { storedCourseItems } from "./selector/stored-items.js";
export * from "./model/review-grade.js";
export * from "./model/step-evidence.js";
export * from "./model/explanation-reading.js";
export * from "./selector/practice-pick.js";
export * from "./selector/stretch.js";
export * from "./selector/pacing.js";
export * from "./selector/stop-rule.js";
export * from "./selector/planner.js";
export * from "./selector/exams.js";

export {
  openPractice,
  PHOTO_RESPONSE,
  practiceSnapshot,
  type PracticeOptions,
} from "./practice.js";
export {
  generateWithPastPapers,
  isomorphCandidates,
  isomorphWordingCheck,
  NO_PAST_PAPERS,
  planPastPaperQuestion,
  readPastPapers,
  type IsomorphCandidate,
  type IsomorphHooks,
  type PastPaperFallback,
  type PastPaperPlan,
  type PastPaperResult,
  type PastPaperSnapshot,
  type PastPaperSteps,
  type SkippedRoute,
} from "./questions/past-paper-questions.js";
export {
  checkWordingOverlap,
  sourceCoverage,
  wordingTokens,
  type OverlapVerdict,
} from "./questions/wording-overlap.js";
export { PracticeConflict } from "./db/practice-store.js";
export {
  openChatStudy,
  STRETCH_NOTE,
  type StretchCandidate,
  type ChatBrief,
  type ChatMark,
  type ChatOutcome,
  type PastAttempt,
  type TopicProgress,
} from "./chat-study.js";
export {
  courseProgress,
  type CourseProgress,
  type CourseProgressSection,
  type CourseProgressTopic,
  type ItemStanding,
} from "./course-progress.js";
export {
  markingRequest,
  MARK_PROMPT,
  panelQuestion,
  panelQuestionText,
  type MarkRequest,
  type PanelQuestion,
} from "./chat-panel.js";
export {
  openExamPractice,
  type ExamOverview,
  type ExamResult,
  type ExamScore,
  type ExamSitting,
  type TimeLimit,
} from "./exam-practice.js";
export { stopMessage, type StopSuggestion } from "./chat-stop.js";
export {
  buildCoursePass,
  CourseBuildReplies,
  requestId,
  type BuildPass,
  type PendingRequest,
} from "./extraction/chat-build.js";
export {
  CourseDrafts,
  courseRecipe,
  CourseSubmission,
  fileTexts,
  missingParts,
  saveCoursePart,
  submissionClient,
  submissionFixes,
  type CourseRecipe,
  type SaveOutcome,
} from "./extraction/chat-recipe.js";
export { answerTimeOrNull, AnswerTimer } from "./answer-time.js";
export {
  DEFAULT_LESSON_RICHNESS,
  LESSON_RICHNESS,
  LessonPreferences,
  isLessonRichness,
  type LessonPreference,
  type LessonRichness,
} from "./db/lesson-preferences.js";
export { saveFirstOpen, isIsoDate, type FirstOpenAnswers } from "./first-open.js";
export * from "./model-eval/index.js";
