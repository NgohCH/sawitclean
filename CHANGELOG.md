# Changelog

Each release has a section headed `## X.Y.Z`. The release script (`scripts/release.mjs`) uses that section as the release notes and as the message of the signed tag. It is plain text, because Kainow's Operations page shows it as it stands; the changes of a candidate in detail follow under "Details of …".

## Unreleased

Nothing yet.

## 0.1.0-rc.4

LOOK AND FEEL: NEW SCREENS FOR PROJECT MANAGERS. TELL PEOPLE BEFORE YOU APPROVE THIS UPDATE. Colours, menus and the pages people already use keep their look.
- Projects have a new Documents tab, under More. Parent projects and their sub-projects do not.
- Project Managers and Deputies can have a new PM guide tab. It appears only when the Project Manager turns it on. The New project form asks about it.
- On the review page, AI proposals that say the same thing are shown together, and there is a new button, "Look for repeats".
- Project Managers now see the buttons to accept or reject AI proposals. Read the next part.

DECIDE FIRST: PROJECT MANAGERS CAN NOW ACCEPT AI PROPOSALS
- Until now, only an Owner or a Sponsor could accept or reject what the AI found in notes and discussions. After this update the Project Manager can too, in every project, existing ones included.
- An Owner or a Sponsor can turn this off for a project: Settings, Approvals, "The Project Manager may accept and reject AI proposals". If a project should not have it, ask them to turn it off right after the update.
- What the Project Manager accepted alone, or rejected, is marked so and listed in the project's History.
- Where two approvals are needed, the Project Manager's counts as one.
- People's own proposals, imported tasks and changes to approved work still need an Owner or a Sponsor.

HOW URGENT: INSTALL SOON if you use AI to read notes or discussions. Otherwise it can wait for a quiet time.
- "Report a suspected secret" has never worked on an AI proposal: it fails, and nothing is held. Until you update, report the note the proposal came from instead.
- Until you update, accepting a proposal can record a wording that someone else changed after you opened the page.
- If you wait, everything else keeps working as it does now.

NEW: REPEATED AI PROPOSALS ARE GROUPED
- Keep one of the repeats, or a combined wording that the AI writes and you can edit. The others are rejected in the same step. The one you keep still waits to be accepted.
- Kainow looks for repeats by itself when a reading ends with 20 proposals or more. "Look for repeats" does it when you ask.
- This is an extra, paid request to the AI service, within the spending limits you already set. We estimate about MYR 0.20 for 200 proposals.
- When the AI cannot be used, Kainow compares the wording only, and says so.

NEW: PROJECT DOCUMENTS
- A charter, a scope statement, a closing report and six more, each with its sections ready and hints beside the text.
- Every version is kept. An Owner or a Sponsor approves one, and it downloads as Word or PDF.
- A document can be limited to the project's leadership, or skipped with a reason.
- Enterprise Administrators can change what each document starts from: Settings, Document templates.

NEW: A GUIDE FOR PROJECT MANAGERS
- A checklist, phase by phase, in a Simplified or a Complete version. It is advice and never stops the project. Only the Project Manager and Deputies see it.
- With the guide on, the Project Manager gets a weekly notice of documents still to finish. Making the project Active without an approved charter and scope statement gives a warning and asks for a reason, unless they were skipped.
- Existing projects have no guide until their Project Manager turns it on, in the project's Settings.

BEFORE YOU UPDATE
- Tell Project Managers, Owners and Sponsors about the changes above.
- Check the sender address of Kainow's email. An ordinary one, such as kainow@example.org or Kainow <kainow@example.org>, works as before. A badly written one is now refused instead of repaired.
- Have a successful backup less than 24 hours old, and at least 4 GB free on the server's disk above Kainow's safe level.
- Choose a quiet time and keep the suggested 30 minutes. Kainow pauses changes, makes a backup, and is then unavailable until the new version has started and passed its checks.
- No new setting is needed. The update adds to the database by itself.

AFTER YOU UPDATE
- Send yourself a sign-in code, to check that email still works.
- Coming straight from rc.1 with Kainow's own HTTPS proxy: the updater does not replace the proxy, and the older one has known security weaknesses. In the Kainow folder on the server, run: docker compose --profile proxy up -d --build
- Coming from rc.1 or rc.2? Read the notes of the releases in between too.

ALSO CHANGED
- The review page now opens for everyone who may read it. For a note without a meeting date, it did not open for Members.
- A new AI connection is named after its model, and a saved one can be renamed.
- Kainow now runs on Node.js 26. It comes with the update, so there is nothing to install. Several other libraries are updated too.

KNOWN LIMITS
- Finding repeats was tested with made-up AI answers, not yet with a real AI service. Read a group before you choose, and take out any proposal that is not a repeat.
- The guide's checklist follows common good practice. It has not been checked against a published project management standard.
- Docker has not yet fixed seven known weaknesses in Docker Compose, which the updater contains. Kainow runs it only as a command on the server and never offers it to the network.

Every change in detail: https://github.com/NgohCH/sawitclean/blob/v0.1.0-rc.4/CHANGELOG.md

## Details of 0.1.0-rc.4

- **Project documents (D198, D205).** Every ordinary project has a **Documents** tab, under **More**: a charter, a scope statement, a closing report and six more. Each starts with its sections in place, with a hint and an example beside the text. Every version is kept, an Owner or Sponsor approves one, and it downloads as Word or PDF. A document can be Restricted to the project's leadership, or skipped with a reason.
- **The PM guide (D198).** A checklist for the Project Manager, phase by phase, **Simplified** or **Complete**. It is advice: it never stops the project, and only the Project Manager and Deputies see it. Choose it when you create a project, or later under the project's Settings. Existing projects have no guide until their Project Manager turns it on.
- **With the guide on (D200, D201):** a weekly notice to the Project Manager of documents still to finish; a warning, with a reason asked, when the project goes Active without an approved charter or scope statement; and a note on the Closing tab while the closing report is unfinished. Only the Project Manager and Deputies read in the History what was missing and why.
- **Document templates (C142).** An Enterprise Administrator can change the sections, hints and examples each document starts from.
- **The sample project** shows a finished charter and scope statement, and the guide (D202).
- Migration 0073 (project documents and the PM guide). Nothing to set.
- **Kainow now runs on Node.js 26** (26.15.1, was 22.23.4), the current long-term support version. It comes with the images, so a server needs nothing installed or set.
- **Library updates**: TypeScript 7.1.2 (it only builds Kainow), Nodemailer 11.1.0, NestJS 12.7.6, the Anthropic SDK 1.25.0, docx 9.21.0, mammoth 1.13.1, marked 18.4.4 and Vite 8.4.6. Nodemailer 11 refuses badly written email addresses instead of repairing them; an ordinary `EMAIL_FROM`, such as `kainow@example.org` or `Kainow <kainow@example.org>`, works as before. The accessibility check's `ws` library has its security fix. Nothing to set.
- **The Project Manager may now accept AI proposals, in every project (D203).** Read this before you update. Until now only an Owner or a Sponsor could authorise or reject what the AI found in notes and discussions. After the update the Project Manager of every project, existing ones included, can do it too, until the project's Owner or a Sponsor turns it off: project **Settings**, **Approvals**, "The Project Manager may accept and reject AI proposals". People's own proposals, imported tasks and changes to approved work still need the Owner or a Sponsor. Where two approvals are needed, the Project Manager's counts as one. What the Project Manager accepted alone, or rejected, is marked so and is listed in the project's History; what they accepted can also be filtered on the Work tab. The project page now counts, for each person, the waiting proposals they may decide. Turning it off starts the approvals again on waiting AI proposals the Project Manager had approved; what is already accepted stays.
- **AI proposals that say the same thing are grouped (D204).** The review screen shows repeats together: keep one, in its own words or in a combined wording the AI writes and you can edit, and the others are rejected in the same step. The one you keep still waits for review. Kainow looks for repeats by itself when a reading ends with 20 proposals or more, and **Look for repeats** does it on request. This is one more AI request, or a few for more than 300 proposals; it uses the AI allowance within the usual limits, counted for the person who asked, or for no one person when Kainow read a discussion or minutes by itself, and is estimated at about MYR 0.20 for 196 proposals. When the AI cannot be used, proposals are compared by their wording only, and the screen says so.
- **Migrations 0071 and 0072** come with these two changes. Nothing to set.
- **The review page opens for everyone who may read it.** When the note had no meeting date, the page did not open for people who cannot edit proposals, such as Members. Fixed.
- **"Report a suspected secret" works on AI proposals.** In all releases so far it always failed there, so nothing was held. Until you update, report the note the proposal came from instead.
- **Authorising never records a wording you have not seen.** When someone corrected a proposal after you opened the page, authorising it recorded the new wording without showing it. Kainow now refuses, and asks you to check the wording first.
- **An AI connection is named after its model, and can be renamed (D199).** When you add a connection on a project's **AI** tab, the **Label** starts as the approved name of the model you choose. Type over it to use another name. **Rename** beside a saved connection changes its label later; it asks for a reason, and the label before and after is kept. Migration 0070 (one more kind of connection event). Nothing to set.

## 0.1.0-rc.3

LOOK AND FEEL: ONLY SMALL CHANGES. Coming from rc.2, there is nothing new to learn before you approve this update.
- The button "Correct..." is now "Edit/Correct this", on AI proposals and on imported tasks. It opens the same form.
- On People and access, the number under Projects opens a list of that person's projects and roles.
- The page of a long note shows how many parts the AI will read, and which part it is reading.
- Coming straight from rc.1? Then every page also gets the new look of rc.2. Read the rc.2 notes and tell people first.

HOW URGENT: INSTALL SOON if you use AI on long notes, or if you use OpenAI. Otherwise it can wait for a quiet time.
- Long notes: until you update, a very long note can fail on every try, and each try costs money.
- OpenAI: until you update, Kainow can show AI costs lower than what OpenAI charges.
- If you wait, everything else keeps working as it does now.

NEW: AI READS LONG NOTES IN PARTS
- A note of more than 50,000 characters is read in parts, and the proposals come together in one list.
- If reading stops partway, the finished parts are kept. "Continue" reads only the rest. "Review what was found" opens the proposals so far, marked as incomplete.
- Each part is a separate, paid request to the AI service, within the spending limits you already set.
- Long discussions are read in the same way.

NEW: SEE WHO WORKS ON WHAT
- Enterprise Administrators can open each person's projects and roles on People and access. Audit, Oversight and Leadership access is listed too.
- Search there also finds a project or a role. Type a project's name to see everyone in it.
- It shows names and roles only, never what is inside a project.

BEFORE YOU UPDATE
- Have a successful backup less than 24 hours old, and at least 4 GB free on the server's disk above Kainow's safe level.
- Choose a quiet time and keep the suggested 30 minutes. Kainow pauses changes, makes a backup, and is then unavailable until the new version has started and passed its checks.
- No new setting is needed. The update adds to the database by itself and changes no existing records.
- From rc.2, the server normally downloads the new version ready-made. From rc.1, the server builds it beforehand, while Kainow keeps running, which can take up to an hour.

AFTER YOU UPDATE
- Coming from rc.2: nothing to do.
- Coming straight from rc.1 with Kainow's own HTTPS proxy: the updater does not replace the proxy, and the older one has known security weaknesses. In the Kainow folder on the server, run: docker compose --profile proxy up -d --build

ALSO CHANGED
- The update from rc.1 no longer stops with "build_failed". Rc.1 can be updated straight to this release.
- Building a new version on your own server is more reliable.
- AI costs for OpenAI's newer models now include the higher price OpenAI charges for text it saves for reuse. Estimates go up slightly. Costs already recorded stay as they are.
- The library that sends Kainow's email has its latest security fixes, as a precaution. Several other libraries are updated too.

KNOWN LIMITS
- Reading long notes in parts, and the new OpenAI cost figures, were tested with made-up AI answers, not yet with a real AI service. Check the first long note you read this way, and compare the first month's cost with your OpenAI bill.
- Docker has not yet fixed seven known weaknesses in Docker Compose, which the updater contains. Kainow runs it only as a command on the server and never offers it to the network.

Every change in detail: https://github.com/NgohCH/sawitclean/blob/v0.1.0-rc.3/CHANGELOG.md

## Details of 0.1.0-rc.3

- **Updates can be built on the server again.** The build used an option that the Docker tools inside the updater do not know, so the update from v0.1.0-rc.1 to v0.1.0-rc.2 stopped before installing, with `build_failed` and nothing changed. The build no longer uses it, so the updaters of rc.1 and rc.2 can build this release. Two automatic checks guard this, one of them by building a release from inside the updater.
- **AI finds decisions and actions in long notes too (D195).** A note of more than 50,000 characters is now read in parts of about 30,000 characters, and the proposals come together in one list. Before, the AI's answer was cut off, so a long note failed on every try and each try was paid for. The note page says beforehand how many parts there are, and shows which one is being read. When reading stops partway (the allowance runs out, or the AI service does not answer), the finished parts are kept: **Continue** reads only the rest, and **Review what was found** opens the proposals so far, marked as incomplete. Every part is an AI request of its own, within the same limits. Shorter notes are read in one request as before; only when that answer is cut off are they read in halves instead of being asked for again. Long discussions are read in parts in the same way.
- Migration 0069 (the parts of a long note). Nothing to set.
- **Building on the server makes each image once.** Three services built the same image at the same time and could clash, which failed the build of an update now and then. `compose.yaml` now has one service build each image. Nothing to set.
- **"Correct…" is now "Edit/Correct this"**, on an AI proposal and on an imported task. It opens the same form as before.
- **People and access shows each person's projects and roles (D196).** The number in the Projects column now opens into a list: each project not yet Closed, the person's role there, and whether it is on hold or starts later. Audit, Oversight and Leadership access is listed too. Search also finds a project or a role. For Enterprise Administrators only, as before; it shows no project content.
- **OpenAI costs are no longer counted too low (D197).** GPT-5.6 and later charge 1.25 times the input price for text they save for reuse. Kainow counted it at the normal price, so the input part of a cost could read up to 20% too low. It now uses the model's cache-write price, or 1.25 times the input price where that is 0. Estimates go up slightly. Nothing to set; costs already recorded stay as they are.
- **The email library has its latest security fixes.** Nodemailer 10.6.8 to 10.6.11 stop a specially written address from sending an email to another domain than the one it seems to name. Kainow's own address checks gave no such case in our tests, so this is a precaution. Nothing to set.
- **Small library updates**: NestJS 12.7.3, the Anthropic SDK 1.23.0, docx 9.17.0, Nodemailer 10.6.11, pg-boss 12.43.0, Vite 8.4.4, the React types 19.3.4 and CodeQL's action 4.39.7. pg-boss changes its own tables by itself when the worker starts; waiting jobs are kept. Nothing to set.

## 0.1.0-rc.2

LOOK AND FEEL: CHANGES ON EVERY PAGE. Tell people before you approve this update.
- Text is smaller. Everyday text goes from 16 px to 12 px.
- Pages are a warm off-white, with white rounded boxes and pill-shaped buttons, in every colour scheme.
- People who have not chosen a colour scheme see Crimson instead of Red, unless your organisation has set its own colour. A scheme somebody chose is kept.
- On settings pages, press a value to change it. Lists, such as Holidays, keep their Change button.
- The chart boxes on Home open as tables. Press "Show as a chart" to see the chart.
- On Analytics, a breakdown opens right under the figure you press.
- On a wide screen, Operations, My profile and the settings pages show their boxes two to a row.
- In a project's header, "Stages" is now called "Type of project".
- The menus and the steps of everyday work stay the same.
- There is no switch back to the earlier look. Choosing the Red scheme brings back the red colour only.

HOW URGENT: INSTALL SOON if you use Kainow's own HTTPS proxy. Otherwise it can wait for a quiet time.
- This release replaces parts of the HTTPS proxy and of the updater that had known security weaknesses.
- If you wait, Kainow keeps working as it does now. The proxy is the part other computers connect to, so do not leave it on the older version for long.

NEW: A SAMPLE PROJECT TO PRACTISE ON
- Everyone from your organisation sees a made-up project, marked Tutorial, for 30 days, with a guided tour of eight steps. People who already use Kainow get their 30 days from their first visit after the update.
- What a person changes in it is only theirs, and is cleared when they sign out. It sends no email, uses no AI and is not counted in any figure.
- Anyone can remove it from their own view. An Enterprise Administrator can turn it off for everyone under Settings, Work rules, Sample project.
- External partners do not see it.

BEFORE YOU UPDATE
- This is the first update from one Kainow release to another. Try it on a test server first if you have one.
- Have a successful backup less than 24 hours old, and at least 4 GB free on the server's disk above Kainow's safe level.
- Choose a quiet time and keep the suggested 30 minutes. Kainow pauses changes, makes a backup, and is then unavailable until the new version has started and passed its checks.
- No new setting is needed. The update adds to the database by itself and changes no existing records.
- This update is built on your server beforehand, while Kainow keeps running. That can take up to an hour.

AFTER YOU UPDATE
- If you use Kainow's HTTPS proxy, the updater does not replace it. In the Kainow folder on the server, run: docker compose --profile proxy up -d --build
- Tell people about the new look and the sample project. The user guide has new pictures.

ALSO CHANGED
- Later updates can download signed, ready-made copies of Kainow instead of building them on your server.
- Kainow opens fewer database connections, so the database needs less memory.
- The About page explains what Kainow does and how it protects your information.
- The name Kainow in the side menu opens Home.
- Boxes that scroll their own text can now be reached and scrolled with the keyboard in every browser.
- The install guide is corrected after the first clean install on a Linux server.

KNOWN LIMIT
- Docker has not yet fixed seven known weaknesses in Docker Compose, which the updater contains. Kainow runs it only as a command on the server and never offers it to the network.

Every change in detail: https://github.com/NgohCH/sawitclean/blob/v0.1.0-rc.2/CHANGELOG.md

## Details of 0.1.0-rc.2

- **Install guide corrected from the first clean install on a Linux VM.** INSTALL.md now checks the VM's internet access and clock before Docker, gives Ubuntu the whole system disk, says how to open Kainow on a server without a screen, creates both key files without Node.js, and names the right place for the setup link (printed by the invite command) and for project invitation links (the worker's log). `.env.example` has a line for `KAINOW_BACKUP_DIR` and shows the current database memory defaults. No change to an installation that already runs.
- **A new look on every page (D191).** A warm off-white page with white, rounded cards, pill-shaped buttons and one typeface, the same in every colour scheme and in Dark. Text is smaller throughout: body text is 12 px instead of 16 px, and nothing is under 9 px. The gap between summary boxes is doubled (24 px instead of 12 px).
- **Crimson is the default colour scheme (D191).** Everyone who has not chosen a scheme sees Crimson instead of Red, unless the organisation has set its own colour. A scheme somebody chose is kept.
- **Two columns where one wasted space (D191).** On a wide screen Operations, the settings pages, the Go-live checklist, the Setup guide and My profile show their boxes two to a row. Tables keep the full width, in boxes of their own on Operations: Backup runs, Update history and Restore drill records.
- **Press a setting to change it (D192).** On the settings pages each value has a line of its own; pressing it turns it into its entry in place, instead of opening the whole box's form with a **Change…** button. Settings that affect each other, such as the storage warning and critical levels, open and are saved together. Lists and actions keep their button.
- **Charts open as tables (D194).** The chart boxes on Home, and the risks chart on a project's Overview, now show their numbers as a table first. The link in each box says what it will do: **Show as a chart**, then **Show as a table**. Before, it read "Show as a table" whichever was showing.
- **Shorter boxes in forms.** A one-line box is 32 px tall instead of 36 px, date boxes and choices in a form included, and no longer grows when the box beside it has a line of words under it (Invite someone, for example). Compact spacing and touch screens keep their height.
- **A breakdown on Analytics opens under the figure you press.** It lies over the rows right below it, and the page moves up when it would open off the screen. Before, it appeared under the whole table, out of sight when the table was long. Close it with its link, Escape or a press elsewhere.
- **Links in tables stand level with the words beside them**, and the rows are lower. Column headings line up too, whether or not the column can be sorted.
- **Two accessibility fixes.** With Compact spacing the number links in Home's tables are far enough apart again. The boxes that scroll their own text (draft minutes, the comparison of two drafts and the action-item email preview) can be reached and scrolled with the keyboard in every browser.
- **A sample project to try Kainow on (D193, C141).** Everyone from the organisation sees "Sample project: Library refurbishment", marked Tutorial, for their first 30 days: on Home while they have no project, on Projects and in the side menu. They can use it as the Project Manager, the Owner or a Member, with an eight-step guided tour. What they change is only theirs and resets when they sign out. It is counted nowhere, sends no email and uses no AI. Anyone can remove it from their view sooner; an Enterprise Administrator can turn it Off under Settings › Work rules. External partners do not see it. **People already using Kainow get their 30 days from their first visit after the update.**
- Migration 0068 (the sample project's switch and each person's 30 days). `migrate` also makes a database schema `kainow_sample` and a role of the same name that can reach only that schema (INSTALL.md, "The database accounts"); backups leave it out. Nothing to set.
- **About Kainow says what Kainow does.** The page now starts with what Kainow is for, what AI adds, that it works in full without AI, that most features live inside a project, and how it handles governance, confidentiality and role-based access. The version, licence and source code follow; the copyright line is last.
- **A project's header no longer shows "Stages" beside "Stage".** The first is now called **Type of project**, as in the new-project form; **Stage** is where the project is now.
- **The name Kainow in the side menu opens Home**, as the logo in the top bar does.
- **Ready-made images: installs and updates no longer compile Kainow on the server (theme G, C140).** For each release GitHub builds the app, ops, updater and proxy images and publishes them on `ghcr.io/ngohch`, and the Product Owner signs their fingerprints with the release key as a second tag, `images/vX.Y.Z` (`scripts/release-images.mjs`; `docs/operations/releasing.md`). The updater checks that tag against the installation's own `release-signers`, downloads the images by fingerprint and names them for the release; when a release has no such tag, or the images cannot be downloaded within 40 minutes, it builds them as before. An images tag that fails the check ends the update instead. `KAINOW_RELEASE_IMAGES` in `.env` chooses `pull` (the default), `pull-only` or `build`. First installs, hand updates and restores use `scripts/use-release-images.sh vX.Y.Z`, then `docker compose up -d` (INSTALL.md, "Install", step 2). The recommended server size is unchanged.
- **Security fixes in the updater and proxy images.** The updater image now has Docker's command-line tool 29.10.2 and Compose 5.8.1; the proxy image has Alpine's latest security fixes, and its Caddy is built with patched copies of two libraries.
- **The API holds fewer database connections.** Everything in the API that hands work to the worker (AI extraction, analysis and assist, the email nudge and the shared-item nudge) now shares one queue client of at most 3 connections. Before, each started its own, with up to 10 connections each; the load test saw 26–41 connections in all, and each costs the database memory.

## 0.1.0-rc.1

- First release candidate of the v0.1.0 test release, published as a GitHub pre-release from the public repository NgohCH/sawitclean. Installations check this repository for updates and install only a release whose signature verifies against their trusted signers file.
- Release candidates are named vX.Y.Z-rc.N and are offered only to installations that are themselves on a candidate; the final v0.1.0 follows once the candidates have been tried.
- The web app has an "About this test release" page with the known issues and where to send feedback.
- Everything listed under "Unreleased" in CHANGELOG.md is part of this test release: https://github.com/NgohCH/sawitclean/blob/v0.1.0-rc.1/CHANGELOG.md

## Details of 0.1.0-rc.1

Listed under "Unreleased" when 0.1.0-rc.1 was published.

- **The web app starts with less to load.** Administrator screens (People, AI, Analytics, Operations, the settings pages and the like), Leadership and the contract register are now loaded the first time they are opened, not at sign-in: 1,416 KB loaded at start instead of 1,755 KB (400 KB instead of 505 KB compressed). If a tab left open across an update opens such a screen, it reloads once to pick up the new release; should that fail, the screen says so and offers to reload.
- **A smaller image.** The image no longer carries the Alpine (musl) build of the PDF library's canvas package, which a Debian image never loads (32 MB less in each of the app, ops and updater images). Reading PDFs is unchanged.
- **The updater's crontab line runs two minutes after the storage check** (`2-59/5` instead of `*/5`, INSTALL.md, "Updates"), so their two short-lived containers never start together on a small VM. A crontab with the old line works as before.
- **The web app downloads a quarter as much, once.** The build now writes brotli and gzip copies of its scripts and style sheets, and Kainow sends them to browsers that accept them (about 440 KB instead of 1.8 MB on a first visit, without the proxy profile too). The files under `/assets/` have a content hash in their names and are now kept by the browser for a year, so later visits fetch none of them; `index.html` is always checked again, so a new release is picked up at once.
- **Installs and updates need less memory.** Building Kainow's image (which an install and every update do on the server, while Kainow keeps running) no longer compiles the tests, and compiles the server only after the web app, so the two never run at once. On the development PC the build's extra memory fell from about 1.0–1.3 GB to 0.6–0.8 GB, in the same time; the image itself is unchanged.
- **The worker is quiet while there is nothing to do.** Job queues now wake their workers through the database's LISTEN/NOTIFY when a job arrives, instead of every worker asking every half second or two. An idle worker now makes about 5 database transactions a second instead of about 30, which matters on a small or burstable VM. Workers still check every few seconds as a backstop, so no job is missed.
- **A faster Work tab.** Migration 0067 adds two indexes: the Work tab no longer reads every task of the organisation once per listed task to find its follow-up (its query went from 14.6 ms to 1.0 ms on the load-test data, and the gap grows with the number of tasks), and a project's decisions are found without reading every decision. Indexes only; no data changes.
- **The recommended server is now 2 virtual CPUs and 4 GB of memory** (it was to start from 4 and 8 GB), for up to about 200 people (INSTALL.md, "Recommended VM size"; PREFLIGHT.md). The Hyper-V steps in INSTALL.md make a VM of that size.
- **Smaller database memory settings.** PostgreSQL now starts with settings that fit a 4 GB VM (`shared_buffers` 256 MB instead of 2 GB, `effective_cache_size` 1 GB, `work_mem` 8 MB, `maintenance_work_mem` 64 MB, 128 MB of shared memory). INSTALL.md, "Database memory", has a table of values for 2, 4, 8 and 16 GB VMs. An installation that never set these in `.env` gets the new values at its next start; to keep the earlier ones, set them in `.env` first.
- **A Crimson colour scheme.** Customise and My profile offer Crimson beside Red, Teal, Blue, Plum and Slate: a crimson accent on a warm off-white page with white cards, a charcoal dark side menu with pink group headings, Inter type with heavy headings, rounded cards, pill-shaped buttons, tabs and stages, and a soft glow on the main button. Dark has a charcoal version. The default look and the other schemes are unchanged.
- **A press on Post in a discussion no longer misses.** A thread now opens with its analysis status, its Settings › AI line and the project already in place, so nothing above the message box moves down while the page loads (it moved by 28 px or more, and a quick press on Post could land beside the button in Safari's engine).
- **Limits for reading uploaded Excel files.** A task list imported from .xlsx is now read within the same time and memory limits as a contract upload, away from the rest of Kainow; a file that needs more than that is refused with a plain message.
- **Making the Linux VM on Hyper-V.** INSTALL.md has a new section for a Windows host: making the VM (2 CPUs, 4 GB, an 80 GB disk and a 100 GB backup disk, the Secure Boot template Ubuntu needs), installing Ubuntu, taking out the ISO, connecting over SSH, preparing the backup disk and setting the time zone. The Linux VM steps also say what to do when `apt-get` times out on a country mirror, and how to check that Docker is running.
- **The release key is published.** `release/release-signers` lists the key `kainow-release` (fingerprint `SHA256:h5VwbIvGyRnUGGUmYoeLquBd02mqT2eH0ITMD7kymHc`), and INSTALL.md shows the same key to compare against.
- **Ubuntu 26.04 LTS (D157).** INSTALL.md and PREFLIGHT.md now name Ubuntu Server 26.04 LTS for the Linux VM, and `Ubuntu-26.04` inside WSL on a Windows VM, instead of 24.04. The commands are unchanged; `docker compose version` now prints v5 or later.
- **Upload existing contracts from Excel (D185, C139).** On the Contracts page, a handler chooses **Upload contracts**, downloads a template, fills in contracts and their obligations, and sees every row checked before anything is saved. Only a title, category, counterparty, owner and one date are always needed; a fixed period also needs its end date. Kainow fills in the rest where it safely can and shows what it filled in. Rows that need fixing can be downloaded as a file with the reasons. One file holds up to 500 contracts and 2,000 obligations (.xlsx, 2 MB). The person who uploaded it can undo an upload for 7 days, as long as nobody has changed its contracts.
- **Contract dates (D185).** "Start date" on the contract screens is now **Effective date**, and it can differ from the signed date. **Mark signed** has a **Signing date not known** box, and the date can be added later. A withdrawn contract no longer reserves its Reference.
- **A contract's Review date now sends reminders (D186).** A signed, open-ended contract with a Review date gets a Review made by Kainow, with the same reminders as any obligation. It goes to the new PIC when the contract's PIC changes, and so does an open Renewal decision made by Kainow, which used to stay with the previous PIC. **Existing contracts with a Review date get theirs on the first daily run after the update. A Review date already past is due that day**, so owners and PICs may get reminders they did not get before.
- Migration 0066 (contract uploads, the "Before Kainow" term, and References of withdrawn contracts).
- **People and access (D180).** The Settings page that was called Administrators is now **People and access**: one table of everyone who can use Kainow, from the organisation and outside it, with tiles and filters (where from, account state, search) and a new Projects column (how many projects each person works in today).
- **Table views (D181).** Needs you, Home's lists, a project's Discussion and people's Proposals can each be shown as a table (Proposals as a compact table, one line each); tables are now the default for My tasks, Needs you, Home's lists, Discussion and Proposals, and anyone can switch back to the board or list, saved per person. Fixed with it: a table title no longer repeats its box title, contract numbers and dates no longer break mid-value, and a sub-project with no lead shows a short "No lead" label.
- **Analytics trends side by side (D182).** The Analytics trends are shown as boxes three across on a wide screen, two on a tablet and one on a phone, with shorter week labels, instead of one long column.
- **Analytics trends as lines (D183).** Each Analytics trend is drawn as a line over the weeks, with a scale, the total for the period and the latest week, instead of a list of bars.
- **"About these figures" on the right (D184).** The fold under Analytics panels and a project's figures sits at the right edge in plain weight, so it is no longer mistaken for a section heading.
- **Fixes from the system audit of 9 December 2026 (D187–D190).** Sign-in: wrong emailed codes now use up the code rather than locking the account, at most 4 codes per account an hour, and a Microsoft or Google sign-in is never blocked by wrong codes (D187, approved by the Product Owner; new migration 0065, an index only). Groups of changes are made by Kainow only, and "Approve all" approves only what belongs to the group (D188). Extending an Audit or Oversight grant needs a second person; the request can name anyone eligible in the organisation (D189). A second authoriser is told it was already authorised; refusals show inside side panels; Deadline review no longer sends dates nobody pressed; the idle warning shows above open panels; Needs you counts each task once; confirmations before declining an invitation or removing a domain; and about fifty smaller fixes to wording, busy states and phone layout (D190).
- **One design system and calmer page layouts (D174, D175, D176).** The same type, spacing and colour on every screen: 16 px everyday text, one set of buttons, tables, boxes and notices, one danger colour for destructive actions, one link colour, and no success shown in the accent. The project Overview and the task page have a main column and a facts panel; project tabs show the main ones and put the rest under **More**; the Overview's Approvals, Owning department, Record deletion and Action-item email moved to the project's Settings tab, and its history to a new **History** tab. Proposals from people, the Timeline list, Projects on a phone, the charts and the Organisation settings page are re-laid out. In Dark the side menu is neutral for every colour scheme, with the current item filled in the accent colour. Boxed tabs may wrap to two rows at window widths of about 1024 to 1100 px. Nothing is added to what people may do, and the words stay except "More", "Manage this project", "History" and a date-in-words hint under date boxes.
- **Setup guide for the first Enterprise Administrator (D173).** After **Finish setup**, Kainow opens a Setup guide: every line from install day to go-live in the four stages of `PREFLIGHT.md`, ticked from what Kainow can see (the go-live checklist, Operations, AI settings), with the 14-day countdown for the first backup. Lines done in Kainow open their page, which offers **Back to the setup guide**. The keys' recovery copies and the HTTPS sign-off are confirmed on the guide, recorded with who and when and in the audit trail. The guide stays in the side menu until the go-live checklist closes.
- **Backups on a new installation: 14 days to set them up (D171).** No warning band and no urgent notice for the first 10 days after the organisation is registered; the Operations page shows the due date. From day 10 each Enterprise Administrator gets one reminder a day; from day 14 the urgent notice and the warning band follow, as before. Updates are still refused until a backup succeeds.
- **Pre-flight checklist (`PREFLIGHT.md`).** A tick list for installing Kainow: before you install, install day (including `KAINOW_APP_DB_PASSWORD`), within 14 days, and before go-live.
- **Project setup guide and requests for an Owner or Sponsor (D172).** A person who has never been a Project Manager is taken from **New project** into a four-step guide (define the project, assign responsibility, first commitments, review) that saves as it goes, can be left and resumed from the Overview (**Continue setup**) or hidden, and ends by listing what is still missing before the project can be Planned. Everyone else keeps the plain form, which links to the guide; Enterprise Administrators always get the plain form. A Project Manager or Deputy, who cannot invite an Owner or Sponsor, can **Ask for an Owner or Sponsor** (in the guide and on the People tab); Enterprise Administrators, and the Owner for a Sponsor, see it under Needs you as "Appoint an Owner: suggested …" and answer it with **Invite them**. The People tab now explains the difference between Owner and Sponsor. Nothing is authorised by the guide. New migration 0063; no new setting.
- **New required setting `KAINOW_APP_DB_PASSWORD` (D170).** api and worker now log in to PostgreSQL as `kainow_app`, a limited account that cannot change the database structure or rewrite the audit trail, instead of the superuser. `migrate` sets the account up at every start. Add the setting to `.env` before installing this release: the updater refuses the release until it is set. See INSTALL.md, "The database accounts". The go-live checklist does not close while api runs as the superuser.
- New look and navigation (D128): a side menu (Home, My tasks, Reviews, Projects and, for those who may use them, Leadership, Analytics, My AI use, Resource catalogue, Settings, Operations and Security review), a slim top bar, and a person menu with Customise, colour scheme, light or dark and Sign out. Home starts with a "Needs you" queue grouped by urgency (overdue, review and decisions, blocked, due soon and risk reviews). New pages: My tasks and Reviews.
- Settings hub (D128): the Enterprise Administrator's header links are now one Settings page of boxes, each showing the setting's current values and whether it is set up, needs attention, is failing or is not in use; every setting has its own page with "At a glance" first and a Change button per setting.
- Projects: a project header (name, state, departments, Project Manager and warnings) above binder tabs on every tab; Notes & discussion is now three tabs, Discussion, Notes and Proposals; the AI review screen opens inside the project.
- Colour schemes (D129): Red (the default), Teal, Blue, Plum and Slate, and light or dark, chosen in the person menu. An Enterprise Administrator can set the organisation's own colour, which becomes the default; Kainow refuses a colour that cannot carry white text. State colours never change and always come with a word and a symbol.
- Correcting a proposal (D130): a reviewer can change an AI proposal's type, wording, owner and due date beside its source, with a reason when the type changes; everyone sees who changed what and why in its Change history, ending with the AI's original.
- Stage templates (D131): seven ready-made stage lists (General, Software development, Product sales, Research project, Syllabus development, Marketing campaign, Event) chosen as the type of project when it is created; the Enterprise Administrator manages templates, and the Project Manager, Owner or Sponsor can add, reorder or retire a project's own stages (at most 20 in use), with a Change history in the project's Settings. Existing projects keep their five stages (as General).
- **Analytics progress CSV: a new Stage template column after Status.** Every later column moves one place to the right; adjust any spreadsheet or script that reads the columns by position.
- Proposals tab: lists the AI's proposals from discussions as well as from notes, each only to people who may read the source.
- Task page (D133): every task opens on its own page, with an optional description (up to 4,000 characters), what its status means, why it is blocked, its source, its proposal, its history and the same actions as in Work. Links to tasks open it; old addresses still work.
- My profile (D134): your details, department, projects and roles now and before, and how Kainow looks for you, in the person menu. The department is information only and gives no access.
- Tab style (D135): Boxes, Grey dividers or Tinted dividers, chosen by each person.
- Proposals, sources and records link to one another, to the exact passage or message (D136).
- Stages can be renamed, with a reason (D137). Projects shows Current projects first and a History of Deferred and Closed ones; a stage stops on the day its project is deferred or closed (D138).
- **"Due soon" now means up to seven working days ahead by the project's calendar, everywhere the words appear (D139); counts in the figures can change.** The reminder emails are unchanged.
- Duplicate project (D140): a Project Manager starts a new Draft project from an existing one, reviewing everything carried over before anything is created; and an Owner or Sponsor can authorise several proposals at once. A copy says that its proposals wait until it is started, and the page says when an open credential case stops a copy. A credential case names the projects its project was copied to or from.
- Home and My tasks are grouped by project, with a choice to group My tasks by due date (D141).
- The first resource catalogue item can be added with a new category in the same form.
- Two stage names that clean to the same text can no longer stop a credential from being removed.
- Four migrations: 0036 (interface), 0037 (stage templates), 0038 (project stage changes) and 0039 (a credential in a long stage name, correction reason or AI connection name can always be removed).
- Two more migrations: 0040 (task descriptions, a person's department, stage renames, and a unique rule that cannot stop cleaning) and 0041 (where a project and its proposals were copied from).
- **Gantt chart, forecasts and the critical path (D145).** Tasks can have a planned start and "start after" up to 20 other tasks of their project (C120). Each project's Timeline has three views, Gantt (first), Bars (the D132 bars, unchanged) and List, remembered per person: the Gantt shows each task's bar, Kainow's forecast when it differs ("Forecast: 4 working days late"), arrows for the links, the critical path ("◆ Critical") and how far other tasks can slip, with week, month or quarter zoom and a text summary for screen readers. Forecasts are never commitments and never change due dates, reminders, overdue labels or dashboards; **Reschedule** sends the forecast dates as one batch for the Owner or Sponsor to approve in one click ("Approve all"), from the Timeline or Needs you. The Overview shows "Forecast finish … (planned end …)". A parent project's Gantt has one row per sub-project. Four migrations: 0047 (planned starts and links), 0048 (a shared item's planned start), 0049 (the forecast's version number) and 0050 (the reschedule change).
- Timeline bars (D132): each project's Timeline tab shows its stages as bars on a date axis with a Today line, and markers for task due dates, risk reviews, resources needed by and the planned end; read-only, built only from recorded dates, with a text summary for screen readers.
- The header no longer runs off the screen at 375 px; "Skip to content" moves to the page's content instead of going to Home.
- Releases are tags signed with the Product Owner's release key; an installation installs only a release whose signature verifies against its own trusted signers file (D119).
- Kainow checks for new releases daily, and an Enterprise Administrator can choose Check now; a new release notifies every Enterprise Administrator (D120).
- An Enterprise Administrator approves one release at a time, with a reason and a start time at least 15 minutes ahead; everyone active is emailed and sees a banner until it starts (D121).
- The updater (a cron-started container) prepares and builds the approved release while Kainow runs, then at the approved time takes a pre-update backup in read-only maintenance, migrates, restarts and checks health; a failure before the migration goes back by itself (D122).
- After a failed migration Kainow shows a fixed notice page, and the server operator's `recover` command restores the pre-update backup with the previous version (D123).
- A repeatable load test for 200 registered / 10 concurrent people, with its first result (`docs/operations/load-test.md`).
- Supported browsers: an automated smoke run, a Safari check by hand and the browser matrix (`docs/operations/browser-matrix.md`, D124).
- Installation: local changes now go in `compose.override.yaml` (never `compose.yaml`); `.env` gains the updater's `KAINOW_INSTALL_DIR`, `KAINOW_UID`, `KAINOW_GID` and `DOCKER_GID`; go-live step 13, Schedule the updater. `backup-cli.js` exits 3 when another backup, drill or restore holds the lock.
