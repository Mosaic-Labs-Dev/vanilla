/** How long the sound switch shows on its own (A38), in milliseconds. */
const SOUND_SHOWN_MS = 4000;

/** Host supplies local media and the request functions. No browser storage or model access. */
export function mountCourse(root, host) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  const get = (id) => root.querySelector("#" + id);
  const settings = get("settings");
  const practice = get("practice");
  const sound = get("sound");
  const note = get("note");
  const answer = get("answer");
  const question = get("question");
  const next = get("next");
  const message = get("message");
  const notice = get("notice");
  const skipPlacement = get("skip-placement");
  const explainButton = get("explain");
  const { audio } = host;
  const summary = settings.querySelector("summary");
  const events = new win.AbortController();
  const listen = (element, type, fn) =>
    element.addEventListener(type, fn, { signal: events.signal });
  let screen;
  // What had the focus before the menu opened, so closing it goes back there.
  let before;
  // One in-memory draft per mode. Switching never starts or repeats a request.
  const review = { mode: "load" };
  const marked = { mode: "consent", prompt: "Marked practice" };
  let current = review;
  let startedAt;
  let lastActive = 0;
  let stopSpeech;
  let timer;
  let soundTimer;

  function resize(field) {
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }
  function focus(element) {
    element.focus({ preventScroll: true });
  }
  function stopListening() {
    stopSpeech?.();
    notice.textContent = "";
  }
  function closeMenu() {
    settings.open = false;
    focus(before?.isConnected && !before.closest("[hidden]") ? before : summary);
  }
  function show(name) {
    stopListening();
    if (screen) screen.hidden = true;
    screen = get(name);
    screen.hidden = false;
    settings.hidden = name === "welcome";
    settings.open = false;
    win.scrollTo(0, 0);
  }
  function enter(event) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.repeat) return;
    event.preventDefault();
    if (event.target === get("intro")) {
      play(false);
      startUpload();
    } else if (event.target === answer) advance();
    else if (event.target === note) closeMenu();
  }

  for (const img of root.querySelectorAll("img")) {
    img.onerror = () => {
      const label = doc.createElement("span");
      label.textContent = img.alt;
      img.replaceWith(label);
    };
    img.src = host.logo;
  }

  // Dictation uses the browser's built-in speech recognition (ADR-0150). The
  // browser may send audio to its maker, which the student is told while it
  // listens. The button appears only where the API exists, and only a tap
  // starts listening. Keyboard input remains available throughout.
  const Speech = win.SpeechRecognition ?? win.webkitSpeechRecognition;
  for (const field of root.querySelectorAll("textarea")) {
    const mic = doc.createElement("button");
    mic.type = "button";
    mic.className = "mic";
    mic.innerHTML =
      '<svg aria-hidden="true" viewBox="0 0 24 24"><rect x="8.5" y="2" width="7" height="13" rx="3.5"/><path d="M5 10.5a7 7 0 0 0 14 0M12 17.5V22M9 22h6"/></svg>';
    mic.setAttribute("aria-label", "Dictate");
    mic.setAttribute("aria-pressed", "false");
    if (Speech) field.after(mic);
    listen(field, "keydown", enter);
    listen(field, "input", () => {
      stopListening();
      resize(field);
    });
    listen(mic, "click", () => {
      const wasActive = mic.getAttribute("aria-pressed") === "true";
      stopListening();
      if (wasActive || field.readOnly) return;
      const unavailable = () => {
        stopListening();
        notice.textContent = "Dictation stopped. Type instead.";
        focus(field);
      };
      try {
        const rec = new Speech();
        rec.lang = doc.documentElement.lang || "en";
        const end = () => {
          rec.onresult = rec.onend = rec.onerror = null;
          mic.setAttribute("aria-pressed", "false");
          stopSpeech = undefined;
          if (notice.textContent.startsWith("Listening")) notice.textContent = "";
          try {
            rec.abort();
          } catch {
            /* The browser may already have stopped. */
          }
        };
        stopSpeech = end;
        rec.onend = end;
        rec.onerror = unavailable;
        rec.onresult = (event) => {
          const words = event.results[0][0].transcript;
          field.setRangeText(words, field.selectionStart, field.selectionEnd, "end");
          end();
          resize(field);
          focus(field);
        };
        mic.setAttribute("aria-pressed", "true");
        notice.textContent =
          "Listening. Your browser's speech service may send audio to its maker.";
        rec.start();
      } catch {
        unavailable();
      }
    });
  }
  listen(win, "resize", () => {
    for (const field of root.querySelectorAll("textarea")) if (field.clientWidth) resize(field);
  });
  listen(win, "pagehide", stopListening);
  const progress = get("progress");
  const date = get("exam-date");
  const save = get("save-date");
  const status = get("progress-status");
  const topics = get("topics");
  async function refreshProgress(saving = false) {
    if (progress.hidden || save.disabled) return;
    save.disabled = date.disabled = true;
    status.textContent = saving ? "Saving…" : "Loading progress…";
    topics.replaceChildren();
    try {
      const result = await (saving ? host.setExamDate(date.value) : host.progress());
      if (events.signal.aborted) return;
      if (result.changed) {
        status.textContent = "Course changed. Reopen to continue.";
        return;
      }
      date.value = result.examDate ?? "";
      status.textContent =
        (saving ? "Exam date saved. " : "") +
        (result.topics.length ? "Estimated chance of a correct answer now" : "No topics yet.");
      const percent = new Intl.NumberFormat(undefined, { style: "percent" });
      for (const { topic, attempts, chanceNow } of result.topics) {
        const row = doc.createElement("li");
        row.textContent =
          topic +
          " · " +
          (attempts
            ? percent.format(chanceNow) +
              " (" +
              attempts +
              (attempts === 1 ? " attempt)" : " attempts)")
            : "Not attempted");
        topics.append(row);
      }
    } catch {
      status.textContent = saving
        ? "Couldn’t confirm the exam date. Try again."
        : "Couldn’t load progress. Reopen the menu to retry.";
    } finally {
      save.disabled = date.disabled = false;
    }
  }
  listen(progress, "submit", (event) => {
    event.preventDefault();
    refreshProgress(true);
  });
  listen(settings, "toggle", () => {
    stopListening();
    if (settings.open) {
      refreshProgress();
      resize(note);
      before = doc.activeElement === doc.body ? summary : doc.activeElement;
      focus(note);
    }
  });
  listen(summary, "click", (event) => {
    if (!settings.open) return;
    event.preventDefault();
    closeMenu();
  });
  function dismiss(event) {
    if (settings.open && !settings.contains(event.target) && !sound.contains(event.target))
      settings.open = false;
  }
  listen(doc, "pointerdown", dismiss);
  listen(doc, "focusin", dismiss);
  for (const part of [settings, sound])
    listen(part, "keydown", (event) => {
      if (settings.open && event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        closeMenu();
      }
    });

  function reflectSound() {
    sound.setAttribute("aria-checked", String(!audio.paused));
    sound.querySelector("span").textContent = audio.paused ? "Sound off" : "Sound on";
  }
  // Shows the switch without the menu: on opening, and when it is used.
  function showSound() {
    sound.classList.add("shown");
    win.clearTimeout(soundTimer);
    soundTimer = win.setTimeout(() => sound.classList.remove("shown"), SOUND_SHOWN_MS);
  }
  // Keep a deliberate mute across a return to the course in this tab.
  let wanted = host.soundEnabled?.() ?? true;
  async function play(explicit) {
    if (!wanted || !audio.paused) return;
    try {
      await audio.play();
      if (!wanted) audio.pause();
    } catch {
      if (explicit) notice.textContent = "Sound unavailable.";
    }
    reflectSound();
  }
  listen(audio, "play", reflectSound);
  listen(audio, "pause", reflectSound);
  listen(sound, "click", () => {
    notice.textContent = "";
    showSound();
    wanted = audio.paused;
    host.setSoundEnabled?.(wanted);
    if (wanted) play(true);
    else audio.pause();
  });
  // A pointer click may start the music. A shortcut clicks the same controls, but
  // using the keyboard shouldn't start it, apart from the sound switch itself.
  listen(root, "click", (event) => {
    if (!event.isTrusted) return;
    if (!sound.contains(event.target) && !event.target.closest(".mic")) play(false);
  });

  // A photo of working for marked practice (#705), when the host can mark one.
  // The photo is read only to send it with this answer; nothing keeps it.
  const photoTypes = ["image/jpeg", "image/png", "image/gif", "image/webp"];
  const photoButton = doc.createElement("button");
  photoButton.type = "button";
  photoButton.className = "mic photo";
  photoButton.innerHTML =
    '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 7h3l2-3h6l2 3h3v13H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z"/></svg>';
  photoButton.setAttribute("aria-label", "Answer with a photo of your working");
  const photoPicker = doc.createElement("input");
  photoPicker.type = "file";
  photoPicker.accept = photoTypes.join(",");
  photoPicker.hidden = true;
  photoPicker.tabIndex = -1;
  const photoStatus = doc.createElement("p");
  photoStatus.className = "quiet photo-status";
  photoStatus.hidden = true;
  const photoName = doc.createElement("span");
  const photoRemove = doc.createElement("button");
  photoRemove.type = "button";
  photoRemove.textContent = "Remove photo";
  photoStatus.append(photoName, " ", photoRemove);
  get("response").append(photoButton, photoPicker);
  get("response").after(photoStatus);
  function setPhoto(file) {
    marked.photo = file ?? undefined;
    photoPicker.value = "";
    render();
  }
  listen(photoButton, "click", () => {
    if (!answer.readOnly || marked.photo) photoPicker.click();
  });
  listen(photoPicker, "change", () => {
    const file = photoPicker.files?.[0];
    if (!file) return;
    if (!photoTypes.includes(file.type)) {
      message.textContent = "Choose a JPEG, PNG, GIF or WebP photo.";
      return;
    }
    answer.value = "";
    current.draft = "";
    setPhoto(file);
  });
  listen(photoRemove, "click", () => {
    setPhoto(undefined);
    focus(photoButton);
  });
  async function photoData(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000)
      binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { mediaType: file.type, data: win.btoa(binary) };
  }

  function startUpload() {
    get("intro").value = "";
    show("upload");
    focus(get("files"));
  }
  function display(element, text, parts) {
    if (!parts) {
      element.textContent = text;
      return;
    }
    element.replaceChildren(
      ...parts.map((part) => {
        if (typeof part === "string") return part;
        // Only renderMaths output comes from this trusted host slot. Surrounding
        // prose, filenames and the learner's own attempt are always text nodes.
        const fragment = doc.createElement("template");
        fragment.innerHTML = part.maths;
        return fragment.content;
      }),
    );
  }
  function showComparison(result) {
    const mark = get("mark-result");
    const verdict = get("verdict");
    const feedback = get("feedback");
    get("comparison").hidden = !result;
    mark.hidden = !result || current !== marked;
    for (const element of [get("attempt"), verdict, feedback, get("citation"), get("quote")]) {
      element.replaceChildren();
    }
    get("quote").closest("figure").hidden = current === marked && result?.score === 1;
    if (!result) return;
    get("attempt").textContent = current.answeredWithPhoto
      ? "Photo of your working"
      : current.draft;
    if (current === marked) {
      const correct = result.score === 1;
      verdict.classList.toggle("correct", correct);
      verdict.textContent = correct
        ? "✓ Correct"
        : result.score > 0
          ? "Partly correct"
          : "Incorrect";
      if (!correct) display(feedback, result.feedback, result.parts);
    }
    get("citation").textContent =
      result.fileName +
      " · " +
      (result.pages.length === 1 ? "p. " : "pp. ") +
      result.pages.join(", ");
    display(get("quote"), result.quote, current === marked ? result.quoteParts : result.parts);
  }

  function render() {
    const { mode, prompt, parts, result, draft, busy, changed, status } = current;
    const writing = mode === "write";
    win.scrollTo(0, 0);
    practice.textContent = current === marked ? "Ungraded self-check" : "Marked practice";
    display(question, prompt ?? "", parts);
    // The lesson is server-rendered by the shared lessonHtml, which escapes all
    // prose: only its own markup and renderMaths output reach this slot.
    const lesson = get("lesson");
    const lessonMarkup = writing || mode === "read" ? current.lesson : undefined;
    lesson.hidden = !lessonMarkup;
    if (lessonMarkup) {
      const fragment = doc.createElement("template");
      fragment.innerHTML = lessonMarkup;
      lesson.replaceChildren(fragment.content);
    } else lesson.replaceChildren();
    get("practice-consent").hidden = mode !== "consent";
    if (mode === "consent") question.setAttribute("aria-describedby", "practice-consent");
    else question.removeAttribute("aria-describedby");
    get("response").hidden = !writing;
    answer.value = draft ?? "";
    // Marking uses the photo alone, so typing waits until it is removed.
    const withPhoto = current === marked && !!marked.photo;
    answer.readOnly = !!busy || !!changed || withPhoto;
    photoButton.hidden = !(current === marked && writing && host.markPhoto);
    photoStatus.hidden = !(withPhoto && writing);
    photoName.textContent = withPhoto ? "Photo attached: " + marked.photo.name + "." : "";
    photoRemove.disabled = !!busy;
    showComparison(result);
    message.textContent = status ?? "";
    get("restart").hidden = !changed;
    // The opening placement check (ADR-0147) can be skipped while a check question waits.
    if (skipPlacement)
      skipPlacement.hidden = !(
        current === marked &&
        writing &&
        current.placement &&
        host.endPlacement
      );
    // The one extra action (ADR-0160): Explain, then Move on from the
    // explanation. Not during the placement check, which teaches nothing yet.
    if (explainButton) {
      explainButton.hidden = !(
        current === marked &&
        writing &&
        !current.placement &&
        !changed &&
        current.token &&
        host.explain &&
        host.moveOn
      );
      explainButton.textContent = current.explained ? "Move on" : "Explain";
      explainButton.disabled = !!busy;
    }
    next.hidden = !!changed || mode === "end";
    next.disabled = !!busy;
    next.textContent = mode === "review" ? "Review again" : "Next";
    if (writing) {
      resize(answer);
      if (current === marked && !answer.readOnly) startedAt = win.performance.now();
    }
    if (settings.open) return;
    // Read a new lesson first; the answer follows it in the tab order.
    if (writing && !changed && lessonMarkup && !answer.value) focus(lesson);
    else if (writing && !changed) focus(answer);
    else if (result && !changed) get(current === marked ? "mark-result" : "quote").focus();
    else focus(question);
  }

  function finish(text) {
    current.mode = "end";
    current.prompt = text;
    render();
  }

  // The longest quiet stretch with a question open: a long one is time away.
  // Not sent with a photo: working on paper is quiet too.
  function noteActivity() {
    const now = win.performance.now();
    if (startedAt !== undefined)
      marked.idle = Math.max(marked.idle ?? 0, now - Math.max(lastActive, startedAt));
    lastActive = now;
  }
  for (const type of ["keydown", "input", "pointerdown", "pointermove", "wheel"])
    listen(doc, type, noteActivity);

  // Count time with the marked question open, excluding other modes and provider waits.
  function saveDraft() {
    if (current.mode !== "write") return;
    noteActivity();
    current.draft = answer.value;
    if (startedAt !== undefined) {
      marked.elapsed += win.performance.now() - startedAt;
      startedAt = undefined;
    }
  }
  listen(practice, "click", () => {
    if (practice.hidden) return;
    stopListening();
    saveDraft();
    settings.open = false;
    current = current === review ? marked : review;
    render();
  });

  async function advance() {
    const session = current;
    const opening = session.mode === "load";
    if (session.busy || session.changed || session.mode === "end") return;
    stopListening();
    const submitting = session.mode === "write";
    const photo = session === marked && submitting ? session.photo : undefined;
    if (submitting && !photo && !answer.value.trim()) {
      message.textContent = "Try an answer first.";
      focus(answer);
      return;
    }
    saveDraft();
    session.busy = true;
    next.disabled = true;
    answer.readOnly = true;
    const grading = session === marked;
    session.status = grading
      ? submitting
        ? "Marking your answer…"
        : "Preparing a question…"
      : submitting
        ? "Opening the passage…"
        : "Opening your course…";
    message.textContent = session.status;
    try {
      const { token, draft } = session;
      let result;
      if (grading && submitting) {
        // Repeating the same submission after a lost reply preserves its original timing.
        const sent = photo ? photo : draft;
        if (session.submitted?.answer !== sent) {
          session.submitted = { answer: sent, elapsed: session.elapsed, idle: session.idle ?? 0 };
        }
        result = photo
          ? await host.markPhoto(token, await photoData(photo), session.submitted.elapsed)
          : await host.mark(token, draft, session.submitted.elapsed, session.submitted.idle);
      } else if (grading) {
        // Time on feedback (B18): from the mark first shown until the learner continues.
        if (session.feedbackShownAt !== undefined && token && host.feedbackTime) {
          const feedbackTimeMs = win.performance.now() - session.feedbackShownAt;
          session.feedbackShownAt = undefined;
          await host.feedbackTime(token, feedbackTimeMs).catch(() => undefined);
        }
        // Keeping going after a stop suggestion means it isn't made again for the same reason.
        result = await host.practice(!!session.carryOn);
        session.carryOn = false;
      } else {
        result = await (submitting ? host.compare(token, draft) : host.next(token));
      }
      if (events.signal.aborted) return;
      session.status = "";
      if (result.changed) {
        session.changed = true;
        session.status = submitting
          ? "Course changed. Copy your answer before reopening."
          : "Course changed. Reopen to continue.";
      } else if (submitting && result.unsupported) {
        // Nothing was marked or saved: keep the question open for a typed answer.
        session.photo = undefined;
        session.submitted = undefined;
        session.status = result.unsupported;
      } else if (submitting) {
        // Set once when the mark arrives; re-rendering doesn't restart it.
        if (grading) session.feedbackShownAt = win.performance.now();
        session.result = result;
        session.answeredWithPhoto = !!photo;
        session.photo = undefined;
        session.mode = "read";
        // The session stop rule (ADR-0054): a suggestion only; Next keeps going.
        if (grading && result.stopSuggestion?.message) {
          session.status = result.stopSuggestion.message + " Next keeps going.";
          session.carryOn = true;
        }
      } else if (result.done) {
        session.mode = !grading && token ? "review" : "end";
        session.prompt = grading
          ? "No more marked questions available."
          : token
            ? "That’s the last example."
            : "No examples with a source passage yet.";
        session.parts =
          session.lesson =
          session.token =
          session.draft =
          session.photo =
          session.answeredWithPhoto =
          session.result =
          session.submitted =
            undefined;
      } else {
        session.mode = "write";
        session.prompt = result.prompt;
        session.parts = result.parts;
        session.lesson = typeof result.lesson === "string" ? result.lesson : undefined;
        session.token = result.token;
        session.draft = "";
        session.photo = undefined;
        session.answeredWithPhoto = false;
        session.result = undefined;
        session.submitted = undefined;
        session.elapsed = 0;
        session.idle = 0;
        session.explained = false;
        session.placement = grading && result.placement === true;
        session.status = session.placement
          ? "Quick check: answer what you already know. Nothing is taught yet."
          : grading
            ? "Marked practice"
            : "Ungraded self-check";
      }
    } catch {
      session.status = grading
        ? submitting
          ? "Couldn’t confirm your mark. Try again."
          : "Couldn’t prepare a question. Try again."
        : "Couldn’t open the course. Try again.";
    } finally {
      session.busy = false;
      if (!events.signal.aborted && current === session) {
        // The first local example establishes the course snapshot, including on retry.
        if (opening && session.mode !== "load" && !session.changed) {
          progress.hidden = !host.progress;
          if (settings.open) refreshProgress();
          if (host.practice) {
            practice.hidden = false;
            current = marked;
          }
        }
        render();
      }
    }
  }

  if (skipPlacement)
    listen(skipPlacement, "click", async () => {
      const session = marked;
      if (session.busy || !host.endPlacement) return;
      stopListening();
      session.busy = true;
      skipPlacement.disabled = true;
      try {
        const ended = await host.endPlacement();
        if (ended?.changed) {
          session.changed = true;
          session.status = "Course changed. Reopen to continue.";
          session.busy = false;
          render();
          return;
        }
        session.mode = "load";
        session.placement = false;
        session.token = undefined;
      } catch {
        session.status = "Couldn’t skip the check. Try again.";
        session.busy = false;
        render();
        return;
      } finally {
        skipPlacement.disabled = false;
      }
      session.busy = false;
      advance();
    });

  // Explain shows the topic's lesson, and the same button then moves on to the
  // next question without an answer. Both are recorded on the server.
  if (explainButton)
    listen(explainButton, "click", async () => {
      const session = marked;
      if (session.busy || session.changed || !session.token) return;
      stopListening();
      saveDraft();
      session.busy = true;
      render();
      const explaining = !session.explained;
      try {
        const result = await (explaining
          ? host.explain(session.token)
          : host.moveOn(session.token));
        if (events.signal.aborted) return;
        if (result?.changed) {
          session.changed = true;
          session.status = "Course changed. Copy your answer before reopening.";
        } else if (explaining) {
          session.lesson = typeof result.lesson === "string" ? result.lesson : undefined;
          session.explained = true;
          session.status = "Answer the question, or move on.";
        } else {
          session.mode = "load";
          session.token = undefined;
          session.lesson = undefined;
          session.explained = false;
          session.draft = "";
          session.status = "";
          session.busy = false;
          advance();
          return;
        }
      } catch {
        session.status = explaining
          ? "Couldn’t explain this question. Try again."
          : "Couldn’t move on. Try again.";
      }
      session.busy = false;
      render();
    });

  function study() {
    show("examples");
    get("response").hidden = true;
    advance();
  }
  const refresh = get("refresh");
  if (refresh)
    listen(refresh, "click", (event) => {
      if (refresh.getAttribute("href") !== "/") return;
      event.preventDefault();
      study();
    });
  listen(next, "click", advance);
  listen(get("continue"), "click", startUpload);
  // Sound is on unless muted in this tab. The browser may hold it until a click.
  showSound();
  play(false);
  if (root.dataset.course === "new" || root.dataset.course === "offline") {
    show("welcome");
    const introduce = () => {
      if (screen !== get("welcome")) return;
      if (root.dataset.course === "offline") {
        show("examples");
        finish("Configure a model to add your course.");
        return;
      }
      show("about");
      resize(get("intro"));
      focus(get("intro"));
    };
    listen(screen, "click", introduce);
    listen(screen, "animationend", introduce);
    timer = win.setTimeout(
      introduce,
      win.matchMedia("(prefers-reduced-motion: reduce)").matches ? 1550 : 2700,
    );
  } else if (root.dataset.course === "saved") {
    study();
  } else {
    show("examples");
    finish("Couldn’t open your saved course. Check local storage.");
  }
  return () => {
    events.abort();
    win.clearTimeout(timer);
    win.clearTimeout(soundTimer);
    stopListening();
    wanted = false;
    audio.pause();
  };
}
