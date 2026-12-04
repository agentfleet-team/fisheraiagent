# Poster templates

One JSON file per template, named `<id>.json`. Every tenant shares the same files; the engines read them and never change per template. The record is validated by `src/poster/templates.ts` when the service starts.

| Field | Meaning |
|---|---|
| `id`, `name` (`zh-TW`, `en`), `category`, `purpose`, `version`, `status` | Identity. `category` is a list of industry ids from `guides/data/industries.json`; every template includes `general`. `purpose` is one of conversion, social, brand, recruitment, notice, campaign. `status` is draft, active or retired; only active templates are offered. `default_for_purpose` marks the picker's default (at most one per purpose). |
| `formats.<id>.zones` | Zones as `[x, y, w, h]` canvas fractions. `kind`: `picture` (the product area; exactly one), `logo`, `text`, `image`. A text zone has `var`, `max_chars`, `size_pt`, `min_pt` (canvas pixels), `weight`, `line_height`, `style` (`plain` or `chip`) and `backing`. |
| `formats.<id>.backings` | Named dark panels: `box`, `opacity` (0.6 to 1), `feather` (fade beyond the edge that is not the canvas edge). |
| `variables` | What zones read: `source` is `copy` (a field of the approved copy) or `tenant` (member data); `repeat.max` draws a list as rows. |
| `picture` | Layout data: `frame_share`, `position`, `empty_area` (`position`, `share`), `text_in_picture: false`, optional composition and dominant colour. The subject and light wording are industry data in `guides/data/industries.json`, never template data. |
| `required_fields`, `optional_fields` | Every variable is in exactly one. A missing value keeps the zone reserved and is listed in the result's `gaps`. |
| `copy_shape` | Hints for the copy engine: what the copy includes and omits. |

Rules the loader enforces: text and backings never overlap the picture zone; every text zone lies inside the empty area and inside its backing; every zone reads a declared variable; the picture sits opposite the empty area. Keep fixtures and templates generic: no client brand names, product names or sample copy.

Slots and status: allen-state `research/agentfleet-poster-20261130/template-library.md`.
