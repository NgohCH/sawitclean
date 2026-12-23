# A built-in sample project: design

Status: approved by the Product Owner on 22 December 2026.
Reserved numbers: decision D193, configuration entry C141, migration 0068 (checked again before building).

## Why

A fresh Kainow is blank. It looks clean, but shows a new person nothing of what Kainow does. The Product Owner asked for
a built-in sample project, clearly marked as a tutorial, open to each new person for 30 days and removable sooner with a
button. On 22 December 2026 they added:

- "The design of the sample project will showcase the best of kainow so new users can get started immediately."
- "I would like to give users a chance to change something. Those changes will be saved in the memory and get reset at the
  end of the session - and it will say so, so they can feel what is the effect of what they are doing without worry about
  impacting the workflow. A guided tool tip would be nice on the 8 step tour."
- "optimized the code where possible to keep the system light and small."

So the sample shows Kainow at its best, lets people try it for real without consequences, and hands them over to their
own work.

## Goals

- Within a few minutes a new person has done the main steps themself: authorised a proposal, moved a task, answered a
  question, and seen what each one changed.
- What they do has its true effect, by Kainow's own rules, and is gone when their session ends. Kainow says so.
- Nobody can mistake it for real work, and it never reaches real work: no figure, reminder, email, search or export.
- It works on fresh and existing installations, with nothing for an Administrator to do.
- It stays small (see "Light and small").

## Non-goals

- Keeping anyone's changes after their session, or sharing them with someone else.
- Running AI in the sample. It shows finished AI results; it never calls a provider or spends anything.
- An organisation editing or translating the sample, or making its own.
- Sample contracts, sub-projects, Leadership or Analytics. The tour is about one ordinary project.

## Anti-goals (it fails even if it works)

- A dummy person, department or task turning up among real ones anywhere.
- A change that looks as if it worked but behaves differently from the real Kainow.
- A person worrying, even for a moment, that they changed something real.

## Approaches

| | How it works | For | Against |
| --- | --- | --- | --- |
| **1. A private, temporary copy for each session (recommended)** | Kainow keeps a separate temporary area in its database. Opening the sample puts a fresh copy there for that person. Kainow's real rules run on it. The copy is dropped when the session ends. | Every action has its true effect. Real data cannot be reached: the database itself refuses. Dates are always fresh. No second set of rules to maintain. | A small temporary area to manage. |
| 2. A recording of Kainow's screens (the first draft) | Recorded replies, read-only. | Smallest of all. | People cannot change anything. Imitating the effects would mean writing the rules a second time. |
| 3. A real project marked "sample" | Dummy people and a project among the real data. | Uses only what exists. | About 25 places that count, list or remind must each leave it out, now and in every later feature. Changes would stay, because Kainow never permanently deletes. |

**Recommendation: 1.** "Saved in memory" is met in effect: the copy is temporary, private and reset. It sits in a
temporary area of the database rather than in the server's memory, because that is what lets the real rules run on it,
and it uses less of the server's memory.

**Tried out on 22 December 2026** with a throwaway database: Kainow's whole table structure was made in a separate area
in 5 seconds and took about 10 MB of disk; a second copy of the application started in about 50 ms and used about 4 MB
of memory; and an account limited to that area was refused by the database when it asked for a real table.

## What people see

### Where it appears

- **Projects page:** a card of its own above Current projects, never a row among the real ones.
- **Side menu:** one line under the person's projects, with the label "Tutorial".
- **Home:** for a person with no current project, a box at the top: "New to Kainow? Try it on a sample project." This
  fills the blank first page. Once they have a project the box goes; the menu line and card stay.

```
Projects
┌ TUTORIAL ──────────────────────────────────────────────────┐
│ Sample project: Library refurbishment      24 days left    │
│ Try Kainow for yourself. Nothing here is real. What you    │
│ change is only yours, and resets when you sign out.        │
│ [ Start the tour ]  Open the project   Remove from my view │
└────────────────────────────────────────────────────────────┘
Current projects …
```

### Inside it

Every page of the sample carries a banner above the project header, and its name always starts with "Sample project:".

```
┌ TUTORIAL · Sample project · 24 days left ──────────────────┐
│ Try anything. Only you see your changes, and they reset    │
│ when you sign out.                                         │
│ You are: [Priya, Project Manager ▾]     Start again        │
│                                         Remove from my view│
└────────────────────────────────────────────────────────────┘
```

**You are.** The flow passes between people, so a person can act as the Project Manager, the Owner or a Member, and sees
exactly the pages and buttons that role has. The tour changes the role by itself and says so.

**What your change did.** After each change a line under the banner says what happened, where to see it, and that it is
temporary:

> You authorised "Get three quotes for the new carpet". It is now a task for Mei on the Work board. **Show me**
> This is only in your sample and resets when you sign out.

The main actions of the tour have their own sentence; any other change says "Done, in your sample only. It resets when
you sign out."

### The guided tour

Eight steps. At each one a **tooltip points at the exact place on the real page**, with the rest of the page dimmed:

```
        ┌ Step 3 of 8 · Authorise ──────────────┐
        │ AI only proposes. Check the words it  │
        │ came from, then press Authorise.      │
        │ You are now Omar, the Owner.          │
        │ [Back]  [Skip this step]  Leave tour  │
        └───────────────▲───────────────────────┘
              [ Authorise ]
```

| Step | What the tooltips point at | What the person does |
| --- | --- | --- |
| 1. Start with the meeting | The kick-off minutes, as pasted | Reads on |
| 2. See what AI proposed | A proposal, and the exact words it came from | Opens the source passage |
| 3. Authorise | The Authorise button and the due date | **Authorises a task, as the Owner** |
| 4. Follow the work | The new task on the board; the blocked task and its reason | **Starts a task, as a Member** |
| 5. See what a delay does | The critical path and the late forecast on the Gantt chart | **Sends a Reschedule; as the Owner, approves it** |
| 6. Talk it through | A discussion, and minutes drafted by AI | **Posts a message** |
| 7. Keep the answers | A decision, a risk, an AI answer with its sources | **Answers the open question** |
| 8. Finish and hand over | Resources, budget, lessons learned and an output | **Approves the output, as the Owner** |

- After the action the tooltip says what it did and waits for **Next** (as built). Any step can be skipped, and the tour can be
  left and picked up again from the banner.
- The last step ends with **Create your own project**, or, for someone who may not create one, "Ask a Project Manager to
  add you to their project."
- The tooltips work by keyboard and screen reader (Escape leaves the tour, focus moves to the tooltip and back). On a
  phone they sit at the bottom of the screen, with the place highlighted. No movement for people who ask for less motion.

### What a person can and cannot do

- **They can** do what the role may do in a real project: authorise, reject, propose, change dates, move tasks, add
  subtasks, write notes and messages, answer questions, record spending, approve, and so on.
- **They cannot** run AI, invite people, upload files, export, or duplicate the project. Those say "Not available in the
  sample project", with a sentence on what they do in a real one.
- No email is ever sent, and nobody else sees anything they typed.
- At most 200 changes in one copy, then "Start again" is offered.

### When it resets

- When the person signs out, or their session ends by itself (30 minutes without use, 12 hours at most).
- When they press **Start again**, after one question.
- When Kainow restarts or is updated.
- Signing in on another device gives a separate fresh copy there.

### The story

"Library refurbishment" at Example Organisation, taken from the user guide's demo and enriched. All people are dummies at
example.org. It is a healthy project with a few real-life problems, so the screens have something to show: about 25
tasks with subtasks and milestones, one repeating task, a supplier delay that moves the forecast, finished AI results,
and a budget partly spent. All dates are set around the day it is opened, so it always looks current.

## The 30 days

- The count starts on **the first day the person is signed in while the sample is switched on**. For a new person that is
  the day they join. For people already using Kainow it is their first visit after the update.
- That day is day 1; access ends at 00:00 UTC+8 after day 30. The label reads "24 days left", then "Last day".
- Afterwards it is gone from every page. An old link says "The sample project was open to you for 30 days and has now
  been removed."
- 30 days is fixed, not a setting. Nobody extends it. No email or notice is sent about it.

**Remove from my view** asks once ("Remove the sample project from your view? You can bring it back from My profile
until 14 January."), then removes it everywhere for that person only. **My profile** shows "Show the sample project again"
while days are left; the count never pauses or restarts.

## Who sees it

- Everyone from the organisation, Enterprise Administrators included.
- **Not external partners.** D147 promises that they see only the projects they belong to; the server refuses them.
- **The organisation's switch (C141):** On by default. An Enterprise Administrator turns it Off under Settings › Work
  rules, with a reason, recorded in the audit trail. Off removes it for everyone at once. Back On, people see it for the
  days they have left.

## What it never touches

Real figures, Analytics, Leadership, Home tiles, Needs you, My tasks, Reviews, search, reminders, digests, emails, the
bell, AI requests and spending, exports, backups, the people and department lists, "the organisation's first project",
and the go-live checklist, the first real project step included. None of these needs changing, because the sample's rows
are not in the tables they read. A test proves it: it does every step of the tour, then checks that no real table changed
except the one that remembers each person's 30 days.

## How it is built

**The temporary area.** The migrate step makes a database schema `kainow_sample` from the same migration files, and a
role that can reach only that schema: no table in `public`. The application's account may take on that role and gets no
other new right (D170 stays as it is); no new password. The area is rebuilt when the migration level changes and emptied
when the last copy ends. It has no history to keep and is left out of backups, restores and drills.

**Running it.** The API starts a second, quiet instance of its own application on that schema, through the same
`createApp` options the tests use: no email, no AI, no job queue, no storage, no timers. It has no address of its own.
Requests reach it only through the sample module, after the ordinary sign-in, anti-forgery and organisation checks, and
only for a list of allowed routes. The module replaces the caller with the chosen dummy person of that session's copy.
Each copy has its own dummy people, so Kainow's own access rules keep one person's copy from another's.

**Copies.** One function writes the story in one transaction, with dates counted from today. A copy is dropped as listed
under "When it resets"; a copy left behind is cleared with the last copy that ends.

**Routes for the web app.** `GET /sample` (shown or not, days left, the three roles), `POST /sample/open`,
`/sample/start-again`, `/sample/remove` and `/sample/restore`. The project pages are used as they are; while a sample
page is open their requests go to `/sample/in/<project>/<role>/…`. A request that lost the mark finds nothing in the real data, so
the mistake is harmless.

**Data.** Migration 0068 adds `sample_project_views` (person, first day, removed at) and `sample_project_settings`
(one row, On). In protective read-only mode the sample is closed: "The sample project is closed while Kainow is
read-only."

**Order.** Building starts on top of the look-and-feel and click-to-edit work, once those are on main.

## Light and small

| What | Limit | How |
| --- | --- | --- |
| New packages, containers, scheduled jobs | none | The tour's tooltips are a small part of our own |
| Memory while nobody uses the sample | 0 | The second instance starts the first time someone opens the sample, and stops when the last copy ends (as built) |
| Memory while it is used | under 15 MB more | About 4 MB measured empty; at most 5 database connections |
| Disk | under 30 MB | About 10 MB empty; copies are cleared, and at most 50 exist at once |
| Opening the sample | under 1 second | One transaction |
| Web app at start | under 3 KB more, compressed | The banner, tour and story texts load only when the sample is opened |
| Existing code | no changes to figures, lists, reminders or exports | The sample reuses the real pages and rules |

These are checked before the pull request, on the 4 GB server settings, and reported with the measured numbers. At 50
copies, the next person is told "Many people are trying the sample right now. Try again in a few minutes."

## Checks before the pull request

- Server: the 30 days (first, last and next day), removing and restoring, the switch, external partners refused, each
  tour action and its effect, reset at sign-out, session end and Start again, two people at once who cannot see each
  other's copy, routes not on the list refused, and nothing written to a real table. Backup and restore still pass.
- Web tests and build. Wide and phone screenshots of the card, Home box, banner and all eight steps, Light and Dark.
- The accessibility check over the sample's pages and the tooltips, and the limits above.
- Documents: user guide (chapters 1, 3, 5, 24, 25 and the quick starts, with screenshots), INSTALL.md (the database
  accounts), `CHANGELOG.md`, C141, D193, and one line each in the Product Summary and Permission Matrix.

## Left to the builder

The exact wording of the tour, the names of components, how a request is marked, and the sample's smaller details.

## For the Product Owner to decide

1. **Approach 1**, a private temporary copy for each session. Recommended.
2. **External partners do not see it.** Recommended, to keep the D147 promise exact. The sample holds nothing
   confidential, so showing it to them would be safe if you prefer.
3. **People already using Kainow get 30 days from their first visit after the update.** Recommended; counting from the
   day they joined would give most of them nothing.
