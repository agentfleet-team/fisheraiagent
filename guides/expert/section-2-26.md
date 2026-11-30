---
section: "2.26"
ids: ["IM-10"]
heading: "Image-model guide rules (IM-10) — `KNOWLEDGE.md` §D1-D4 (verbatim)"
sha256: 37c67e56e32ce96c23cabe1735e3162889caef9e13267617ba81466322c9075f
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
- "say the result first (subject, use, composition, aspect, placement). For a complex request, add scene, subject, details, and constraints."
- "If a photograph is wanted, say 'photorealistic' or 'real photograph.' Camera and lens words are appearance cues, not physical guarantees."
- "Text: put the exact words in quotes; say where they sit ...; spell an unusual word letter by letter; ask for no extra text; then check the spelling."
- "Edits: 'change only X' and list what stays. One change at a time, then restate the constraints. If a region must stay pixel-identical, composite it."
- "References: number each image and give it a role (subject, style, clothing, background)."
- "A placeholder such as `{argument}` or `[BRAND NAME]` left in the prompt gets drawn. Fix: replace every placeholder before the call."
- Size legality (OpenAI, HIGH 2026-10-12): "Each edge at most 3840. Both edges multiples of 16. Long side over short side at most 3:1." "Meta's 1440x1800 is not a model-legal custom size ... Generate a legal size and crop to 4:5." "LINE's 2500x1686 ... Generate a legal image and place it on a 2500x1686 canvas."
- Negative wording (D2.6): "no extra text, no watermark, no logo, no QR code, no English unless the frozen copy has English."
- Per-provider differences (OpenAI 2.5, Gemini, Grok) are in `research-provider-prompting.md` §4.
