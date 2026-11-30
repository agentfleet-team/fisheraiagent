---
section: "2.21"
ids: ["IM-04"]
heading: "Mood presets (IM-04) — prompt-matrix v2 `axes.campaign_mood` (verbatim except food words)"
sha256: 167931170cb5f75a8bbce2939e03dc87962df3ee46e6f9bbf8f782f60429be2c
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
| id | instruction |
|---|---|
| PROMOTIONAL_WARMTH | "Warm, appetizing, conversion-aware [category] photography with restrained promotional energy." |
| GATHERING | "Cozy [gathering] warmth without recognizable real-person faces." |
| MATERIAL_FOCUS | "Premium [ingredient/material] detail with natural texture and no over-retouched stock-photo appearance." |
| SOCIAL_ENERGY | "Scroll-stopping social composition while preserving brand hierarchy and product realism." |
| SEASONAL | "Restrained seasonal decoration subordinate to product fidelity and brand identity." |

Caution: an instruction like "no recognizable real faces — use stylized/illustrated" may push a scene toward illustration [INF]; GATHERING must not say "illustrated".

Copy-density axis (verbatim): `NO_VISIBLE_TEXT 0, HEADLINE_ONLY 1, HEADLINE_CTA 2, FULL_POSTER 4 (risk TEXT_FIDELITY)`. Text-mode instructions (verbatim): model text "Render only the supplied verbatim copy and require OCR or human review before approval."; overlay "Reserve clean safe zones; approved brand assets and exact copy are composited after generation."
