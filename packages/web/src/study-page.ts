import { html, raw } from "hono/html";
import { inlineTokenCss, studyAssets } from "@vanilla/ui/inline";
import { themeScriptTag } from "./page-theme.js";

/** Local self-check. Only the packaged stylesheets and theme script enter the page as raw text. */
export function studyPage() {
  return html`<!doctype html>
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Study · Vanilla</title>
        ${themeScriptTag()}
        <style>
          body {
            margin: 0;
          }
          output {
            overflow-wrap: anywhere;
          }
          output:empty {
            display: none;
          }
        </style>
        <style>
          ${raw(inlineTokenCss())}
        </style>
        <style>
          ${raw(studyAssets().css)}
        </style>
      </head>
      <body>
        <main data-study>
          <div class="study-sheet">
            <p class="study-prompt" id="prompt">
              How many distinct values can three bits represent?
            </p>
            <div class="study-answer-slot"></div>
            <p class="study-answer" tabindex="-1" hidden>
              Each bit has two possible values. Three bits give 2 × 2 × 2 = 8 combinations.
            </p>
            <button type="button" class="study-next">Next</button>
            <output id="receipt"></output>
          </div>
        </main>
        ${client}
      </body>
    </html>`;
}

const client = html`<script type="module">
  import { mountAnswerInput, mountStudyMenu } from "/design/study.mjs";

  const main = document.querySelector("[data-study]");
  const entry = main.querySelector(".study-answer-slot");
  const solution = main.querySelector(".study-answer");
  const receipt = main.querySelector("#receipt");

  // This text specimen has no soundtrack. Sound is a page-only preference for native media.
  let soundOn = false;
  main.addEventListener(
    "play",
    (event) => {
      if (event.target instanceof HTMLMediaElement) event.target.muted = !soundOn;
    },
    true,
  );
  mountStudyMenu(main, {
    productName: "Vanilla",
    soundOn,
    onSoundChange(enabled) {
      soundOn = enabled;
      for (const media of main.querySelectorAll("audio, video")) media.muted = !enabled;
    },
    onFeedback(text) {
      receipt.textContent = "Feedback on this page only — " + text;
    },
  });

  // The shared answer area (#180). A photo stays in this page: nothing is sent.
  const answer = mountAnswerInput(entry, {
    labelledBy: "prompt",
    inputMode: "numeric",
    onSubmit({ photo }) {
      receipt.textContent = photo ? "Photo kept on this page only." : "";
      advance();
    },
  });

  function advance() {
    entry.hidden = !entry.hidden;
    solution.hidden = !entry.hidden;
    if (solution.hidden) answer.focus();
    else solution.focus();
  }

  main.querySelector(".study-next").addEventListener("click", advance);
</script>`;
