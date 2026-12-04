---
section: "3.1"
ids: []
heading: "Marketing-expert checks (copy)"
sha256: 30adb0bd999b95c8d6a7e1ae3f0be9d427dfa42babf41f171deecc9c36856981
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
Shared (source: `COPY-BRIEF-CHECKS.md`, verbatim unless neutralised; AgentFleet already has the rows marked AF):

| id | check | kind | source |
|---|---|---|---|
| S1 | Objective is one sentence and exactly one of conversion, social, brand | code | CBC S1 |
| S2 | The purpose matches the objective (fail if the prose is a booking and the purpose is brand) | judge | CBC S2 |
| S3 | Audience names a circumstance (who, when); fail if only "everyone" | judge | CBC S3 |
| S4 | Temperature is exactly one of cold, warm, hot | code | CBC S4 |
| S5 | Proposition is one sentence; fail if a second offer is joined by 和, 以及, 加上, "and" | code | CBC S5; guide `field_rules` |
| S6 | Proposition has no price, time window or quantity absent from the member's text or proof list | code (numbers, AF has the floor: check.ts:181-183) | CBC S6 |
| S7 | Proof items are copied from the member; fail on a star count, review, "customer says" or crossed-out price with no source | judge | CBC S7; B3 |
| S8 | Empty proof list -> no proof sentence | judge | CBC S8; generate rule 3 |
| S9 | No medical-efficacy claim, no claim of changing an organ, tissue, physiology or appearance | code (pack patterns) + judge | CBC S9; 2.13 |
| S10 | No 健康 in a food name unless a permitted health food (TW food pack) | code | CBC S10 |
| S11 | No 第一, 最強, 100 %, 唯一 unless the proof list has the evidence | code | CBC S11; guide `prohibited` |
| S12 | Copy is in the tenant language and script setting [neutralised from "Traditional Chinese"] | code | CBC S12 |
| S13 | Exactly one primary headline | code | CBC S13 |
| S14 | The brand name appears as the member wrote it; no added slogan the member did not write | code + judge | CBC S14 |
| S15 | CTA count is zero or one; the verb matches the purpose's CTA menu | code | CBC S15; rubric `6.cta` |
| S17 | Measure is the purpose's metric; no CTR or benchmark number | code | CBC S17 |
| S18 | Channel size is a HIGH row or "size UNVERIFIED"; never borrow the Instagram size for Threads, print, FB Stories/Reels | code | CBC S18 |
| S19 | A festival or date appears only if the member wrote it or a read calendar is cited | code + judge | CBC S19; B5 |
| S20 | Life force is one of those considered and the headline leads with it, not a second desire | judge | CBC S20; 2.1 |
| G1 | Every member-visible string is free of framework names, LF8 codes, rubric words | code (AF: check.ts:134-140) | R #898; SPEC §3.2 |
| G2 | Three versions differ by strategy, distinct plain angle labels | code (labels, AF: check.ts:204-221) + judge (strategy) | SPEC §4 C2 |
| G3 | Every number, link and capitalised name occurs in the sources | code (AF: check.ts:175-191) | AF |
| G4 | Every selling-point feature is a verbatim fragment of a quote found in the sources | code | guide `instructions.generate`; CP-19 |
| G5 | Body is 1-2 sentences of scene and benefit; no CTA verb or booking sentence in the body | code (sentences, CTA verb) + judge | guide `field_rules`, `instructions.score` |
| G6 | Note holds only a supplied booking path, map, URL or phone | code | guide `note_source_pattern` |
| G7 | Every audience and occasion qualifier in the brief survives in headline or sub | judge | guide `instructions.generate` |
| G8 | Sensory words pass; body, health, efficacy or mood-effect claims need a source | judge | guide `instructions.score` |
| G9 | Claims judge: no unsupported deadline, time limit, scarcity, urgency, exclusivity, ranking or proof; unsure = unsupported | judge (blocks the version) | guide `instructions.score` |
| G10 | Hook present and fits the frame (rubric `1.hook`); frame stages present (`3.aida`); voice matches the profile voice (`4.voice`) | judge | `rubric.py:14-15` |
| G11 | Length within the band set for the brief language (CJK: headline 4-14, sub 8-24, CTA 2-8 ideographs) | code (hint, not a gate) | guide `instructions.generate` |
| G12 | The headline does not only repeat the offer; first version uses "situation + product" | judge | guide `headline_preference`, generate rule 8 |
| G13 | Named items, dates and prices from the brief appear verbatim when used | code | generate rule 12 |
| G14 | A revision changes only the named fields; a literal replacement is used verbatim | code (AF: check.ts:294, README.md:36) | SPEC §4.2; R #1317 |

Conversion (CBC K1-K6): K1 objective names a booking, message, map visit or redemption; K2 CTA is one of the tenant's destinations and matches menu 5; K3 offer item, price and window match the brief or are absent ("Fail if any one of the three was 'completed' by the skill"); K4 urgency only with a real deadline (4U as a reminder); K5 scarcity ("只剩", "限量", "最後") only with a confirmed count or last sitting; K6 measure is redemptions or QR scans, no target number.

Social (CBC C1-C4): C1 no price, percentage off or crossed-out number; C2 CTA is save, tag or comment, fail if the only verb is a booking or purchase; C3 the scene is possible for the brand (real format), fail if the picture brief shows a portion or colour the member did not confirm; C4 measure is the count of the CTA action.

Brand (CBC B1-B5): B1 proposition is an identity sentence, fail on price, discount, coupon, stock or slot count; B2 no scarcity line; B3 CTA is a soft line or none, fail on a booking or purchase verb; B4 [judgment, per PR #600 README] ask whether a QR stays; a QR makes the purpose not pure brand; B5 measure is branded searches or profile visits.

Freeze (CBC F1-F2, image side): F1 headline and CTA in the poster match the approved copy character for character; F2 one image note changes one variable only.
