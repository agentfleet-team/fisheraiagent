---
section: "2.30"
ids: ["IM-14", "IM-15", "SU-02", "SU-03"]
heading: "Setup: reference photos and descriptions (IM-14, IM-15, SU-02, SU-03)"
sha256: 06581d0831588defb33e948ca1d7d162bf1d29691bc26b1e033869c580e89a5f
generated_by: port_extract.py (verbatim copy; do not edit by hand)
---
- Reference-photo spec (#29, generic rows): resolution >= 1024x1024; one product per photo; consistent light across the set; a consistent angle family (45 degrees or top-down); no logo, text or CTA in a product reference ("這是純產品 reference"). Colour temperature and table material are tenant style choices: tenant data, not a default.
- Fact-from-photo method (OR-009, verbatim): "look at the brand base image first, then write a text description spec for each product from what the image shows. The text spec is derived from the image, never written from memory or from a generic idea."
- Why: one wrong adjective in a description overrode the reference photo.
- Starter asset kinds (vision 08-06, generic): logo variants (transparent), product photos per product, style photos (interior, storefront, past posts), CTA assets (QR), supporting items.
- Library rule (OR-185, verbatim): missing content never blocks; generate and name what is missing.
