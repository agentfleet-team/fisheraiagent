---
section: "2.9"
ids: ["CP-10", "CP-11", "CP-12"]
heading: "Guide data rows (CP-10, CP-11, CP-12) — guide v1 (verbatim keys)"
sha256: 580f9149997fb98e5c30a96d49af7f61dd857f4a22c6028b269eb823bf409d84
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
- Hooks (all three purposes, verbatim): `self-identification, question, ease, supplied-number, curiosity`.
- Frame instructions (verbatim): conversion "4Ps: offer, scene, supplied proof only, one action."; social "BAB: the customer is the hero."; brand "AIDA with one identity line (Unity)."; membership variant (or249 fixture) "AIDA with one membership line."
- Variant formulas (verbatim): `4U, 4U, BAB, BAB, PAS, AIDA`. AgentFleet use: an `angle_sources` list for the three versions [INF].
- Field rules (verbatim values): `proposition_pattern: 以及|加上` (a proposition with a second offer joined by these fails); `body_sentences_max: 2`; `proposition_sentences_max: 1`; `selling_points_max: 3`; `note_source_pattern: (?i)LINE|地圖|\bmap\b|https?://|\d{2,4}[- ]?\d{3,4}[- ]?\d{3,4}|電話` [generic form: a note holds only a supplied booking path, map, URL or phone]; `excluded_fact_values.body: [cta_verb]` (body never holds the CTA verb).
- Headline preference (verbatim, example removed): "情境 + 產品：主標題首選讀者身處的情境，加上本次產品；candidate 1 必須先採用這個方向 ... 產品名稱必須來自本次需求，不能套用範例產品。" Alternatives: "其他 hook types 僅作替代方案".
- CJK length bands (verbatim): "Count only CJK ideographs after NFKC normalization: headline 4-14, subhead 8-24, CTA 2-8. Latin letters, digits, spaces and punctuation count as zero." AgentFleet: use this band set when the brief language is CJK; keep the current character bands for Latin briefs.
- CTA prefixes (verbatim): `"", 立即, 來, 請, 歡迎`.
- Claim patterns (lexical hints, verbatim): `冠軍|獲獎|最佳|唯一|保證|熱銷`. Rule (rubric.py docstring, verbatim): "Existing lexical matches are hints for the model, not a semantic oracle."
- Generic zh-TW CTA verbs (from `cta_by_purpose`, food-only verbs removed): conversion `訂位, 預約, 預訂, 下單, 來店, 加入, 掃碼, 私訊, 購買, 領取, 預留, 訂購`; social `收藏, 儲存, 標記, 留言, 評論, 分享, 追蹤, 按讚`; brand `了解`. Food-only verbs (`點餐, 入座, 品嚐, 享用`) belong in a food industry pack.
