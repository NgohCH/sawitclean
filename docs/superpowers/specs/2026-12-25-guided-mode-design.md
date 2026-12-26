# Part A: Spec

## A1. In and out of this release

**In:** Documents page; nine starter templates; versions; approval; Word and PDF export; PM guide in Simplified and Complete modes; reminders and skipping; a warning before Active; a finished example in the sample project; Administrator editing of the starter templates.

**Out, for later releases:** the living document; copying documents with Duplicate project; reading older files into a document; web search suggestions; sharing a project as a template; AI rewriting; parent projects and sub-projects; documents in search or AI answers.

## A2. Rules

1. **Advice, never enforcement.** No document or checklist item blocks anything. Kainow's existing gates (required roles, settled open items) stay as they are.
2. **Who sees what:**

| Role | Documents | PM guide |
| --- | --- | --- |
| PM | Read, write, ask for approval, restrict, skip, export | Read, tick, change |
| Deputy | Read, write, ask for approval, export | Read only |
| Owner, Sponsor | Read, approve, export | Not visible |
| Member, external partners included | Read, unless Restricted | Not visible |
| Audit or Oversight holder | Read, unless Restricted | Not visible |
| Administrator without a project role | Nothing | Not visible |

3. **The guide never leaks.** Mode, phase, ticks and reasons appear in no History, audit entry, search, AI answer, export, Analytics or other person's notice. To anyone but the PM and Deputies the guide's routes answer 404, not 403.
4. **Restricted** is a yes/no mark on a document. When on, only the PM, Deputies, the Owner and Sponsors read it. This includes any approval request about it.
5. **Approval** is for one exact version, follows the project's approval count, and works in Draft, Planned and Active. Approving a version makes the earlier approved one Superseded. A later edit is a new draft; the approved version stands meanwhile.
6. **Skipping** is the PM's deliberate choice, with a reason. The PM and Deputies read the reason. For the charter and scope statement only, the skip and its reason also go in the project's History. A skipped document can be brought back.
7. **Reminders** go only to the PM: one a week per project, listing every document that is due and not settled. They run in Draft, Planned and Active.
8. **Going Active** without an approved or skipped charter or scope statement warns and asks for a reason, then goes ahead. Guided projects only. What was missing and why show in the History to the PM and Deputies only (Product Owner, 26 December 2026).
9. Everything is read-only while a project is Deferred, Closed or archived.
10. The guide and Documents page are for ordinary projects. Parent projects and sub-projects have neither.
11. A project without the guide still has a Documents page. It gets no reminders and no warning.
12. PMBOK is copyrighted and this repository is public. Use the wording in this file. Copy no PMBOK text, tables or figures, and claim no PMI endorsement or compliance.

**Settled** means approved at least once, or skipped.

## A3. Documents

| Key | Title | Mode | Phase on the checklist | Reminders start when the project reaches |
| --- | --- | --- | --- | --- |
| `charter` | Charter | simplified | initiating | initiating |
| `scope` | Scope statement | simplified | planning | planning |
| `closing_report` | Closing report | simplified | closing | closing |
| `stakeholders` | Stakeholder list | complete | initiating | initiating |
| `communications` | Communications plan | complete | planning | planning |
| `quality` | Quality plan | complete | planning | planning |
| `changes` | Change plan | complete | planning | planning |
| `procurement` | Procurement plan | complete | planning | planning |
| `acceptance` | Acceptance record | complete | executing | closing |

The acceptance record is reminded about only at closing, because nobody can finish it on the first day of the work.

### Starter templates

A template is an ordered list of sections: heading, hint, optional example. Hints and examples are **never** put in the document's body. The editor shows them beside the text, so they cannot reach a reader or an export.

**Charter**

| Heading | Hint | Example |
| --- | --- | --- |
| Purpose | Why this project exists and what problem it solves. | Replace the current student portal before the 2027 intake. |
| Objectives | Two to four results you can measure. | 90% of students register online by 1 March. |
| In scope | What the project will deliver. | Online registration and fee statements. |
| Not in scope | What people might expect but will not get. Writing it here prevents most later arguments. | Alumni accounts. |
| Key people | Who is responsible, who decides and who must be consulted. | |
| Main milestones | Three to six dates that matter. | Pilot with one faculty: 15 January. |
| Budget | The amount asked for and where it comes from. If only managers should see it, mark this document Restricted. | |
| Biggest risks | The three to five things most likely to go wrong. | The supplier delivers late. |
| How we will know it succeeded | What the Owner will check at the end. | No paper forms in the March intake. |

**Scope statement**

| Heading | Hint | Example |
| --- | --- | --- |
| Deliverables | Each thing the project hands over. | A tested registration page. |
| Included | The work needed to produce them. | Moving two years of student records. |
| Not included | Work others will do, or nobody will. | Training for branch campuses. |
| Acceptance criteria | How each deliverable will be judged complete. | 500 students can register in one hour. |
| Assumptions | What you believe is true but have not confirmed. | The finance system stays unchanged this year. |
| Constraints | Fixed limits: dates, money, people, rules. | Go live before 1 March. |

**Closing report**

| Heading | Hint | Example |
| --- | --- | --- |
| Results against objectives | Take each objective in the charter and say what happened. | 93% registered online; the target was 90%. |
| Acceptance | Who accepted the deliverables, and when. | |
| Final cost and dates | Planned and actual, with reasons for any difference. | |
| Unfinished work | What remains and who has it now. | |
| Handover | Who runs the result from now on, and what they were given. | |
| Lessons | The most useful things to repeat or avoid. | Book the pilot users a month earlier. |

**The six Complete documents** (heading: hint; no examples)

- **Stakeholder list:** People and groups: everyone affected or able to affect the project. · Interest: what each one wants or worries about. · Influence: how much each can help or stop the work. · How to involve them: inform, consult or decide, and how often.
- **Communications plan:** Who needs what: the information each group needs. · How often: the rhythm for each. · How: the meeting, email or page used. · Who sends it: one named person for each.
- **Quality plan:** Standards: the rules or expectations the work must meet. · Checks: what will be checked, and when. · Who checks: someone other than the person who did the work, where possible. · When something fails: how it is recorded, fixed and checked again.
- **Change plan:** Raising a change: who may ask, and how. · Assessing it: the effect on scope, time, cost and risk. · Deciding: who approves what size of change. · Telling people: who must know, and how.
- **Procurement plan:** What to buy: goods and services from outside. · How suppliers are chosen: quotes, tender or existing contract. · Dates: when each is needed and ordered. · Who manages each supplier: one named person.
- **Acceptance record:** Deliverables: each item handed over. · Accepted by: name and role. · Date: when it was accepted. · Conditions: anything still to be done.

### Filled in when a document is started

| Document | Section | Text |
| --- | --- | --- |
| `charter` | Purpose | The project's purpose |
| `charter` | Key people | One bullet per held role, in the order PM, Deputy, Owner, Sponsor: `- Project Manager: Jane Tan` |
| `charter` | Main milestones | `- Planned end: 1 March 2027`, when the project has one |
| `closing_report` | Final cost and dates | `- Planned end: 1 March 2027`, when the project has one |

All other sections start empty. The body is `## <heading>` lines with the text below each.

## A4. The guide

**Modes:** `simplified`, `complete`, or none. **Phases:** `initiating`, `planning`, `executing`, `closing`.

The current phase is the later of the suggested phase and the one the PM moved to. Suggested: Draft is `initiating` until the charter is settled, then `planning`; Planned is `planning`; Active is `executing`; Closed is `closing`. The PM can open any phase to read it, and can move on with items open.

**Changing mode** keeps every tick. **Turning the guide off** stops reminders and the warning, and keeps ticks and documents.

### Items

`auto`: Kainow ticks it. `manual`: the PM ticks it. `monthly`: the PM ticks it, and it opens again on the first of the month, UTC+8. `required`: a Kainow gate, shown with "Kainow requires this", and it cannot be marked Not needed.

**Simplified (16)**

| Key | Phase | Text | Kind and rule |
| --- | --- | --- | --- |
| `doc.charter` | initiating | Charter approved | auto: document approved |
| `roles` | initiating | Required roles accepted | auto, required: `requiredRolesCheck(rows, today, 'accepted').missing` is empty |
| `doc.scope` | planning | Scope statement approved | auto: document approved |
| `tasks` | planning | Work broken into tasks, with the first ones authorised | auto: at least one live task |
| `milestones` | planning | Milestones set | auto: at least one live task with `is_milestone` |
| `risks` | planning | Main risks recorded | auto: at least one live risk |
| `budget` | planning | Budget approved | auto: at least one `budget_versions` row |
| `status_report` | executing | Status report shared | monthly |
| `on_track` | executing | No task overdue or blocked | auto: there is a live task, and no unfinished one is overdue or blocked |
| `risk_review` | executing | Risks reviewed | monthly |
| `accepted` | executing | Deliverables accepted | manual |
| `open_items` | closing | Every open item settled | auto, required: `readinessOf(await loadClosure(db, id)).ready` |
| `doc.closing_report` | closing | Closing report approved | auto: document approved |
| `lessons` | closing | Lessons learned recorded | auto: at least one live lesson |
| `handover` | closing | Handover done | manual |
| `closed` | closing | Outcome chosen and project closed | auto, required: status is Closed |

**Complete adds (20)**

| Key | Phase | Text | Kind and rule |
| --- | --- | --- | --- |
| `doc.stakeholders` | initiating | Stakeholder list approved | auto: document approved |
| `earlier_lessons` | initiating | Lessons from earlier projects read | manual |
| `contract_needs` | initiating | Contract needs checked | manual |
| `resources` | planning | People and resources planned | auto: at least one resource line that is not cancelled |
| `estimates` | planning | Effort estimated for every open task | auto: there is an open live task, and none lacks `effort_hours` |
| `doc.communications` | planning | Communications plan approved | auto: document approved |
| `doc.quality` | planning | Quality plan approved | auto: document approved |
| `doc.changes` | planning | Change plan approved | auto: document approved |
| `doc.procurement` | planning | Procurement plan approved | auto: document approved |
| `kick_off` | planning | Kick-off meeting held | manual |
| `spending` | executing | Spending checked against the budget | monthly |
| `forecast` | executing | Forecast finish checked against the planned end | monthly |
| `scope_changes` | executing | Changes to scope went through approval | monthly |
| `quality_checks` | executing | Quality checked against the plan | monthly |
| `stakeholders_informed` | executing | Stakeholders kept informed | monthly |
| `team` | executing | Team's needs and workload reviewed | monthly |
| `doc.acceptance` | executing | Acceptance record approved | auto: document approved |
| `suppliers_closed` | closing | Contracts and suppliers closed out | manual |
| `outcome_told` | closing | Stakeholders told the outcome | manual |
| `released` | closing | People and resources released | manual |

"Live" means not deleted and not held; use `liveRecordSql`. A skipped document shows its item as Not needed.

## A5. Exact words

| Where | Text |
| --- | --- |
| Warning, one missing | This project has no approved scope statement. People may start work without agreeing what is included. |
| Warning, charter missing | This project has no approved charter. People may start work without agreeing why, or who decides. |
| Warning, both | This project has no approved charter or scope statement. People may start work without agreeing why, or what is included. |
| Its reason field and buttons | Reason for going ahead · Make Active anyway · Go to Documents |
| Weekly reminder | Library refurbishment: 2 documents to finish: Charter (draft), Scope statement (not started) |
| Weekly reminder, one | Library refurbishment: 1 document to finish: Charter (not started) |
| Empty sections | These sections are still empty: Budget, Biggest risks. You can ask for approval anyway. |
| Stale save | Someone saved a newer version while you were writing. Copy your text, open the newest version and add your changes. |
| Skip an approved document | An approved document cannot be skipped. |
| Tick an automatic item | Kainow ticks this item by itself. |
| Required item not needed | Kainow requires this, so it cannot be marked Not needed. |
| Document item not needed | Skip the document on the Documents page instead. |
| Parent or sub-project | Documents and the PM guide are not available for parent projects or sub-projects yet. |
| Read-only state | Documents and the PM guide are read-only while the project is Deferred, Closed or archived. |
