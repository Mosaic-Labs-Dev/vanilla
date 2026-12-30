// Exam question mode (ADR-0169). The host supplies the data and sends requests;
// course and model text is inserted as text, apart from the host's own maths.

const MINUTE = 60_000;
const marksText = (value) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(value);
const count = (n, one, many = one + "s") => `${marksText(n)} ${n === 1 ? one : many}`;
const clock = (ms) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** Mounts the mode in `root`. Returns a function that stops its clock. */
export function mountExam(root, host) {
  const doc = root.ownerDocument;
  const view = doc.defaultView;
  let timer;

  function element(tag, className, text) {
    const node = doc.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }
  function button(label, onClick, key) {
    const node = element("button", "", label);
    node.type = "button";
    if (key) node.dataset.key = key;
    node.addEventListener("click", onClick);
    return node;
  }
  /** Text from the host: plain strings, `{ maths }` as its own markup, and code. */
  function prose(parts) {
    const node = element("div", "exam-text");
    node.append(
      ...parts.map((part) => {
        if (typeof part === "string") return part;
        if ("code" in part) {
          const block = element("pre");
          block.append(element("code", "", part.code));
          return block;
        }
        if ("inlineCode" in part) return element("code", "", part.inlineCode);
        const fragment = doc.createElement("template");
        fragment.innerHTML = part.maths;
        return fragment.content;
      }),
    );
    return node;
  }
  function show(...nodes) {
    view.clearInterval(timer);
    root.replaceChildren(...nodes);
  }
  function waiting(text) {
    const node = element("p", "", text);
    node.setAttribute("role", "status");
    show(node);
  }
  function failed(error, message, retry) {
    const node = element(
      "p",
      "",
      error.changed ? "This course or question changed. Reopen this page. " : message,
    );
    node.setAttribute("role", "alert");
    if (error.changed) show(node);
    else show(node, button("Try again", retry));
  }

  async function open() {
    waiting("Loading…");
    try {
      const overview = await host.overview();
      if (overview.sitting?.handedIn) unmarked(overview.sitting);
      else if (overview.sitting) sit(overview.sitting);
      else intro(overview);
    } catch (error) {
      failed(error, "Couldn’t open exam questions. ", open);
    }
  }

  function intro({ available, timeLimit, earlier }) {
    if (!available) {
      show(
        element(
          "p",
          "",
          "Exam questions follow the layout of your past papers. Add a past paper with printed marks to this course to use them.",
        ),
      );
      return;
    }
    const form = element("form");
    const label = element("label", "", "Time limit in minutes (optional) ");
    const limit = element("input");
    limit.type = "number";
    limit.min = "0.1";
    limit.step = "any";
    limit.dataset.key = "l";
    limit.dataset.keyLabel = "Set a time limit";
    const per = element("select");
    per.setAttribute("aria-label", "What the time limit covers");
    for (const [value, text] of [
      ["question", "for the question"],
      ["mark", "per mark"],
    ]) {
      const option = element("option", "", text);
      option.value = value;
      per.append(option);
    }
    if (timeLimit !== null) limit.value = String(timeLimit.perMark ?? timeLimit);
    if (timeLimit?.perMark) per.value = "mark";
    // 36 minutes for a question must not turn into 36 minutes per mark.
    per.addEventListener("change", () => {
      limit.value = "";
      limit.focus();
    });
    label.append(limit);
    const start = element("button", "", "Start");
    start.type = "submit";
    start.dataset.key = "s";
    form.append(label, per, start);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const minutes = Number(limit.value);
      void begin(!limit.value ? null : per.value === "mark" ? { perMark: minutes } : minutes);
    });
    show(
      element(
        "p",
        "",
        "A new question in several parts, with marks laid out as in your past papers. The clock starts when the question appears, and you see your marks after you hand in. Your real papers stay unseen.",
      ),
      form,
      element(
        "p",
        "exam-quiet",
        "Your model writes and marks the question. It receives course excerpts, your earlier exam questions and your answers. Charges may apply.",
      ),
    );
    if (earlier.length) {
      const list = element("ul");
      for (const { token, finishedAt, awarded, marks, minutes } of [...earlier].reverse()) {
        const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
          new Date(finishedAt),
        );
        const item = element("li");
        item.append(
          button(
            `${day}: ${marksText(awarded)} of ${count(marks, "mark")} in ${count(Math.round(minutes), "minute")}`,
            () => reopen(token),
          ),
        );
        list.append(item);
      }
      root.append(element("h2", "", "Earlier questions"), list);
    }
  }

  async function begin(timeLimit) {
    waiting("Writing your question… This can take a minute.");
    try {
      sit(await host.start(timeLimit));
    } catch (error) {
      failed(error, "Couldn’t write a question. ", open);
    }
  }

  /** Saves one at a time, then once more if something was typed meanwhile. */
  function saver(send, done, failedToSave) {
    let running;
    let again = false;
    async function run() {
      try {
        do {
          again = false;
          await send();
        } while (again);
        done();
      } catch {
        failedToSave();
      } finally {
        running = undefined;
      }
    }
    return {
      save() {
        if (running) again = true;
        else running = run();
      },
      settled: () => running,
    };
  }

  /** One part to answer: its title, the question and a box. */
  function answerPart(part, i, save) {
    const section = element("section", "exam-part");
    const title = element("h2", "", `${part.label} `);
    title.id = `exam-part-${i}`;
    title.append(element("span", "exam-quiet", count(part.marks, "mark")));
    const field = element("textarea");
    field.value = part.answer;
    field.rows = part.marks;
    field.spellcheck = false;
    field.setAttribute("aria-labelledby", title.id);
    field.addEventListener("input", save);
    if (i === 0) {
      field.dataset.key = "a";
      field.dataset.keyLabel = "Go to your first answer";
    }
    section.append(title, prose(part.prompt), field);
    return { section, field };
  }

  function sit(exam) {
    const opened = view.performance.now();
    const time = element("p", "exam-clock");
    time.setAttribute("role", "timer");
    const notice = element("p", "exam-quiet");
    notice.setAttribute("role", "status");
    const limit =
      exam.timeLimitMinutes === null ? null : Math.round(exam.timeLimitMinutes * MINUTE);
    function tick() {
      const spent = exam.elapsedMs + view.performance.now() - opened;
      time.textContent = clock(spent) + (limit === null ? "" : ` of ${clock(limit)}`);
      if (limit !== null && spent >= limit && !notice.dataset.over) {
        notice.dataset.over = "true";
        notice.textContent = "Time’s up. Hand in now, or finish your answer first.";
      }
    }

    const { save } = saver(
      () => host.save(exam.token, answers()),
      () => {
        if (!notice.dataset.over) notice.textContent = "";
      },
      () => {
        notice.textContent = "Your latest answer isn’t saved yet. Keep this page open.";
        delete notice.dataset.over;
      },
    );
    const parts = exam.parts.map((part, i) => answerPart(part, i, save));
    const fields = parts.map((part) => part.field);
    const answers = () => fields.map((field) => field.value);

    const actions = element("p", "exam-actions");
    actions.append(
      button(
        "Hand in",
        () => {
          const blank = exam.parts.filter((_, i) => !fields[i].value.trim());
          const names = blank.map((part) => part.label).join(", ");
          if (
            blank.length &&
            !view.confirm(`Left blank: ${names}. Hand in anyway? This mark is final.`)
          )
            return;
          void handIn(exam.token, answers());
        },
        "h",
      ),
      button("Give up this question", async () => {
        if (!view.confirm("Give up this question? It won’t be marked and you can’t return to it."))
          return;
        try {
          await host.giveUp(exam.token);
          await open();
        } catch (error) {
          failed(error, "Couldn’t give up the question. ", open);
        }
      }),
    );
    show(time, prose(exam.stem), ...parts.map((part) => part.section), notice, actions);
    tick();
    timer = view.setInterval(tick, 1000);
    fields[0].focus({ preventScroll: true });
  }

  /** Handed in, but a marking call failed. The answers are safe and fixed. */
  function unmarked(exam) {
    show(
      element("p", "", "Your answers are handed in, but some parts aren’t marked yet."),
      button("Finish marking", () =>
        handIn(
          exam.token,
          exam.parts.map((part) => part.answer),
        ),
      ),
    );
  }

  async function handIn(token, answers) {
    waiting("Marking your answers…");
    try {
      result(await host.handIn(token, answers));
    } catch (error) {
      // Opening again shows what was kept: the sitting, or the parts left to mark.
      failed(error, "Couldn’t finish marking. Your answers are saved. ", open);
    }
  }

  async function reopen(token) {
    waiting("Loading…");
    try {
      const exam = await host.result(token);
      if (exam.parts.every((part) => part.marked)) result(exam);
      else revise(exam);
    } catch (error) {
      failed(error, "Couldn’t open this question. ", () => reopen(token));
    }
  }

  /** What was said about one part, by topic. */
  function comments(part) {
    return part.topics.flatMap((topic) => {
      const answer = element("details");
      answer.append(element("summary", "", "What earns the marks"), prose(topic.criteria));
      return [
        element(
          "h3",
          "",
          part.marked
            ? `${topic.topic}: ${marksText(topic.awarded)} of ${marksText(topic.marks)}`
            : `${topic.topic}: ${count(topic.marks, "mark")}`,
        ),
        ...(topic.feedback ? [prose(topic.feedback)] : []),
        answer,
      ];
    });
  }

  /** Change the answers to a finished question. The comments start closed, to try from memory. */
  function revise(exam) {
    const notice = element("p", "exam-quiet");
    notice.setAttribute("role", "status");
    let edited = false;
    const saving = saver(
      () => host.saveRetry(exam.token, answers()),
      () => (notice.textContent = ""),
      () => (notice.textContent = "Your latest change isn’t saved yet. Keep this page open."),
    );
    const parts = exam.parts.map((part, i) => {
      const { section, field } = answerPart(part, i, () => {
        edited = true;
        saving.save();
      });
      const help = element("details");
      help.append(
        element(
          "summary",
          "",
          part.marked
            ? `Last mark: ${marksText(part.awarded)} of ${marksText(part.marks)}. Show comments`
            : "Not marked yet. Show what earns the marks",
        ),
        ...comments(part),
      );
      section.append(help);
      return { section, field };
    });
    const answers = () => parts.map((part) => part.field.value);
    async function mark() {
      const given = answers();
      if (!edited && exam.parts.every((part) => part.marked)) {
        notice.textContent = "Change an answer first.";
        return;
      }
      waiting("Marking your changes…");
      try {
        await saving.settled();
        result(await host.markRetry(exam.token, given));
      } catch (error) {
        failed(error, "Couldn’t finish marking. ", () =>
          revise({
            ...exam,
            parts: exam.parts.map((part, i) => ({
              ...part,
              answer: given[i],
              marked: part.marked && part.answer === given[i],
            })),
          }),
        );
      }
    }
    const actions = element("p", "exam-actions");
    actions.append(button("Mark my changes", mark, "h"), button("Back to all questions", open));
    show(
      element(
        "p",
        "",
        "Change any answer, then have the changed parts marked again. Your first mark stays, and this doesn’t affect your progress.",
      ),
      prose(exam.stem),
      ...parts.map((part) => part.section),
      notice,
      actions,
    );
    parts[0].field.focus({ preventScroll: true });
  }

  function result(exam) {
    const headline = element("p", "exam-headline");
    headline.tabIndex = -1;
    headline.append(
      element("strong", "", marksText(exam.awarded)),
      ` of ${count(exam.marks, "mark")}`,
    );
    const limit = exam.timeLimitMinutes;
    const time =
      (exam.firstAwarded === null
        ? ""
        : `Your first mark was ${marksText(exam.firstAwarded)} of ${marksText(exam.marks)}. `) +
      `You took ${count(Math.round(exam.minutes), "minute")}` +
      (limit === null ? "." : `, with a limit of ${marksText(limit)}.`);
    const parts = exam.parts.map((part) => {
      const section = element("section", "exam-part");
      const question = element("details");
      question.append(element("summary", "", "Question"), prose(part.prompt));
      section.append(
        element("h2", "", `${part.label} ${marksText(part.awarded)} of ${marksText(part.marks)}`),
        question,
        element("h3", "", "Your answer"),
        part.answer.trim()
          ? element("pre", "exam-answer", part.answer)
          : element("p", "exam-quiet", "Left blank"),
      );
      if (part.first) {
        const first = element("details");
        first.append(
          element("summary", "", `Your first answer: ${marksText(part.first.awarded)}`),
          part.first.answer.trim()
            ? element("pre", "exam-answer", part.first.answer)
            : element("p", "exam-quiet", "Left blank"),
        );
        section.append(first);
      }
      section.append(...comments(part));
      return section;
    });
    const actions = element("p", "exam-actions");
    actions.append(
      button("Change my answers", () => revise(exam), "r"),
      button("Done", open, "s"),
    );
    const stem = element("details");
    stem.append(element("summary", "", "Introduction to the question"), prose(exam.stem));
    show(
      headline,
      element("p", "", time),
      element(
        "p",
        "exam-quiet",
        "Your model set and marked this, so treat the mark as an estimate and check it against the model answers.",
      ),
      stem,
      ...parts,
      actions,
    );
    headline.focus();
  }

  void open();
  return () => view.clearInterval(timer);
}
