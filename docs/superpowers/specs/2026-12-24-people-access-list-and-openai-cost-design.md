# Each person's projects and roles, and OpenAI cache-write costs

24 December 2026. Both approved by the Product Owner ("Yes, build both"). Decisions D196 and D197.

## People list (D196)

**Why:** the Product Owner needs "a way to know who is in kainow, under which project, or role".

**What:** on People and access, the Projects column opens (like Role holders in All projects) into one line for each role: the project's name, linked to its People tab, the role, and its state when it is not simply Active (Starts later, On Hold, Suspended). Audit and Oversight access and Leadership access are listed too. Search also matches project names, roles and access.

**Rules:** projects not yet Closed; roles and access that have not ended. Enterprise Administrators only, as before. Names, roles and states only: never a project's content.

**Not included:** a page per person, an export, changing roles from this list.

**Approaches:** a page per person (one more click and a new screen to learn); a separate report (repeats the table); opening the existing column (chosen).

## OpenAI cache-write costs (D197)

**Why:** for GPT-5.6 and later, OpenAI charges 1.25 times the input price for tokens it writes to its cache, by itself, on requests of 1,024 tokens or more. Kainow counted them at the input price, so the input part of a cost could read up to 20% too low.

**What:** read `prompt_tokens_details.cache_write_tokens`. Price it at the model's cache-write price; where that is 0, at 1.25 times its input price. The same price bounds the estimate made before a request. The hint on the price form is corrected. Costs already recorded are not changed.

**Approaches:** ask every administrator to correct the price (easily missed, and a price of 0 would make the cost read far too low); change stored prices in a migration (changes a price someone approved); price 0 as 1.25 times input (chosen).
