---
section: "2.25"
ids: ["IM-09"]
heading: "Layout teardown and control patterns (IM-09) — S 1024 §2.2, §2.6 (verbatim)"
sha256: 3f23fd885615e9416fa8c1de875c50f663bac61a31c3a1b616f0c3cb20e205a6
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
- "Generate the [product] photo first; use that photo as the reference for any plated scene or hands-in-frame shot. Generate a decorative background separately with an empty hole."
- "Each prompt states three things: where the subject sits and how large it is; where headline, price and offer must stay empty; and that the image contains no text."
- "Palette is taken from the [product] itself, four colours, accent spent only on the keyword, the button and the offer."
- "Type, price and labels stay in the layout layer; a busy background gets a clear-to-dark gradient behind the type instead of a repaint."
- Failure modes: "text baked into pixels, a lifestyle shot that did not use the [product] photo as reference (plate, sauce colour, garnish and shape drift), white type on a busy pattern with no gradient, a quiet poster spoiled by the heaviest weight or a solid button, a hero number with no footnote".
- "hierarchy is decided before decoration" (§2.4).
- Control patterns (§2.6): "lock an approved master and change one named variable; surgical region edit that must match existing light and perspective; ... reformat by extending and rearranging, not by cropping the hierarchy away; localisation replaces only the existing words with one exact string." Known failure: "clothing still leaking into identity across reruns".
- Small-subject variant (§2.6): "subject at 10-20 % of frame, bottom centre, real proportions kept, large empty paper above, at most four colours taken from the photo, and no logo, QR, price or extra text."
