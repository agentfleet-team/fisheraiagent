---
section: "2.1"
ids: ["CP-01"]
heading: "Life Force 8 (CP-01) — source `KNOWLEDGE.md` §A1, menu 3, S20"
sha256: bf8786f2d96979ab636aa854cbca7305565d858a8e9072561ea4b400c76fdb3a
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
Source confidence: HIGH for the eight items (page https://www.phoneburner.com/blog/how-to-apply-the-life-force-8-for-better-selling, article 2025-08-12); the book (Drew Eric Whitman, *Ca$hvertising*) was not opened.

Definition (verbatim): "eight biological desires a message can lead with."

| id | name (verbatim from the source list) | use_when (generic) | avoid_when |
|---|---|---|---|
| 1 | survival, enjoyment of life, life extension | the brief is about living well, energy, longevity of an experience | never as a health or efficacy claim without a supplied source (see 2.13) |
| 2 | enjoyment of food and beverages | the brief is about a dish, a drink, a taste, a meal | — |
| 3 | freedom from fear, pain, and danger | "only when the sentence is about safety" (verbatim) | do not agitate fear the brief did not name |
| 4 | sexual companionship | only when the brief is explicitly about a couple or romance; "even then prefer food or social approval" (verbatim) for family-oriented brands | any family or child-oriented brief |
| 5 | comfortable living conditions | comfort, ease, home, rest, convenience of use | — |
| 6 | to be superior, winning, keeping up with the Joneses | status, premium choice, being first to try | never a ranking claim ("第一/最強/唯一") without evidence |
| 7 | care and protection of loved ones | family, parents, children, treating someone | — |
| 8 | social approval | friends, team, the person who must pick the place, sharing | — |

Selection rules (verbatim unless marked):
- "every poster leads with one."
- "Offer the best three for this sentence, each with a one-line reason. Do not show all eight." (internal; in AgentFleet the engine decides and never shows the names, rule 45)
- "Decide and state it when the sentence can only be one of these three. Ask when two of them fit." [AgentFleet: decide; record the pick internally]
- "A discount does not add a ninth desire."
- "the broth is the proof, not a second desire." [neutralised: the product detail is the proof, not a second desire]
- FAB link (§A10): "Feature is the fact; advantage is what the fact does; benefit is the life force."
- Check S20: "Life-force digit is one of the three that were offered, and the headline leads with that desire rather than with a second one."
- Category defaults [neutralised from "for this shop the usual three are (2), (7), and (8)"]: the tenant profile may set `lf_defaults` (for example a food brand: 2, 7, 8). Engine default when unset: choose from the brief.
