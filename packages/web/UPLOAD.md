# Build a course from a folder

For the local development app, use a fresh private data directory. Set `VANILLA_DATA_DIR` to that directory and follow [the web setup](../../README.md#run-the-web-app). The server listens on the IPv4 loopback interface. Open [the local page](http://127.0.0.1:3000) in a modern browser.

If `VANILLA_DATA_DIR` is unset, the web app still honours the previous directory setting and reads existing course files in place. The app and extraction commands also honour the previous provider and model settings when `VANILLA_LLM_PROVIDER` or `VANILLA_MODEL` is unset, respectively.

1. Leave the optional introduction blank or type and choose **Next**. Drop files or choose a folder or individual files. Use distinct names, readable text PDFs or UTF-8 text files. Include lectures, optionally a syllabus and past papers. The local app lists and skips other file types, including `.DS_Store`. Scans and diagrams require separate work in [#44](https://github.com/Mosaic-Labs-Dev/vanilla/issues/44).
2. Review the staged filenames and choose **Next** to sort files. This sends filenames and excerpts from every `.pdf` and `.txt` file in the selection to your configured provider, including files in subfolders. Remove sensitive files before choosing the folder. Full page text for confirmed materials goes to that provider during extraction. Model calls may cost money, even for a cancelled run.
3. Review file types, lecture numbers, missing files and exam years. Exclude unrelated files, mark schemes and supervision sheets. These last two file types have no dedicated reader in this workflow. Numbered lectures run first. Ties and unnumbered lectures retain their upload order.
4. Choose **Next** to confirm and start extraction. The development app does not perform the [online syllabus search](../../docs/decisions/0023-find-missing-syllabus-online.md). If you omit the syllabus, check the inferred topics after prerequisite validation. Cancel if the outline looks wrong. The saved syllabus records its source as `inferred`.
5. For each [guessed paper tag](../../docs/decisions/0151-guess-missing-paper-tags.md), keep the suggested item, select another item or choose **No item fits**. The model makes a guess when a part has no known primary item or the tag assignments conflict.
6. Review any coverage warnings by filename before opening **Server status**. On a clean save, **Next** opens the [ungraded course examples](COURSE.md). The course is saved as `<name>.json`, or `dev.json` without a name. The app never replaces an existing course file, even if it has an empty map. To add another course, open `/new-course` and give it a new name. Adding later lectures is [#140](https://github.com/Mosaic-Labs-Dev/vanilla/issues/140).

For a first try, one text-based lecture PDF is enough. Classification and extraction use your configured model. Comparing items across two or more populated lectures also uses a [local model](../../docs/decisions/0073-local-embedding-model.md) that downloads on first use. A single populated lecture skips that download, even if you also include a syllabus.

## If finding key ideas stops

During “Reading the lectures…”, “File 4 of 4” means the fourth file in the file review, counting PDFs and text files in upload order before sorting by lecture number. Skipped file types do not count. The message identifies the last failed check. An unreadable reply or incomplete item describes the model output. A passage or section warning means the app could not verify the result against the document.

Retry with the same files. The importer reuses matching completed steps when local checkpoints are available. It asks again for the rejected document and saves no partial course. If the same passage check keeps failing, check that the text is readable in that file.


## Reviewing coverage

The development page shows counts for each affected file. Inspect the evidence under `extraction` in the private `dev.json` for [re-extraction](../../docs/decisions/0050-extraction-pipeline.md).

- `uncoveredSections` records each section without items, including its filename, title and pages.
- Each entry in `papers` keeps `unmapped` part IDs and `rejectedTags` for unknown items. A part with no valid primary item contributes no item shares. Other parts keep their shares.

The [shared validator](../core/src/extraction/README.md) allows independent items and learn-together groups. A directed prerequisite cycle or an item without a valid lecture section stops publication. Missing or rejected paper tags alone never stop it.

If the final map check fails and a paper also has gaps or rejected tags, the error names a private `paper-review.<uuid>.json` file in the local data directory or says the report could not be saved. The report lists the paper filename, part ID, problem and any rejected item ID. Keep it private because model-generated identifiers can contain copied course text.

A missing exam year, an ungrounded quote, an invalid section reference, overlapping item IDs, duplicate part IDs in a paper or no lecture items at all will stop publication. Check the files before retrying. To repeat an upload after publication, keep the original course intact and start in a fresh private directory.

## Data and limitations

The [initial writer](../core/src/store/initial-course.ts) uses a temporary file and a hard link on the same filesystem. Use a directory that supports hard links. Once the file exists the app cannot publish a second version. A process crash may leave a private temporary file. If the connection drops while saving, check status before retrying.

The course file includes extracted quotations, paper parts and local evidence under `extraction`, including the syllabus, merge records and validation log. Keep the whole file private. The normal development reader exposes only map, learner and queue. A later whole-record rewrite through the legacy store would discard the extra evidence. Preserve the original file for [SQLite map storage](https://github.com/Mosaic-Labs-Dev/vanilla/issues/148). The upload never modifies the SQLite learner.

This is a local playtest for small trusted courses. Files are buffered in memory. There is no spend limit, upload quota, resumable job or guarantee of model accuracy. Use one upload at a time. The web route checks browser origin, with no authentication for other local programs. Keep the server on a trusted device. The [shared confirmation screen](https://github.com/Mosaic-Labs-Dev/vanilla/issues/121) will cover reserving papers. This action does not present paper questions for practice.

The Anthropic adapter accepts nonblank text only after a normal [end of turn](https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons). A stream can end at a token limit even when the text looks like valid JSON. The adapter rejects that reply before extraction or marking can use it. If this happens while marking, retry the same pending question.

## Offline checks

Run `npm test -- packages/core/test/extract.test.ts packages/web/test/upload.test.ts packages/web/test/main.test.ts packages/web/test/llm-anthropic.test.ts` from the repository root. The [synthetic course](../core/test/fixtures/geometry/README.md) supplies model replies and page text. The HTTP tests replace PDF decoding. The Anthropic adapter uses [streaming for long requests](https://platform.claude.com/docs/en/cli-sdks-libraries/sdks/typescript#long-requests). Its tests run the installed SDK against a simulated event stream. These checks need no key, model download or real study material. See [proposed ADR-0085](../../docs/decisions/0085-initial-upload.md) and [#271](https://github.com/Mosaic-Labs-Dev/vanilla/issues/271) for the scope and reversal plan.
