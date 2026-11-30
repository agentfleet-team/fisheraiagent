---
section: "2.11"
ids: ["CP-14"]
heading: "Copy rubric and claims judge (CP-14) — `instructions.score`, `rubric.py` row ids"
sha256: 2786375005a78696a1da7cd272a7546f2c299f08d4ec9848815d45c038614b3d
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
Rows (ids verbatim from `rubric.py:14-15` and checks): `1.hook`, `2.lf8-expression`, `3.aida`, `4.voice`, `5.length`, `6.grounding`, `6.cta`, `6.forbidden`, `pack` (proposition, body, note, feeling, selling_points). Each returns `{pass: boolean, reason: nonempty text}`.

Judge rules (verbatim, examples neutralised):
- "Judge EVERY variant independently."
- "Check single-offer proposition, 1-2 sentence body, useful supplied-fact note only, plain feeling (never LF8)."
- "For grounding, pass sensory or appetite descriptions of the asked [product] that assert no checkable fact ... These descriptions alone are not invented facts. Ingredient, origin, price, quantity, time, ranking, health or efficacy statements still require a supplied source."
- "Audience and occasion constraints must still be preserved."
- Claims judge: "return claims:{unsupported:boolean,reason:nonempty text}: does ANY line state a deadline, time limit, scarcity, urgency, exclusivity, ranking or proof claim not present in the user's ask or supplied input texts? true rejects; false requires a reason explaining source support or absence of such claims. ... Lexical hints are incomplete, never approval. If unsure return unsupported=true with a reason."
- "For pack.body, pass only scene and benefit text. A CTA sentence ... fails body even when the action is correct for the cta field."
- Delivery rule: failed rows are "you can strengthen" hints; only `claims.unsupported=true` withholds a version.
