# Expert guide sources (generated, do not edit by hand)

Each `section-2-*.md` file is a verbatim copy of one section of the AgentFleet expert asset port map, produced by `port_extract.py extract --public` (fixed-regex removal of private provenance citations plus a client-term denylist; no model writes this text). Front matter records the port-map row ids and the sha256 of the body; `index.json` lists every file.

To change guide content, change the port map and rerun the extractor; `port_extract.py verify` fails on any hand edit. Engines read these files as shared data for every tenant (no per-tenant forks).
