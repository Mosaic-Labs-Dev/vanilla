import { html } from "hono/html";

/** Same first-course contract as the development uploader (ADR-0085). */
export function uploadPanel(nameRequired = false) {
  return html`
    <section class="sheet" id="upload" aria-label="Add course material" hidden>
      <form id="course">
        <fieldset id="selection">
          <label class="quiet"
            >Course name${nameRequired ? "" : " (optional)"}
            <input
              id="course-name"
              pattern="[a-z0-9][a-z0-9\\-]{0,39}"
              placeholder="e.g. databases"
              title="Lower-case letters, digits and hyphens"
              autocomplete="off"
              ${nameRequired ? "required" : ""}
            />
          </label>
          <label id="drop"
            >drop content
            <input class="picker" type="file" multiple accept=".pdf,.txt" id="files" />
          </label>
          <ul class="quiet" id="files-listed" aria-live="polite"></ul>
          <label class="folder quiet"
            >Choose a folder
            <input class="picker" type="file" webkitdirectory multiple id="folder" />
          </label>
          <div class="quiet" id="approval" hidden>
            <p>
              Next sends PDF and text file names and contents to your model, including subfolders.
              Charges may apply. Other files are skipped.
            </p>
            <p>
              Vanilla does not search online for a syllabus. Check any inferred outline. Comparing
              lectures may download a local model. A saved course cannot be replaced here.
            </p>
            <button type="submit" class="next" aria-label="Next · Sort files">Next</button>
          </div>
        </fieldset>
      </form>
      <p role="status" id="progress"></p>
      <ul class="quiet" id="notices"></ul>
      <form id="review" hidden>
        <h2 tabindex="-1" id="review-title"></h2>
        <div id="rows"></div>
        <div class="actions">
          <button type="button" id="cancel">Cancel</button>
          <button class="next" type="submit" aria-label="Next · Confirm and continue">Next</button>
        </div>
      </form>
      <a href="/" class="quiet" hidden id="recover">Reopen Vanilla</a>
      <a href="/" class="next" hidden id="refresh">Next</a>
      ${client}
    </section>
  `;
}

// Static script only. Show untrusted document names and model output as text.
const client = html`<script type="module">
  import { renderReview } from "/review.mjs";
  const get = (id) => document.getElementById(id);
  const progress = get("progress");
  const notices = get("notices");
  const review = get("review");
  const labels = {
    read: "Reading your files…",
    classify: "Sorting files…",
    syllabus: "Checking for a syllabus…",
    items: "Reading the lectures…",
    merge: "Checking for repeated ideas…",
    links: "Finding prerequisites…",
    validate: "Checking the outline and prerequisites…",
    papers: "Checking past papers…",
    save: "Saving your course…",
  };
  function addText(parent, tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    parent.append(el);
    return el;
  }

  async function confirmReview(event) {
    // The shared review step (packages/ui/assets/review.mjs).
    const { title, read } = renderReview(get("rows"), event);
    get("review-title").textContent = title;
    progress.textContent = "";
    review.hidden = false;
    get("review-title").focus();
    const answer = await new Promise((resolve) => {
      review.onsubmit = (e) => {
        e.preventDefault();
        resolve(read());
      };
      get("cancel").onclick = () => resolve(null);
    });
    review.hidden = true;
    progress.textContent = "Sending your choice…";
    const reply = await fetch("/api/upload/review/" + event.review, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(answer),
    });
    if (!reply.ok) throw new Error("Review expired");
  }

  for (const [id, other] of [
    ["folder", "files"],
    ["files", "folder"],
  ]) {
    get(id).onchange = () => {
      get(other).value = "";
      const files = get(id).files;
      const list = get("files-listed");
      list.replaceChildren();
      for (const file of files) {
        const li = addText(list, "li", "");
        addText(
          li,
          "b",
          /\\.pdf$/i.test(file.name) ? "PDF" : /\\.txt$/i.test(file.name) ? "TXT" : "Skip",
        );
        addText(li, "span", file.name);
      }
      get("recover").hidden = true;
      get("approval").hidden = !files.length;
      progress.textContent = "";
      notices.replaceChildren();
    };
  }
  const drop = get("drop");
  drop.ondragover = (event) => {
    event.preventDefault();
    drop.classList.add("drag");
  };
  drop.ondragleave = () => drop.classList.remove("drag");
  drop.ondrop = (event) => {
    event.preventDefault();
    drop.classList.remove("drag");
    if (get("selection").disabled || !event.dataTransfer.files.length) return;
    get("files").files = event.dataTransfer.files;
    get("files").onchange();
  };
  get("course").onsubmit = async (e) => {
    e.preventDefault();
    if (get("selection").disabled) return;
    notices.replaceChildren();
    const files = get("files").files.length ? get("files").files : get("folder").files;
    if (!files.length) {
      progress.textContent = "Choose files or a folder first.";
      return;
    }
    get("recover").hidden = true;
    const name = get("course-name").value.trim();
    const data = new FormData();
    for (const file of files) data.append("files", file, file.name);
    get("selection").disabled = true;
    get("course").hidden = true;
    progress.textContent = "Uploading…";
    const controller = new AbortController();
    try {
      const reply = await fetch(
        "/api/upload/course" + (name ? "?course=" + encodeURIComponent(name) : ""),
        {
          method: "POST",
          body: data,
          signal: controller.signal,
        },
      );
      if (!reply.ok) {
        if (reply.status === 409) get("recover").hidden = false;
        progress.textContent = await reply.text();
        return;
      }
      const lines = reply.body.pipeThrough(new TextDecoderStream());
      let buffer = "";
      for await (const chunk of lines) {
        buffer += chunk;
        const events = buffer.split("\\n");
        buffer = events.pop();
        for (const line of events) {
          const event = JSON.parse(line);
          if (event.step) progress.textContent = labels[event.step];
          for (const name of event.skipped ?? []) addText(notices, "li", "Skipped " + name);
          if (event.review) await confirmReview(event);
          if (event.error) {
            progress.textContent = event.error;
            return;
          }
          if (event.done) {
            for (const message of event.warnings) addText(notices, "li", message);
            progress.textContent = event.warnings.length
              ? "Course saved with coverage gaps. Review the flagged entries in " +
                (name || "dev") +
                ".json before using the map."
              : "Your course is saved.";
            get("refresh").textContent = event.warnings.length ? "Server status" : "Next";
            if (name) get("refresh").href = "/courses/" + name;
            if (event.warnings.length)
              get("refresh").href = "/status" + (name ? "?course=" + name : "");
            get("refresh").hidden = false;
            get("refresh").focus();
            return;
          }
        }
      }
      throw new Error("Interrupted");
    } catch {
      controller.abort();
      get("recover").hidden = false;
      progress.textContent =
        "Connection interrupted. Reopen to check whether the course was saved.";
    } finally {
      review.hidden = true;
      get("selection").disabled = !get("refresh").hidden;
      get("course").hidden = !get("refresh").hidden;
      if (get("refresh").hidden) get("files").focus();
    }
  };
</script>`;
