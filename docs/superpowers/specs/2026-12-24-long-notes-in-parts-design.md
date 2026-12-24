# Reading long notes in parts: design

24 December 2026. Agreed with the Product Owner in chat ("Go ahead", with both buttons).

## Why

"Find decisions and actions" sends a whole note in one AI request, whose answer may hold at most 8,000 tokens and 200 items. A long note's answer is cut off, every try fails the same way, and each try is paid for. Notes may be 500,000 characters long. Formal minutes of 5,000 to 8,000 words are Kainow's main case (Product Summary), and longer ones must work too.

## What was agreed

1. **Up to 50,000 characters: one request, as today**, with the same prompt and cost. The one change: an answer that was cut off (or lists more than 200 items) is not asked for again as it was; the text is read in two halves.
2. **Longer notes are read in parts of about 30,000 characters** (170,000 is 6 parts, 500,000 is 17). A cut falls at a heading or blank line where there is one near, else at a line, a sentence or a space. A discussion is cut between messages. Each part repeats a little of the text before it, so an item that spans a cut is seen whole.
3. **A part whose answer is cut off is split in two.** The cut-off call is charged once and never sent again as it was. A part of 4,000 characters or less is not split; it fails as today.
4. **Every part is an AI request of its own**: its own reservation, project, personal and organisation limits, AI place and tries. All checks (secret, permission, restricted, deleted, held, project state) run again before each part.
5. **Finished parts are kept.** A retry, a restart or Continue never pays for them again, unless the note's text was cleaned of a secret meanwhile; then the parts no longer match the text and reading starts again. Kept answers are cleaned with the note, and removed once the proposals are saved.
6. **A point reported by two parts is shown once only when that is clear**: same type, overlapping place in the note, nearly the same wording, and no different owner or due. In doubt both are shown.
7. **A quote points at its place in the full note**, also when the same words occur several times: the place inside the part that reported it. The count of places is over the whole note, as today.
8. **Meeting date**: used when the parts give only one. When they differ it is left for the reviewer.
9. **Stopping midway** (an allowance is used up, or a part fails) offers **Continue**, which reads only the remaining parts, and **Review what was found**, which opens the proposals so far, marked as incomplete. After that, reading the rest means running the whole note again.
10. **Screen**: the existing box on the note page, same look. Before: "This note is long. Kainow will read it in about 6 parts. Each part uses some of the AI allowance." While running: "Reading the notes · part 3 of 6". Stopped: "Stopped after 4 of 6 parts.", the reason, "What was found so far is kept.", and the two buttons.
11. **One part per job.** The job is sent again for the next part, so other people's requests run in between and a long note never passes the 10-minute job limit.

## Limits, stated to the Product Owner

Parts are read one after another, so a long note takes several minutes. The repeated instructions and overlap cost a little extra. The same point made in two distant places may appear twice. A long discussion is read in parts and its retries do not pay twice, but when it finally fails a new analysis starts from the beginning.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **Parts within one run, one job per part** (chosen) | One result to review, exact accounting per part, restart-safe. Needs a table for the parts. |
| A larger output limit | Smallest change, but reserves more money for every note, takes longer than the request timeout, and still fails at some length. |
| Split the note into several notes | No new reading logic, but the reviewer gets several runs, quotes no longer point into the note as published, and repeats are not merged. |

## Left to the builder

The table, the exact cut and overlap sizes, and the measure of "nearly the same wording".
