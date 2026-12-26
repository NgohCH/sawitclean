# Grouping repeated proposals: design

25 December 2026. For the release after 0.1.0-rc.3. **Status: approved by the Product Owner on 25 December 2026, with the Project Manager's right to accept, edit and reject added ([its own design](2026-12-25-pm-accepts-ai-proposals-design.md)).**

## Why

A transcript of about 170,000 characters, read in 6 parts by the real AI service, gave 196 proposals. People say the same decision several times in a long meeting, and each mention became a proposal. Kainow leaves out a repeat only when two parts quote the same passage (D195), and proposals can only be rejected one at a time. The reviewer has to go through all of them.

## Goals

- A reviewer settles all mentions of one point in one step.
- Nothing is lost silently: a later mention may change the decision.

**Not goals:** comparing with other notes, or with decisions and tasks already authorised; changing how notes are read; authorising several AI proposals at once.

**Would make it a failure:** Kainow rejecting something by itself; a combined wording that says something nobody proposed; a review held up because the comparison failed.

## What the Product Owner decided

1. The AI finds the repeats, at some extra cost.
2. The AI combines the repeats into one suggested wording, offered as a choice next to the originals.
3. The reviewer can edit that wording before keeping it.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **One more AI request over the list of proposals** (chosen) | Finds the same point in different words. Costs a little, and can group wrongly, so a person decides. |
| Kainow compares the wording itself | Free, but misses repeats worded differently. Kept as the fallback, without a combined wording. |
| Merge automatically into one proposal | Shortest list, but can hide a later change of the decision. Not taken. |

## What the reviewer sees

The review screen keeps its look. A group takes the place of its proposals in the list, at the first mention:

```
Decision · said 4 times                                AI grouped
Keep:
  (•) Combined by AI: Use Supplier A for the pilot, starting in March
      Based on passage: [ 4: last mention v ]          [Edit]
  ( ) 1  Use Supplier A for the pilot
  ( ) 2  We're going with Supplier A                   [Not a repeat]
  ( ) 3  Supplier A confirmed for the pilot            [Not a repeat]
  ( ) 4  Supplier A, but only from March · last        [Not a repeat]
[Keep this one, reject the other 3]        [These are not repeats]
```

- The counts line adds the groups: "196 to review · 31 groups of repeats".
- Each mention still opens its passage in the notes.
- **Edit** opens the existing Edit/Correct this fields, filled with the combined wording, owner and due.
- When the mentions do not agree (another person, date, number or outcome), the group says **"These may not agree. Check before choosing."**, no combined wording is offered and nothing is chosen beforehand.
- **Not a repeat** takes one proposal out. **These are not repeats** ends the group. Both put the proposals back in the ordinary list, for everyone.

## What happens on "Keep this one"

One step: everything happens, or nothing.

- **An original is kept:** it stays as it is, waiting for review.
- **The combined wording is kept:** it is saved as a correction of the proposal whose passage it is based on (the last mention whose passage was found in the notes, unless the reviewer picks another). Its quote and the AI's first wording are kept, as for any correction. Its change history says "Combined from 4 proposals".
- **The others are rejected**, with the reason "Repeat of" and the kept wording's place. As today, a rejected AI proposal can still be authorised later.
- The kept proposal lists the other passages under **Also said here**.
- **Nothing is authorised.** The kept proposal is authorised as today, with its own checks.
- If any of them was changed, decided or sent for authorisation meanwhile, nothing is saved, and the screen loads the present state and says so.

## Who can do what

As for reviewing any AI proposal:

| Role | |
|---|---|
| Owner, Sponsor, Project Manager | Keep and reject, in a Planned or Active project; take proposals out of a group, or end it. What a Project Manager does is marked so. |
| Deputy | See the groups |

## When the AI compares

- **By itself** when a reading ends with 20 proposals or more. The proposals can be reviewed at once; the screen says "Looking for repeats" until the groups arrive.
- **On request:** the button **Look for repeats** on the review screen, for shorter lists and for notes read before this release. The note is not read again. It needs the same right as running an extraction.
- Once groups exist, asking again replaces only the groups not yet settled, and never brings back a pair a person separated.
- Discussions are treated like notes.

## What is sent, and what it costs

- Only the waiting proposals: number, type, wording in force, owner and due. Not the note, and not the quoted passages.
- It is an AI request like any other: the same model as the reading, the same limits, reservation, AI place, tries, restricted-material and credential checks. Kainow records its cost with the reading's kind of work, so no Administrator setting changes. It counts for the person who asked for the reading or pressed the button.
- Estimate for 196 proposals at the Product Owner's prices: about MYR 0.20. The page says beforehand that the comparison uses some of the AI allowance.

## Rules for the AI's answer

Checked by Kainow; a group that breaks a rule is dropped.

- At least two proposals, all of one type, and each proposal in one group at most.
- The owner and due of a combined wording must be those of one of its proposals; otherwise they are left as in the last mention.
- The instructions say: group only the same point; when in doubt do not group; combine only what the wordings say; report a disagreement instead of smoothing it over.

## When the comparison does not work

The reading is never affected. If the AI is blocked, out of allowance or fails, Kainow compares the wording itself and says so: "Compared by wording only: the AI allowance is used up." Those groups have no combined wording. **Look for repeats** tries the AI again.

## Constraints

- Groups are kept in the database, for everyone who reviews. A credential cleaned from a proposal is also cleaned from a combined wording. Held proposals are never sent or grouped.
- Only waiting proposals without an authorisation request are grouped.
- The audit trail records grouping, separating and settling, with numbers and never the wording.
- Keyboard and screen readers: the choices are a labelled radio group, "last" and "may not agree" are words and not only colours, and the focus moves to the result.
- Works at 375 px, in Light and Dark.
- The next free migration and decision numbers are taken when building; guided mode is being prepared at the same time.

## How we know it works

- Tests with made-up answers for every rule above, including two people settling one group at the same moment.
- A trial with the real AI service on the Product Owner's long note: how many of the 196 are grouped, how many groups are wrong, and the cost against OpenAI's figure.

## Calls made while writing, approved with the design

1. 20 proposals or more start the comparison by themselves; fewer wait for the button.
2. The combined wording is chosen beforehand, except when the mentions may not agree.
3. The kept proposal stays waiting; keeping it is not authorising it.

## Left to the builder

Tables, the fallback's measure of likeness, and how a very long list (over about 300 proposals) is split into several requests.
