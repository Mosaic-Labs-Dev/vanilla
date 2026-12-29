/* global document, navigator */
// Keyboard shortcuts for the web and desktop pages (ADR-0165). A classic script
// with no knowledge of any page: the markup says what each key does.
//
//   data-key="e"        Alt+E clicks the control, or focuses it if it is a field
//   data-key-label="…"  its name in the list of shortcuts
//   data-key-enter      Enter does the same, when no control has the focus
//   data-key-list       starts on its first link; Up and Down move between them
//   data-key-menu       a <details> menu, which Enter doesn't reach past
//   data-key-help       opens the list of shortcuts, as Alt+K does
(() => {
  const HELP = "k";
  const mac = /^Mac/u.test(navigator.platform);
  const fields = "input, textarea, select";
  const controls = fields + ", a, button, summary, dialog, [contenteditable]";
  const usable = (element) => !element.closest("[hidden]") && !element.disabled;
  const name = (letter) => (mac ? "Option+" : "Alt+") + letter.toUpperCase();
  let list;

  function use(element) {
    if (element.matches(fields)) element.focus();
    else element.click();
  }

  /** The letter pressed with Alt alone. The key's position stands in where Alt or the layout types something else. */
  function altLetter(event) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.getModifierState("AltGraph")) return;
    // Option types characters on a Mac, so leave text fields alone there.
    if (mac && event.target.matches?.("input, textarea")) return;
    if (/^[a-z]$/iu.test(event.key)) return event.key.toLowerCase();
    return /^Key([A-Z])$/u.exec(event.code)?.[1].toLowerCase();
  }

  function rows() {
    const found = [];
    if (document.querySelector("[data-key-enter]"))
      found.push(["Enter", "Check your answer, or go on"]);
    if (document.querySelector("textarea[data-key]"))
      found.push(["Shift+Enter", "New line in your answer"]);
    if (document.querySelector("[data-key-list] a")) found.push(["↑ ↓", "Move between courses"]);
    for (const element of document.querySelectorAll("[data-key]"))
      found.push([
        name(element.dataset.key),
        element.dataset.keyLabel ?? element.textContent.trim(),
      ]);
    found.push([name(HELP), "Show or close this list"]);
    if (document.querySelector("[data-key-menu]")) found.push(["Esc", "Close the menu"]);
    found.push(["Tab", "Move to the next control"]);
    return found;
  }

  function toggleHelp() {
    if (list?.open) return list.close();
    list?.remove();
    list = document.createElement("dialog");
    list.className = "vanilla-keys";
    list.setAttribute("aria-labelledby", "vanilla-keys-title");
    const title = document.createElement("h2");
    title.id = "vanilla-keys-title";
    title.textContent = "Keyboard shortcuts";
    const table = document.createElement("dl");
    for (const [keys, does] of rows()) {
      const row = document.createElement("div");
      const term = document.createElement("dt");
      const detail = document.createElement("dd");
      term.textContent = keys;
      detail.textContent = does;
      row.append(term, detail);
      table.append(row);
    }
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => list.close());
    list.append(title, table);
    if (mac) {
      const note = document.createElement("p");
      note.textContent = "Option shortcuts work outside text boxes. Press Tab to leave one.";
      list.append(note);
    }
    list.append(close);
    document.body.append(list);
    list.showModal();
  }

  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    const letter = altLetter(event);
    if (letter === HELP) {
      event.preventDefault();
      toggleHelp();
      return;
    }
    if (list?.open) return;
    if (letter) {
      const target = [...document.querySelectorAll(`[data-key="${letter}"]`)].find(usable);
      if (!target) return;
      event.preventDefault();
      use(target);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === "Enter") {
      if (event.target.closest?.(controls) || document.querySelector("[data-key-menu][open]"))
        return;
      const target = [...document.querySelectorAll("[data-key-enter]")].find(usable);
      if (!target) return;
      event.preventDefault();
      use(target);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const links = [...(event.target.closest?.("[data-key-list]")?.querySelectorAll("a") ?? [])];
      const to = links[links.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1)];
      if (!to || !links.includes(event.target)) return;
      event.preventDefault();
      to.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (event.target.closest?.("[data-key-help]")) toggleHelp();
  });

  function ready() {
    if (document.activeElement === document.body)
      document.querySelector("[data-key-list] a")?.focus();
    for (const element of document.querySelectorAll("[data-key]")) {
      element.setAttribute("aria-keyshortcuts", "Alt+" + element.dataset.key.toUpperCase());
      if (!element.matches(fields)) element.title = name(element.dataset.key);
    }
    for (const element of document.querySelectorAll("[data-key-help]")) {
      element.setAttribute("aria-keyshortcuts", "Alt+" + HELP.toUpperCase());
      element.title = name(HELP);
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ready);
  else ready();
})();
