// Progress through a whole course (ADR-0167). The host supplies the data; every
// course label is inserted as text.

const percent = (share) =>
  new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 0 }).format(share);
const count = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;

function element(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** The bar repeats the numbers beside it, so it is hidden from screen readers. */
function meter(doc, share) {
  const track = element(doc, "span", "progress-meter");
  track.setAttribute("aria-hidden", "true");
  const fill = element(doc, "span");
  fill.style.width = `${share * 100}%`;
  track.append(fill);
  return track;
}

function topicRow(doc, { topic, attempts, chanceNow }) {
  const row = element(doc, "li");
  const detail =
    chanceNow === null
      ? "Not tested yet"
      : `${percent(chanceNow)} chance now, ${count(attempts, "answer")}`;
  row.append(element(doc, "span", "", topic), " ", element(doc, "span", "progress-quiet", detail));
  return row;
}

function sectionRow(doc, { name, tested, total, share, topics }) {
  const section = element(doc, "details", "progress-section");
  const summary = element(doc, "summary");
  summary.append(
    element(doc, "span", "progress-name", name ?? "Other topics"),
    " ",
    element(doc, "span", "progress-quiet", `${tested} of ${total}`),
    meter(doc, share ?? 0),
  );
  const list = element(doc, "ul");
  list.append(...topics.map((topic) => topicRow(doc, topic)));
  section.append(summary, list);
  return section;
}

export function renderCourseProgress(root, progress) {
  const doc = root.ownerDocument;
  const { overall, chanceOnTested, marksTested, papers, answered, examDate, sections } = progress;
  if (!overall.total) {
    root.replaceChildren(element(doc, "p", "", "This course has no topics yet."));
    return;
  }
  const lines = [];
  if (marksTested !== null)
    lines.push(
      `Going by ${count(papers, "past paper")}, the topics you’ve been tested on carry about ` +
        `${percent(marksTested)} of the marks.`,
    );
  lines.push(
    chanceOnTested === null
      ? "Answer a marked question and your estimates will start here."
      : `On those topics, your estimated chance of a right answer now averages ${percent(chanceOnTested)}.`,
  );
  lines.push(
    `${count(answered, "answer")} marked. ` +
      (examDate
        ? `Exam on ${new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeZone: "UTC" }).format(new Date(examDate))}.`
        : "No exam date set."),
  );
  const headline = element(doc, "p", "progress-headline");
  headline.append(
    element(doc, "strong", "", `${overall.tested} of ${overall.total}`),
    ` ${overall.total === 1 ? "topic" : "topics"} tested`,
  );
  root.replaceChildren(
    headline,
    meter(doc, overall.share ?? 0),
    ...lines.map((line) => element(doc, "p", "", line)),
    element(doc, "h2", "", "Sections"),
    element(
      doc,
      "p",
      "progress-quiet",
      "In course order, with topics tested in each. Open one to see its topics.",
    ),
    ...sections.map((section) => sectionRow(doc, section)),
  );
}

/** Loads and shows the progress, with a way to retry when it can't be read. */
export async function mountCourseProgress(root, load) {
  const doc = root.ownerDocument;
  try {
    renderCourseProgress(root, await load());
  } catch {
    const message = element(doc, "p", "", "Couldn’t load your progress. ");
    message.setAttribute("role", "alert");
    const retry = element(doc, "button", "", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => mountCourseProgress(root, load));
    message.append(retry);
    root.replaceChildren(message);
  }
}
