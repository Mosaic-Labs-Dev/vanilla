# Design decisions

This folder records **why Vanilla is designed the way it is**. Each decision is a short Architecture Decision Record (ADR): the problem, what we chose, what we rejected and why, what it costs us, and the sources behind it.

Every number the design depends on is listed separately in the [parameter register](../parameters.md), with a note on whether it is learned from data or is still a guess.

## The story so far

Read these in order to see how the design got to where it is.

**Starting point.** An earlier prototype's designs were dropped, and the design is being rebuilt from first principles ([ADR-0002](0002-rebuild-from-first-principles.md)). Every decision is written down from here on ([ADR-0001](0001-record-decisions-and-parameters.md)).

**What are we optimising?** Students come to pass a specific exam on a specific date with limited time. So the one objective is *expected exam-day marks per minute of study* ([ADR-0003](0003-objective-exam-marks-per-minute.md)). "Understand deeply" versus "cram" falls out of that objective rather than being two modes. The exam date is optional ([ADR-0045](0045-exam-date-optional.md)). Without one, we first look for a rough date, and failing that maximise average recall over a rolling window, re-targeting when a date is added ([ADR-0046](0046-no-exam-date-long-term-retention.md)). A student with several exams gets the sum of expected marks across them ([ADR-0056](0056-several-exams-add-up.md)).

**Which methods?** Retrieval practice, spacing, immediate feedback, worked examples that fade, interleaving, and self-explanation as one tool among them ([ADR-0004](0004-evidence-based-methods.md)). Spacing only works if students return, so we optimise for return, not session length ([ADR-0005](0005-engagement-return-not-length.md)).

**Whose data, where, and who pays?** We learn from each student's own data only, with no pooling ([ADR-0006](0006-per-student-data-only.md)). Vanilla runs locally by default, either as a standalone desktop app using the student's own API key or as a local server for Claude Desktop and Claude Code, with an optional sync server that stores only learner records. People can self-host a server with a private access key, and we run an official hosted server for clients that can't reach a local one, such as claude.ai and ChatGPT ([ADR-0062](0062-local-by-default-hosted-option.md), superseding [ADR-0007](0007-remote-mcp-server-with-local-option.md)). The official server is free in v1 with per-user cost caps; how it is funded after that is open ([ADR-0063](0063-official-hosted-server-funding.md), Proposed). LLM work runs on the student's own model or API key, never at our cost ([ADR-0016](0016-extraction-on-students-own-model.md)). On the official hosted server and the sync server, students sign in once with their own Vanilla account, not their Claude or ChatGPT identity ([ADR-0061](0061-student-sign-in.md)). In chat the tutor uses the chat's model; with an API key, the student picks a quality and cost tier at onboarding ([ADR-0067](0067-model-quality-cost-picker.md)). **For now, only the local and self-hosted options are built.** The official hosted server, the sync server and our own sign-in wait until there is demand ([ADR-0068](0068-local-and-self-hosted-only-for-now.md)). Everything is stored in one SQLite file, shared by the standalone app and the MCP server, with conventions that keep a later move to Postgres clean ([ADR-0069](0069-sqlite-store-portable-to-postgres.md)).

**How does it work?** A map of examinable items built from uploads, a loop that picks an item and a way to present it, evaluates the answer and updates, and a calendar planned to the exam date ([ADR-0008](0008-architecture-map-loop-calendar.md)). The map is a web of prerequisites between small, testable items, built by an LLM and checked by code ([ADR-0009](0009-map-prerequisite-web.md)).

**Building the map.** Inferred links are the default, and links the lecturer states get a boost ([ADR-0017](0017-inferred-links-default-stated-links-boosted.md)). Items are merged cautiously ([ADR-0018](0018-merge-cautiously.md)); near-duplicates stay as separate items, since a "similar to" link between them was dropped for v1 ([ADR-0019](0019-similar-to-edges.md), Rejected). Embeddings shortlist candidates and the LLM judges ([ADR-0026](0026-embeddings-shortlist-then-llm-judge.md), Proposed). Questions are generated from chosen items so their tags are known ([ADR-0027](0027-generate-questions-from-chosen-items.md)). [ADR-0106](0106-format-eligibility.md) proposes checking whether the format preserves the chosen skill before scoring it. [ADR-0079](0079-evaluate-question-difficulty.md) plans to test whether difficulty estimates improve forecasts across one learner’s later questions. Students don't edit the map ([ADR-0020](0020-no-student-map-editing.md)).

**What is worth the most marks?** Weights come from past papers, then practice or supervision questions, then the syllabus, then lecture emphasis, with recent papers counting more and topics off the current syllabus excluded ([ADR-0021](0021-item-weight-sources-year-aware.md)). The first formula for combining them ([ADR-0022](0022-item-weight-formula.md)) is replaced by a proposed Bayesian update: the syllabus sets a prior over topic shares, and past papers update it, with no yearly decay and a reduced weight for papers from before the current syllabus ([ADR-0059](0059-topic-weights-bayesian-update.md)). If the syllabus is missing, the model finds it online and the student confirms it ([ADR-0023](0023-find-missing-syllabus-online.md)). Missing past papers can be searched for too, with safeguards ([ADR-0028](0028-search-for-missing-past-papers.md), Proposed).

**What is a question worth, and how is it shown?** Marks at stake were first the chance an item appears times its marks, with a floor so no syllabus item is worth zero ([ADR-0030](0030-marks-at-stake.md)); the proposed topic-weight model gives expected marks directly and needs no floor ([ADR-0059](0059-topic-weights-bayesian-update.md)). Formats go beyond plain text to anything the model can build with code, and a video always leads into a question ([ADR-0031](0031-rich-formats.md)). Heavy content is prepared in the background ahead of time, so nobody waits ([ADR-0032](0032-heavy-formats-prepared-ahead.md)). Students choose how rich lessons should be at onboarding ([ADR-0033](0033-onboarding-lesson-richness.md)). Widgets come before video ([ADR-0034](0034-widgets-before-video.md), Proposed), and expensive formats are used only where they are worth it ([ADR-0035](0035-expensive-formats-where-worth-it.md), Proposed).

**How do we know what the student knows?** Item response theory gives a continuous ability per item and a difficulty per question, with FSRS for forgetting ([ADR-0010](0010-student-model-irt.md)). For marked reviews, a baseline tests Good for clear unassisted recall and Again for clear failure ([ADR-0077](0077-fsrs-review-grades.md)). We propose storing an uncertainty alongside each estimate ([ADR-0011](0011-uncertainty-tracking.md), Proposed). After each answer, that pair is updated by exact Bayes on a grid and kept as a mean and an uncertainty ([ADR-0071](0071-ability-update-moment-matching.md), Proposed). Each answer updates nearby items in the background, never the whole graph ([ADR-0024](0024-local-background-propagation.md)), fading over 1 to 2 hops ([ADR-0025](0025-propagation-decay-by-hops.md), Proposed).

**How is the next question chosen?** Each candidate is scored by the change it makes to exam-day marks per minute, projecting forgetting to the exam date, with no bonus for recall after the exam ([ADR-0051](0051-score-by-change-in-exam-day-marks.md)). The minutes come from a format baseline, scaled by question difficulty and the student's own speed ([ADR-0058](0058-expected-time-per-question.md)). Both are accepted as the first version, to be checked on several simulated students before they ship ([ADR-0055](0055-simulate-before-shipping-selection-rules.md)). Also accepted as the first version: prerequisites add value to the score instead of gating items ([ADR-0052](0052-prerequisites-carry-value.md)), picks sample from the tracked uncertainty, so unsure items get tested ([ADR-0053](0053-pick-by-sampling-uncertainty.md)), and a per-student focus model, fitted from drift in accuracy and speed against the student's own predictions, falls with time on task and recovers with breaks, so the planner can pace sessions with breaks ([ADR-0060](0060-detect-fatigue-from-own-baseline.md)). The student studies as long as they like; the planner spaces reviews using study time learnt from their own sessions, expected to rise as the exam nears, shows no coverage warnings, and a daily worth of a minute suggests when to stop ([ADR-0054](0054-worth-of-a-minute-and-stop-rule.md)). Also accepted: expected time also counts teaching an untaught item, re-teaching after a likely wrong answer and re-orienting after a jump across the map, so sessions chain through related items without a fixed rule ([ADR-0065](0065-teaching-and-switching-cost-time.md)), and each question and teaching format has a learning gain that depends on the student's current ability (lessons help most when the item is weak, questions when it is mostly known), starting from research and fitted per student ([ADR-0066](0066-prior-learning-gain-per-format.md)).

**How do we cover and mark items?** Untested items stay uncertain until asked about, and the selector gets to them because uncertainty on a mark-carrying item is worth resolving ([ADR-0038](0038-untested-items-stay-uncertain.md)). Each question's rubric has one part per item, so a partly right answer moves the right items up and the wrong ones down, and misconceptions are recorded per item ([ADR-0039](0039-per-item-marking.md)). Proposed: show the share of items tested ([ADR-0040](0040-show-share-of-items-tested.md)), multi-item questions to confirm and single-item ones to diagnose ([ADR-0041](0041-multi-item-to-confirm-single-to-diagnose.md)), distractors built around misconceptions ([ADR-0042](0042-misconception-distractors.md)), and updates scaled by marking confidence ([ADR-0043](0043-scale-updates-by-marking-confidence.md)).

**What about past papers?** Reserve them for timed practice and drill with isomorphs, checked against the originals, with timed-paper results feeding back strongly into the model ([ADR-0044](0044-reserve-past-papers-use-isomorphs.md)).

**How do we start, with no answers yet?** A short adaptive placement test aimed at the most uncertain and most connected items ([ADR-0012](0012-placement-diagnostic.md)), shortened by imported chat history used as a weak hint ([ADR-0013](0013-imported-context-weak-prior.md)). Every student starts at average with wide uncertainty, so the first answers move estimates a lot ([ADR-0057](0057-cold-start-average-wide-uncertainty.md)).

**How do we read each answer?** Correctness plus response time against the student's own pace, with no "how confident were you?" question, and always an attempt before the answer is shown ([ADR-0014](0014-confidence-signals.md)). An optional "I'm guessing" toggle is proposed ([ADR-0015](0015-optional-guessing-toggle.md), Proposed).

**Where does it run?** Claude and ChatGPT, with Gemini only through the standalone app ([ADR-0036](0036-target-platforms.md)). The app runs continuously while the AI works in bursts, woken when the question batch runs low ([ADR-0037](0037-runtime-model-bursts.md), Proposed, untested). The standalone app is prototyped in Electron with the shared core in a Node utility process ([ADR-0075](0075-desktop-shell.md)).

**How do we build it?** Start from a thin end-to-end loop, test it on real use and iterate, with no scope cut ([ADR-0029](0029-iterate-from-thin-loop.md)). Expect records here to be superseded as testing teaches us more. Every tunable value lives in one file that an MCP tool can read and adjust ([ADR-0047](0047-tunables-file-and-mcp-tool.md)), with guardrails proposed in [ADR-0048](0048-tunables-guardrails.md). The code is one shared core with a web app for playtesting and the MCP app as front ends ([ADR-0049](0049-typescript-monorepo-shared-core.md), Proposed). The standalone app and the MCP app share one core and one set of UI components, with only thin platform adapters on top ([ADR-0064](0064-share-everything-thin-platform-adapters.md)).

## Index

| ADR | Title | Status |
|---|---|---|
| [0001](0001-record-decisions-and-parameters.md) | Record decisions as ADRs and values in a parameter register | Accepted |
| [0002](0002-rebuild-from-first-principles.md) | Rebuild the design from first principles | Accepted |
| [0003](0003-objective-exam-marks-per-minute.md) | Objective is expected exam-day marks per minute of study | Accepted |
| [0004](0004-evidence-based-methods.md) | Build on robust learning-science methods | Accepted |
| [0005](0005-engagement-return-not-length.md) | Optimise for students coming back, not session length | Accepted |
| [0006](0006-per-student-data-only.md) | Learn from each student's own data only, with no pooling | Accepted |
| [0007](0007-remote-mcp-server-with-local-option.md) | Remote MCP server with sync by default, local server as an option | Superseded by 0062 |
| [0008](0008-architecture-map-loop-calendar.md) | Architecture: a living map, a select-evaluate-update loop, and an auto-planned calendar | Accepted |
| [0009](0009-map-prerequisite-web.md) | The Map is a prerequisite web of testable items | Accepted |
| [0010](0010-student-model-irt.md) | Student model: item response theory per item, with FSRS for forgetting | Accepted |
| [0011](0011-uncertainty-tracking.md) | Track uncertainty: store a mean and an uncertainty per ability | Proposed |
| [0012](0012-placement-diagnostic.md) | Start with a short adaptive placement diagnostic | Accepted |
| [0110](0110-placement-evidence.md) | Evaluate placement against immediate study | Accepted |
| [0013](0013-imported-context-weak-prior.md) | Imported chat history is a weak prior, not evidence of mastery | Accepted |
| [0014](0014-confidence-signals.md) | Read confidence from correctness and response time, not a self-report question | Accepted |
| [0015](0015-optional-guessing-toggle.md) | Optional one-tap "I'm guessing" toggle | Proposed |
| [0086](0086-rapid-guess.md) | Test rapid guesses against the learner’s earlier pace | Accepted |
| [0016](0016-extraction-on-students-own-model.md) | Extraction runs on the student's own model, never at our cost | Accepted |
| [0017](0017-inferred-links-default-stated-links-boosted.md) | Prerequisite links are inferred by default; links the lecturer states get a boost | Accepted |
| [0018](0018-merge-cautiously.md) | Merge items cautiously | Accepted |
| [0113](0113-merge-evidence.md) | Keep identity decisions separate from error costs | Proposed |
| [0019](0019-similar-to-edges.md) | "Similar to" edges, and merging later when items behave as one | Rejected for v1 |
| [0020](0020-no-student-map-editing.md) | Students do not edit the map | Accepted |
| [0021](0021-item-weight-sources-year-aware.md) | Item weights come from ranked sources and are year-aware | Accepted |
| [0022](0022-item-weight-formula.md) | Item weight formula | Superseded by [0059](0059-topic-weights-bayesian-update.md) |
| [0023](0023-find-missing-syllabus-online.md) | Find a missing syllabus online, with the student's confirmation | Accepted |
| [0102](0102-syllabus-search.md) | Let the platform supply syllabus search results | Proposed (pending human review) |
| [0024](0024-local-background-propagation.md) | Answers update nearby items only, in the background | Accepted |
| [0025](0025-propagation-decay-by-hops.md) | Propagation fades over 1 to 2 hops | Accepted |
| [0026](0026-embeddings-shortlist-then-llm-judge.md) | Embeddings shortlist candidates; the LLM judges | Proposed |
| [0027](0027-generate-questions-from-chosen-items.md) | Generate questions from chosen items, so their tags are known | Accepted |
| [0106](0106-format-eligibility.md) | Check whether a format preserves the chosen skill before scoring it | Proposed |
| [0080](0080-question-spec.md) | Share a versioned question specification | Accepted |
| [0092](0092-chat-request-id.md) | Identify retried chat requests within one learner’s history | Proposed (pending human review) |
| [0028](0028-search-for-missing-past-papers.md) | Search for missing past papers, with safeguards | Proposed |
| [0029](0029-iterate-from-thin-loop.md) | Build by iterating from a thin end-to-end loop | Accepted |
| [0030](0030-marks-at-stake.md) | Marks at stake: chance of appearing × marks, with a floor for every syllabus item | Accepted; superseded in part by [0059](0059-topic-weights-bayesian-update.md) |
| [0031](0031-rich-formats.md) | Rich formats beyond plain text | Accepted |
| [0107](0107-expression-input.md) | Keep expression input separate from marking | Accepted |
| [0032](0032-heavy-formats-prepared-ahead.md) | Heavy formats are prepared in the background, ahead of time | Accepted |
| [0033](0033-onboarding-lesson-richness.md) | Onboarding asks how rich lessons should be | Accepted |
| [0132](0132-minimal-first-run.md) | End the first run when the learner drops their material | Accepted |
| [0133](0133-marked-practice.md) | Offer voluntary practice on saved course material | Proposed (pending human review) |
| [0142](0142-marked-practice-uses-the-selector.md) | Marked practice picks items with the exam selector | Proposed (pending human review) |
| [0143](0143-chat-study-one-call-per-question.md) | The chat study loop takes one tool call per question | Proposed (pending human review) |
| [0144](0144-build-the-course-in-chat-by-replay.md) | Build the course in chat by replaying extraction with stored replies | Proposed (pending human review) |
| [0145](0145-import-past-marked-answers.md) | Import past marked answers as completed practice turns | Proposed (pending human review) |
| [0146](0146-several-courses-in-chat.md) | Keep several courses in the chat app, one record each | Proposed (pending human review) |
| [0147](0147-placement-in-chat-and-untaught-turns.md) | Run the placement test in chat, and replay untaught turns as evidence only | Proposed (pending human review) |
| [0150](0150-browser-dictation.md) | Use the browser's built-in speech recognition for dictation | Proposed (pending human review) |
| [0148](0148-refuse-lower-migration-versions.md) | Refuse a new migration numbered below a recorded version | Accepted |
| [0149](0149-learner-deletion-overwrites-in-place.md) | Deleting a learner overwrites their rows in place | Accepted |
| [0151](0151-guess-missing-paper-tags.md) | Guess a missing past-paper tag and ask the student to check it | Proposed (pending human review) |
| [0152](0152-keep-off-syllabus-paper-parts.md) | Keep exam parts that match no topic and flag them as likely off syllabus | Proposed (pending human review) |
| [0153](0153-keep-lecture-section-gaps.md) | Keep lecture sections with no items and flag them for review | Proposed (pending human review) |
| [0154](0154-course-copy-in-database.md) | Copy each built course into the database under its name | Proposed (pending human review) |
| [0155](0155-rebuild-memory-and-ability-from-stored-answers.md) | Rebuild item memory and ability from stored answers on each pick | Proposed (pending human review) |
| [0156](0156-retire-ask-question-in-chat.md) | Retire ask_question and record_answer; study_next is the one way to study in chat | Proposed (pending human review) |
| [0157](0157-stretch-question-source-tiers.md) | Offer stretch questions by source tier, behind a mastery label | Proposed (pending human review) |
| [0158](0158-default-model-and-quality-gated-list.md) | With an API key, preselect one model and list only models that passed a quality bar | Proposed |
| [0159](0159-diagnose-the-faulty-step-only.md) | Diagnose precisely and target only the faulty step, never the whole question | Proposed (pending human review) |
| [0160](0160-explain-is-the-only-extra-action.md) | Explain is the one extra action, and moving on from it is the skip | Proposed (pending human review) |
| [0161](0161-build-the-course-in-chat-in-one-go.md) | Build the course in chat in one go: one recipe, one save | Proposed (pending human review) |
| [0162](0162-study-in-the-side-panel.md) | Study in the MCP Apps side panel, and keep the chat for setup | Proposed |
| [0163](0163-several-courses-in-the-web-app.md) | Choose between several courses in the web app | Proposed |
| [0164](0164-light-by-default-with-a-theme-choice.md) | Light paper by default, with a theme choice | Proposed |
| [0165](0165-keyboard-shortcuts.md) | Keyboard shortcuts in the web and desktop apps | Proposed |
| [0166](0166-course-music-and-its-switch.md) | Loop the course music seamlessly and show its switch on opening | Proposed |
| [0167](0167-course-progress-page.md) | Show progress through a course by what has been tested | Proposed |
| [0168](0168-vary-repeated-questions.md) | Ask something new when practice returns to a topic | Proposed |
| [0169](0169-exam-question-mode.md) | Sit original exam questions laid out like the course's papers | Proposed |
| [0170](0170-carry-focus-through-a-session.md) | Carry focus through a study session and count time away as rest | Proposed |
| [0136](0136-simulated-item-skips.md) | Separate a simulated pass from a wrong answer | Accepted |
| [0137](0137-selector-controls.md) | Flag changes in matched simulator outcomes for review | Accepted |
| [0109](0109-skipped-lesson-richness.md) | Use Quick when the learner skips the lesson choice | Proposed (pending human review) |
| [0135](0135-attempt-consistency.md) | Keep study marks consistent with the answered rubric | Accepted |
| [0034](0034-widgets-before-video.md) | Interactive widgets first, then video | Proposed |
| [0035](0035-expensive-formats-where-worth-it.md) | Use expensive formats only where they are worth it | Proposed |
| [0036](0036-target-platforms.md) | Target Claude and ChatGPT; Gemini only through the standalone app | Accepted |
| [0037](0037-runtime-model-bursts.md) | Runtime model: the app runs continuously, the AI works in bursts | Proposed |
| [0038](0038-untested-items-stay-uncertain.md) | Untested items stay uncertain until they are asked about | Accepted |
| [0039](0039-per-item-marking.md) | Mark each item within an answer separately | Accepted |
| [0040](0040-show-share-of-items-tested.md) | Show the share of items actually tested | Proposed |
| [0099](0099-numerical-criteria.md) | Specify numerical credit, precision and units per rubric part | Accepted |
| [0041](0041-multi-item-to-confirm-single-to-diagnose.md) | Multi-item questions to confirm, single-item questions to diagnose | Proposed |
| [0042](0042-misconception-distractors.md) | Design each multiple-choice distractor around a misconception | Proposed |
| [0043](0043-scale-updates-by-marking-confidence.md) | Scale each update by how confident the marking is | Accepted |
| [0044](0044-reserve-past-papers-use-isomorphs.md) | Reserve past papers for timed practice; drill with isomorphs | Accepted |
| [0045](0045-exam-date-optional.md) | The exam date is optional | Accepted |
| [0046](0046-no-exam-date-long-term-retention.md) | Without an exam date, find a rough one, or maximise average recall over a rolling window | Accepted |
| [0112](0112-exam-windows.md) | Compare approximate dates without revealing the exam day | Accepted |
| [0047](0047-tunables-file-and-mcp-tool.md) | Tunables live in one file, adjustable through an MCP tool | Accepted |
| [0048](0048-tunables-guardrails.md) | Guardrails for changing tunables | Proposed |
| [0049](0049-typescript-monorepo-shared-core.md) | One TypeScript core with a web front end and an MCP front end | Proposed |
| [0050](0050-extraction-pipeline.md) | How extraction turns a folder of course files into the map | Accepted |
| [0111](0111-extraction-sampling.md) | Count missed links outside extraction results | Accepted |
| [0085](0085-initial-upload.md) | Save the first completed course from a local web upload | Accepted |
| [0051](0051-score-by-change-in-exam-day-marks.md) | Score each question by the change it makes to exam-day marks | Accepted (first version, pending simulator validation) |
| [0087](0087-memory-onset.md) | Compare when to start an item memory | Accepted |
| [0052](0052-prerequisites-carry-value.md) | Prerequisites carry value in the score, not a hard gate | Accepted (first version, pending simulator validation) |
| [0053](0053-pick-by-sampling-uncertainty.md) | Pick by sampling from uncertainty (Thompson sampling) | Accepted (first version, pending simulator validation) |
| [0054](0054-worth-of-a-minute-and-stop-rule.md) | Study as long as you can; plan from expected study time; suggest stopping when questions fall below the worth of a minute | Accepted (first version, pending simulator validation) |
| [0055](0055-simulate-before-shipping-selection-rules.md) | Test selection rules on simulated students before shipping them | Accepted |
| [0056](0056-several-exams-add-up.md) | With several exams, expected marks add up across them | Accepted |
| [0057](0057-cold-start-average-wide-uncertainty.md) | Start every student at average, with wide uncertainty | Accepted |
| [0058](0058-expected-time-per-question.md) | Expected time per question: format baseline, scaled by difficulty and the student's own speed | Accepted (first version, pending simulator validation) |
| [0059](0059-topic-weights-bayesian-update.md) | Topic weights: a syllabus prior updated by past papers | Proposed |
| [0060](0060-detect-fatigue-from-own-baseline.md) | A per-student focus model that detects fatigue and paces sessions with breaks | Accepted (first version, pending simulator validation) |
| [0061](0061-student-sign-in.md) | On the official hosted server, students sign in with their own Vanilla account, not their AI provider's identity | Accepted, on hold |
| [0062](0062-local-by-default-hosted-option.md) | Run locally by default; a hosted server for clients that can't reach a local one | Accepted, partly superseded by 0068 |
| [0063](0063-official-hosted-server-funding.md) | The official hosted server is free in v1, with per-user cost caps; payment comes later | Proposed, on hold |
| [0064](0064-share-everything-thin-platform-adapters.md) | The standalone app and the MCP app share everything except thin platform adapters | Accepted |
| [0104](0104-shared-maths.md) | Typeset shared LaTeX with native MathML | Accepted |
| [0100](0100-light-theme.md) | Share the light theme as a local stylesheet | Proposed (pending human review) |
| [0108](0108-ink-transitions.md) | Keep ink transitions optional | Accepted |
| [0065](0065-teaching-and-switching-cost-time.md) | Expected time counts teaching, re-teaching and switching topic, so related questions chain | Accepted (first version, pending simulator validation) |
| [0105](0105-fading-schedule.md) | Test when to fade worked solution steps within a lesson | Accepted |
| [0066](0066-prior-learning-gain-per-format.md) | Learning gain for each question and teaching format depends on the student's current ability, with research-based starting values | Accepted (first version, pending simulator validation) |
| [0114](0114-programming-assessment.md) | Defer executable programming answers | Proposed |
| [0067](0067-model-quality-cost-picker.md) | In chat, use the chat's model; with an API key, the student picks a quality and cost tier | Accepted |
| [0068](0068-local-and-self-hosted-only-for-now.md) | Local and self-hosted only for now; no official hosted server until there is demand | Accepted |
| [0120](0120-vanilla-installation-compatibility.md) | Keep existing installations working under the Vanilla name | Proposed (pending human review) |
| [0069](0069-sqlite-store-portable-to-postgres.md) | Store everything in one SQLite file, with conventions that port cleanly to Postgres | Accepted |
| [0070](0070-node-sqlite-library.md) | Use Node's built-in node:sqlite for the store | Proposed |
| [0088](0088-initial-sqlite-map.md) | Store a first course map with stable item keys | Proposed (pending human review) |
| [0071](0071-ability-update-moment-matching.md) | Update ability by exact Bayes, kept as a mean and an uncertainty | Proposed |
| [0093](0093-question-irt-inputs.md) | Read question difficulty and options with attempts | Accepted |
| [0072](0072-selector-v1-working-choices.md) | Working choices in the first selector code | Proposed |
| [0073](0073-local-embedding-model.md) | Embed items with a small local model, not an API | Accepted |
| [0074](0074-marking-result.md) | Validate marking results against the rubric in [ADR-0039](0039-per-item-marking.md) | Accepted |
| [0115](0115-expression-equivalence.md) | Require domain evidence before accepting equivalent expressions | Accepted |
| [0129](0129-equivalence-confidence.md) | Separate expression verdicts from confidence in a mark | Accepted |
| [0130](0130-dark-theme.md) | Follow the system preference for dark paper | Accepted |
| [0084](0084-choice-marking.md) | Mark a choice only when the key identifies the item score | Accepted |
| [0117](0117-generated-tests.md) | Separate generated test evidence from awarded credit | Proposed (pending human review) |
| [0075](0075-desktop-shell.md) | Prototype the standalone desktop app with Electron under [ADR-0064](0064-share-everything-thin-platform-adapters.md) | Accepted |
| [0076](0076-attempt-ownership.md) | Check learner ownership when storing attempts | Accepted |
| [0077](0077-fsrs-review-grades.md) | Test binary FSRS grades for marked reviews | Accepted |
| [0116](0116-contested-marks.md) | Test blind review of contested rubric parts | Accepted |
| [0078](0078-shared-status-summary.md) | Start the shared UI package with a text summary | Proposed (pending human review) |
| [0079](0079-evaluate-question-difficulty.md) | Test a learner-specific correction to generated question difficulty | Accepted |
| [0081](0081-stated-link-evidence.md) | Cite the target passage for stated prerequisites | Accepted |
| [0083](0083-sqlite-contention.md) | Bound SQLite lock waits and check each pending version under the write lock | Accepted |
| [0097](0097-explain-missed-parts.md) | Explain missed rubric parts after marking | Accepted |
| [0101](0101-simulator-intervals.md) | Compare selector rules with paired intervals over complete paper rotations | Accepted |
| [0103](0103-text-lesson.md) | Draft a text lesson and its worded check together | Accepted |
| [0118](0118-lesson-prose.md) | Check decoded prose in generated text lessons | Accepted |
| [0121](0121-assistance.md) | Separate requests for help from demonstrated recall | Proposed (pending human review) |
| [0122](0122-section-gap-coverage.md) | Refuse courses with section gaps and name the gaps, without storing coverage state yet | Superseded by [0153](0153-keep-lecture-section-gaps.md) |
| [0124](0124-content-cache-key.md) | Key the content cache by items, format, origin and a generator digest | Accepted |
| [0125](0125-mcp-llm-seam.md) | Split LLM steps into prompt and parse so the MCP app never awaits the model | Proposed (pending human review) |
| [0126](0126-self-hosted-access-keys.md) | One private access key per student on a self-hosted server | Proposed (pending human review) |
| [0128](0128-score-after-lesson.md) | Score the first answer after a lesson at the taught ability | Proposed (pending human review) |
| [0131](0131-question-review.md) | Review generated questions before display and record rejected drafts | Accepted |
| [0141](0141-scan-evidence.md) | Preserve the origin of scanned page evidence | Accepted |
| [0089](0089-chat-event-order.md) | Order chat history by stored position | Proposed (pending human review) |

## Statuses

- **Proposed:** suggested, not yet agreed. Fine to discuss; don't build on it as settled.
- **Accepted:** agreed. Build on it.
- **Superseded:** replaced by a later ADR, which is linked. Kept so the history stays readable.
- **Rejected:** considered and turned down.

## Adding or changing a decision

1. Copy [0000-template.md](0000-template.md) to the next number, for example `0070-short-title.md`.
2. Fill it in. Keep it to about one screen. Cite sources with a DOI or link, and mark anything you couldn't check as **unverified**.
3. If it sets or changes a value, add or update the row in the [parameter register](../parameters.md).
4. If it replaces an earlier ADR, set the old ADR's status to "Superseded by" with a link. Don't edit the old decision itself.
5. Add a row to the index above and, if it changes the story, a sentence to "The story so far".
6. Do all of this **in the same PR** as the change it describes.

## Challenging a decision

Anyone can question an accepted decision. Open an issue with the **Decision review** form, link the ADR, and say what's changed or what we may have got wrong. If the review is accepted, the outcome is a new ADR that supersedes the old one.
