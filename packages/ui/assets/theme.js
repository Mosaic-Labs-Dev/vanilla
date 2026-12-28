/* global window, document, localStorage */
// The learner's theme choice for pages that no host themes (ADR-0164). A classic
// script for the page head, so the paper is right before the first paint. It sets
// `data-theme` on the root, the same attribute MCP Apps hosts set.
(() => {
  const key = "vanilla.theme";
  const choices = ["light", "dark", "system"];
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const known = (value) => (choices.includes(value) ? value : "light");
  let choice = "light";
  try {
    choice = known(localStorage.getItem(key));
  } catch {
    /* Storage is blocked. The choice still works on this page. */
  }

  function apply() {
    const dark = choice === "dark" || (choice === "system" && systemDark.matches);
    document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
    for (const radio of document.querySelectorAll('input[name="vanilla-theme"]'))
      radio.checked = radio.value === choice;
  }

  apply();
  document.addEventListener("DOMContentLoaded", apply);
  systemDark.addEventListener("change", apply);
  document.addEventListener("change", (event) => {
    if (event.target.name !== "vanilla-theme") return;
    choice = known(event.target.value);
    try {
      localStorage.setItem(key, choice);
    } catch {
      /* As above. */
    }
    apply();
  });
  // Another open page changed the choice.
  window.addEventListener("storage", (event) => {
    if (event.key !== key && event.key !== null) return;
    choice = known(event.newValue);
    apply();
  });
})();
