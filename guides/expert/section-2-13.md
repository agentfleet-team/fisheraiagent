---
section: "2.13"
ids: ["CP-16"]
heading: "Prohibited-claim mechanism (CP-16) and the TW food pack"
sha256: a0e6ed1f6c661111c31c1662be832578c10d914128e3821c61475d49f917bfb1
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
Row shape (verbatim): `{pattern, law, unless, source_allowed}`. `source_allowed: true` = the term passes only when it appears in the member's own text.

TW food-and-beverage jurisdiction pack — verbatim rows:
- `療效|治療|治癒|醫療|抗癌|降血糖|降血壓|提高免疫|提升免疫|增強免疫|消除疲勞|提神|暖胃|健康.{0,3}[鍋湯餐]` — 食安法 §28 — `source_allowed: false` (the `[鍋湯餐]` tail is food-format specific; generalise to the tenant's product nouns)
- `第一|最強|100[%％]|唯一` — 公平法 §21 — `false`
- `限定|限量|截止|售完|倒數` — 公平法 §21 — `true`

Law summaries (HIGH, `KNOWLEDGE.md` §B10): 食品安全衛生管理法 §28 (no false, exaggerated or misleading food ads; no medical efficacy); the 認定準則 (judge "the whole presentation: name, text, image, symbol, visual, audio"; "Using 健康 inside a food name is misleading unless the product is a permitted 健康食品"); 公平交易法 §21 (no false or misleading representation about price, quantity, quality, content, origin and other matters; endorsers can share liability). Rule: "Do not add any other penalty number."
The fourth guide row (`LF8[-－]?[2578]|[simplified-character set]`, "Approved zh-TW editorial policy") is an engine vocabulary guard (AF already refuses framework terms, `check.ts:134-135`) plus a language setting (Traditional-only), not a law row.
