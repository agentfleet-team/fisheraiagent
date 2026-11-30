---
section: "2.24"
ids: ["IM-08"]
heading: "Prompt-corpus craft (IM-08) — S 1024 §2.7 (verbatim)"
sha256: 1890614608a08cc13c5cee1beb21887d4b80a60bdad6f301cab15d608748bea8
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
- "Canonical clause order: subject -> scene -> pose -> composition -> light -> depth -> negative -> mood, one comma-chained paragraph; mood closes the prompt in 75 % of files."
- "Frame share is the corpus standard — an explicit numeric share in 85 % of prompts, with 'about two thirds' dominant."
- "Lighting is always direction + quality + a named edge or surface effect; colour temperature is always bound to the scene, never bare."
- "Depth is a three-plane recipe: foreground occluder + subject + simplified background, plus tonal layering." (MISSING in AF)
- "No lens-mm/aperture/8K jargon at all — camera cues are informal (angle, composition, distance)."
- "Negative clause appears in only 15.5 %, and where it appears it is 'ignore all text, brand and watermark'."
- "Within-file variation is a deliberate matrix: one fixed recipe x (angle, crop, prop) tuples, with a mean 35.6 % shared prefix — not three independent prompts." (MISSING in AF; use for picture variants and the image-change menu)
- Split (verbatim): "invariant slots, the negative clause and the 3-variant matrix go to code; word banks, the depth recipe and the per-variant checklist go to the day-one operating guide."
- Known loss: the 8-slot skeleton text, word banks and `stats.json` were in `dataline/image-research/prompt-extract/` and "not committed anywhere" (report header). Open item 4 of that report: "Prompt-extract craft is not yet in a signed-off Drive document."
- Also from §2.3 (verbatim): "critical information in the first ~50 words, `editorial` wording to break the stock-photo look ... images going dark unless light is specified."
