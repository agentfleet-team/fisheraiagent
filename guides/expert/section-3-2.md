---
section: "3.2"
ids: []
heading: "Poster-prompt checks (image)"
sha256: 369017fa76012ecbf38e49617ae5629eb556038bd2d3dc99efc9e9a416ae5574
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
| id | check | kind | source |
|---|---|---|---|
| P1 | Real product photos are attached as image inputs, each with one numbered role line; a path or text description alone fails | code (AF: imageprompt.ts:54-75) | R #402, #893; S 1024 §3 |
| P2 | Role priority stated: product identity > brand identity > style > decoration; style never changes identity | code | prompt-matrix v2; CONTRACT @837fcd6d |
| P3 | Object descriptions come from the member's photo description or product contents, never from general knowledge; no generic adjective that contradicts the photo | code (no engine adjectives) + setup | OR-009; R #130, #439 |
| P4 | The prompt states three things: where the subject sits and its frame share (%), which area stays empty, and no text in the picture | code (AF: imageprompt.ts:122-134) | S 1024 §2.2; layouts A-C |
| P5 | The subject is the job's product, never a template sample product | code | R #1174, PR #1177 |
| P6 | Clause order subject -> scene -> composition -> light -> depth -> negative -> mood; critical facts in the first ~50 words | code | S 1024 §2.7, §2.3 |
| P7 | Light is stated as direction + quality + a surface or edge effect | code (AF: imageprompt.ts:81-82) | S 1024 §2.7; research 0805 |
| P8 | Depth uses foreground occluder + subject + simplified background | code (MISSING) | S 1024 §2.7 |
| P9 | No lens mm, aperture, "8K" or style adjectives such as "flat design" | code | S 1024 §2.7; AS research-image-prompt-lessons.md root cause 1 |
| P10 | Register line present: "editorial [category] photography", natural texture, no over-retouched stock look, no plastic/glass/over-smooth texture | code (partly AF :83-84) | prompt-matrix v2; PR #232 §5 |
| P11 | No text, letters, numbers, logos, watermarks or marks on any object; logo, QR, price, contact and legal lines never go to the model | code (AF: imageprompt.ts:88-91; README.md:49) | R #412, #203; CONTRACT @837fcd6d Text Fidelity |
| P12 | No unreplaced placeholder (`{...}`, `[...]`) in the prompt | code | KNOWLEDGE D4 |
| P13 | One hero; secondary items present but smaller; accents small; hero is front-most | code (prompt line) + judge (vision) | OR-081, OR-193, OR-194 |
| P14 | One dominant brand colour, accent only on price, keyword, CTA | code (compose) | PRD story 11; #864 |
| P15 | Requested ratio equals delivered ratio; size legal for the provider; generate legal then crop | code | OR-046; u3-u5 C-13; KNOWLEDGE D3 |
| P16 | Text zones stay inside the placement safe area (9:16: roughly 14 % top, 35 % bottom, 6 % sides) | code (template validator) | KNOWLEDGE C1 |
| P17 | Text sits on a code-drawn backing; never rely on the model leaving a dark area | code (AF: templates.ts:59, compose.ts:293) | R #1174, CONTRACT N5 |
| P18 | Revision: "change only X", list what stays, one variable per change; template or format change regenerates the picture | code (AF: imageprompt.ts:114-116; README.md:48) | KNOWLEDGE D1; OR-326 |
| P19 | Do not stack revisions on generated pixels; after repeated rounds return to the clean source with the merged change list | code (CONFLICT in AF today) | PR #232 §5 |
| P20 | No trusted product photo -> say so in the result and mark product fidelity NEEDS_REVIEW; never block (missing data names the gap) | code (AF gaps: README.md:46) | CONTRACT @837fcd6d; OR-185 |
| P21 | Post-generation check: missing items, extra items, wrong counts, visible marks vs the contents description; one self-correction; remaining mismatch shown, never blocks | code + judge (AF: imagecheck.ts, README.md:86-91) | intent rule 32; content-marketing count complaints |
| P22 | Quality states only PASS, FAIL, NEEDS_REVIEW, NOT_RUN; no "verified" claim while a check is NOT_RUN | code | CONTRACT @837fcd6d §EvaluateOutput |
| P23 | Model text mode only: exact words in quotes, spelled, "no extra text", then read the glyphs back (TEXT_FIDELITY) | judge | KNOWLEDGE D1; CONTRACT Text Fidelity |
| P24 | Record per revision: parent id, the change text actually sent, before/after pair, prompt version | code (partly AF: README.md:67) | u3-u5 evidence candidate 1 |

---
