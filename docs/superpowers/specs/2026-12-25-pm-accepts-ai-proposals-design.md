# The Project Manager accepts, edits and rejects AI proposals: design

25 December 2026. For the release after 0.1.0-rc.3. **Status: approved by the Product Owner on 25 December 2026.**

## Why

Today only the Owner or a Sponsor can approve or reject a proposal; the Project Manager can only correct its wording. Some discussions are too technical for the Owner and Sponsors to judge, or of no interest to them, although they are part of the project. Those proposals then wait for someone who cannot decide them. The Product Owner asked that the Project Manager may accept, edit or reject them, and that this is marked.

This changes a basic rule of the Consolidated Specification ("Owner/Sponsor authorises by default"). The documents are updated with it.

## What changes

| | Today | New |
|---|---|---|
| Edit an AI proposal | Project Manager, Owner, Sponsor | The same |
| Reject an AI proposal | Owner, Sponsor | **Project Manager** too |
| Accept (authorise) an AI proposal | Owner, Sponsor | **Project Manager** too |

- **One approval needed** (the default): the Project Manager's acceptance makes the task, decision, question or risk official at once.
- **More approvals needed:** the Project Manager counts as one of them, and one person never counts twice.
- As today: only in Planned or Active projects, and nothing is accepted while a required role is empty. A Deputy cannot accept or reject.
- The Project Manager may reject in groups of repeats too.

## The mark

- On the proposal: **"Accepted by the Project Manager"** or **"Rejected by the Project Manager"**, with name and date. An edit already shows who made it and their role.
- On the task, decision, question or risk made from it, and in the project's History: the same words. The mark stays when the person later leaves the role.
- Someone who is also the Owner or a Sponsor acts as Owner or Sponsor, and gets no mark.
- The Owner and Sponsors can show only what the Project Manager accepted, so they can look it over when they want to. They get no notice for each one.

## The Owner's control

The Owner or a Sponsor can turn this off for a project, with a reason: **"The Project Manager may accept and reject AI proposals"**. It is on unless they do. Turning it off changes nothing already accepted. The Project Manager sees the setting but cannot change it.

## What stays with the Owner and Sponsors

- Proposals written by people, and imported task lists: a Project Manager often writes these, and would be approving their own.
- Changing or withdrawing an authorised decision, changing an authorised task's terms, cancellations, budgets, outputs and accepting a risk.
- So the Owner can still withdraw a decision the Project Manager accepted, as today.

## Approaches considered

| Approach | Trade-off |
|---|---|
| **On for every project; the Owner can turn it off** (proposed) | Works at once where the Owner is not involved. An Owner who wants to decide everything has to turn it off. |
| Off until the Owner allows it, as for deleting records | Stricter, but needs an action from the very people who are not involved. |
| Only for proposals marked "technical" | Closest to the reason given, but somebody has to mark each one, and nothing checks the mark. |

## Known risk

A Project Manager can import notes and accept what the AI found in them, with nobody else looking. The mark, the History, the list for the Owner and the switch make this visible; they do not prevent it.

## How we know it works

- Tests for every role, project state, one and two required approvals, the switch, combined roles and a change of Project Manager while a proposal waits.
- Reviews and Needs you show the Project Manager the proposals they may now decide, and stop when the switch is off.
- The permission matrix, decision register, user guide and release notes say the same.

## Left to the builder

How the role someone acted in is stored, and where the list for the Owner sits among the existing filters.
