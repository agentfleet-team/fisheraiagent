// Brand profile versions (agentfleet-team/fisheraiagent issue 160): the member adds
// to the brand any day, and every save is a new numbered version. History is
// append-only; a job names the version it used; the "what we know" view and
// its one next-addition hint come from this data, chosen by code.
//
// The store is the shape the server store will keep later (issue 124, issue 126):
//   { schema: 1, next_asset: n, assets: { a1: {mime_type, data} },
//     versions: [ { version, saved_at, profile } ] }
// A version's profile is the issue 157 brand profile with every image replaced by
// an asset id, so two versions that share a photo hold its bytes once.
//
// A classic script (the page loads it before app.js) with no DOM access, so
// the tests run the same file under node. It exposes one global,
// BrandVersions.
(function (root) {
  const SCHEMA = 1;
  const LOG_CAP = 50;
  const RECENT_JOBS = 10;
  const DEFAULT_INDUSTRY = 'general';

  // The locale a profile reads with when no saved version names one: the
  // browser's Chinese variant when it is known, otherwise English.
  function defaultLocale() {
    const language = String(globalThis.navigator?.language ?? '').toLowerCase();
    if (!language.startsWith('zh')) return 'en';
    return language.includes('cn') || language.includes('hans') ? 'zh-CN' : 'zh-TW';
  }

  const emptyStore = () => ({ schema: SCHEMA, next_asset: 1, assets: {}, versions: [] });

  const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

  // A stored value is trusted only when its shape holds; anything else
  // reads as an empty store, never as a crash on page load.
  function parseStore(raw) {
    if (!isObject(raw) || raw.schema !== SCHEMA || !isObject(raw.assets) || !Array.isArray(raw.versions)) {
      return emptyStore();
    }
    const versions = raw.versions.filter(
      (v) => isObject(v) && Number.isInteger(v.version) && typeof v.saved_at === 'string' && isObject(v.profile),
    );
    const next = Number.isInteger(raw.next_asset) && raw.next_asset >= 1 ? raw.next_asset : 1;
    return { schema: SCHEMA, next_asset: next, assets: raw.assets, versions };
  }

  // The id of an asset's bytes; the same bytes always get the same id.
  function intern(store, asset) {
    for (const [id, a] of Object.entries(store.assets)) {
      if (a.mime_type === asset.mime_type && a.data === asset.data) return id;
    }
    const id = `a${store.next_asset}`;
    store.next_asset += 1;
    store.assets[id] = { mime_type: asset.mime_type, data: asset.data };
    return id;
  }

  // The position block in a fixed key order; null when no field is filled.
  const filledText = (v) => typeof v === 'string' && v.trim() !== '';
  // The named text fields of a small object in the given key order; null when none is filled.
  function textFields(raw, keys) {
    if (!isObject(raw)) return null;
    const out = {};
    for (const k of keys) if (filledText(raw[k])) out[k] = raw[k];
    return Object.keys(out).length ? out : null;
  }

  function positionOf(raw) {
    if (!isObject(raw)) return null;
    const out = {};
    if (filledText(raw.category)) out.category = raw.category;
    if (filledText(raw.ladder)) out.ladder = raw.ladder;
    if (filledText(raw.word)) out.word = raw.word;
    const proof = Array.isArray(raw.proof) ? raw.proof.filter(filledText) : [];
    if (proof.length) out.proof = proof;
    const rejected = Array.isArray(raw.rejected) ? raw.rejected.filter(filledText) : [];
    if (rejected.length) out.rejected = rejected;
    if (filledText(raw.compared)) out.compared = raw.compared;
    const alternatives = Array.isArray(raw.alternatives) ? raw.alternatives.filter(filledText) : [];
    if (alternatives.length) out.alternatives = alternatives;
    if (raw.wanted === 'yes' || raw.wanted === 'no') out.wanted = raw.wanted;
    if (raw.delivered === 'yes' || raw.delivered === 'no') out.delivered = raw.delivered;
    const availability = textFields(raw.availability, ['address', 'hours', 'order']);
    if (availability !== null) out.availability = availability;
    const distinctive = textFields(raw.distinctive, ['phrase']);
    const marks = isObject(raw.distinctive) && Array.isArray(raw.distinctive.marks) ? raw.distinctive.marks.filter(filledText) : [];
    if (marks.length) out.distinctive = { ...(distinctive ?? {}), marks };
    else if (distinctive !== null) out.distinctive = distinctive;
    return Object.keys(out).length ? out : null;
  }

  // Fixed key order, so two equal profiles serialise to the same text.
  function toStored(store, wire) {
    const out = {};
    if (filledText(wire.name)) out.name = wire.name;
    if (typeof wire.story === 'string' && wire.story !== '') out.story = wire.story;
    if (filledText(wire.industry)) out.industry = wire.industry;
    if (filledText(wire.locale)) out.locale = wire.locale;
    if (Array.isArray(wire.products) && wire.products.length) {
      out.products = wire.products.map((p) => ({ name: p.name, contents: [...p.contents] }));
    }
    if (Array.isArray(wire.audience) && wire.audience.length) {
      out.audience = wire.audience.map((a) => ({
        name: a.name,
        ...(a.cares === undefined ? {} : { cares: a.cares }),
        ...(a.pain === undefined ? {} : { pain: a.pain }),
      }));
    }
    const position = positionOf(wire.position);
    if (position !== null) out.position = position;
    if (Array.isArray(wire.colours) && wire.colours.length) out.colours = [...wire.colours];
    if (filledText(wire.join_link)) out.join_link = wire.join_link;
    if (wire.logo) out.logo = intern(store, wire.logo);
    if (Array.isArray(wire.photos) && wire.photos.length) {
      out.photos = wire.photos.map((p) => ({
        asset: intern(store, p),
        ...(p.product === undefined ? {} : { product: p.product }),
        ...(p.description === undefined ? {} : { description: p.description }),
      }));
    }
    return out;
  }

  const isEmpty = (profile) => Object.keys(profile).length === 0;

  const latest = (store) => (store.versions.length ? store.versions[store.versions.length - 1] : null);

  // Save the working profile. Returns the version number it stands at: a new
  // version N+1 when it differs from the latest one, the latest number when
  // nothing changed, null when the member has saved nothing at all. Old
  // versions are never touched.
  function commit(store, wire, now) {
    const stored = toStored(store, wire ?? {});
    const last = latest(store);
    if (last === null) {
      if (isEmpty(stored)) return null;
    } else if (JSON.stringify(last.profile) === JSON.stringify(stored)) {
      return last.version;
    }
    const version = last === null ? 1 : last.version + 1;
    store.versions.push({ version, saved_at: new Date(now).toISOString(), profile: stored });
    return version;
  }

  const entryOf = (store, version) => store.versions.find((v) => v.version === version) ?? null;

  const assetOf = (store, id) => store.assets[id] ?? null;

  // A version as the job contract carries it: images inline again.
  function read(store, version) {
    const entry = entryOf(store, version);
    if (entry === null) return null;
    const p = entry.profile;
    const out = {};
    if (p.name !== undefined) out.name = p.name;
    if (p.story !== undefined) out.story = p.story;
    out.industry = filledText(p.industry) ? p.industry : DEFAULT_INDUSTRY;
    out.locale = filledText(p.locale) ? p.locale : defaultLocale();
    if (p.products) out.products = p.products.map((x) => ({ name: x.name, contents: [...x.contents] }));
    if (p.audience) out.audience = p.audience.map((x) => ({ ...x }));
    if (p.position) out.position = structuredClone(p.position);
    if (p.colours) out.colours = [...p.colours];
    if (p.join_link !== undefined) out.join_link = p.join_link;
    const logo = p.logo === undefined ? null : assetOf(store, p.logo);
    if (logo) out.logo = { mime_type: logo.mime_type, data: logo.data };
    if (p.photos) {
      const photos = [];
      for (const ph of p.photos) {
        const a = assetOf(store, ph.asset);
        if (!a) continue;
        photos.push({
          mime_type: a.mime_type,
          data: a.data,
          ...(ph.product === undefined ? {} : { product: ph.product }),
          ...(ph.description === undefined ? {} : { description: ph.description }),
        });
      }
      if (photos.length) out.photos = photos;
    }
    return out;
  }

  // Asset ids a stored-form entry list refers to.
  function assetIds(profile) {
    const ids = [];
    if (profile.logo !== undefined) ids.push(profile.logo);
    for (const ph of profile.photos ?? []) ids.push(ph.asset);
    return ids;
  }

  // Drop assets that no saved version and no working reference needs, so
  // the browser quota holds only bytes someone can still read.
  function prune(store, workingIds) {
    const keep = new Set(workingIds);
    for (const v of store.versions) for (const id of assetIds(v.profile)) keep.add(id);
    for (const id of Object.keys(store.assets)) if (!keep.has(id)) delete store.assets[id];
  }

  const FIELDS = ['name', 'story', 'industry', 'locale', 'products', 'audience', 'position', 'colours', 'join_link', 'logo', 'photos'];
  const countOf = (profile, field) => {
    if (field === 'story' || field === 'name' || field === 'industry' || field === 'locale' || field === 'join_link' || field === 'logo') return profile[field] ? 1 : 0;
    if (field === 'position') return Object.keys(profile.position ?? {}).length;
    return (profile[field] ?? []).length;
  };

  // What the view shows for one version: counts and items per field.
  function summary(store, version) {
    const entry = entryOf(store, version);
    if (entry === null) return null;
    const p = entry.profile;
    return {
      version: entry.version,
      saved_at: entry.saved_at,
      name: p.name ?? null,
      join_link: p.join_link ?? null,
      story_chars: (p.story ?? '').length,
      products: (p.products ?? []).map((x) => ({ name: x.name, contents: x.contents.length })),
      audience: (p.audience ?? []).map((x) => x.name),
      position: p.position === undefined ? null : structuredClone(p.position),
      colours: [...(p.colours ?? [])],
      has_logo: p.logo !== undefined,
      photos: (p.photos ?? [])
        .map((ph) => ({ ...ph, asset_data: assetOf(store, ph.asset) }))
        .filter((ph) => ph.asset_data !== null),
    };
  }

  // The version list with what each one added or removed against the one
  // before it, newest first.
  function history(store) {
    const out = [];
    let prev = null;
    for (const v of store.versions) {
      const changes = [];
      for (const f of FIELDS) {
        const delta = countOf(v.profile, f) - (prev === null ? 0 : countOf(prev.profile, f));
        if (delta !== 0) changes.push({ field: f, delta });
      }
      out.push({ version: v.version, saved_at: v.saved_at, changes });
      prev = v;
    }
    return out.reverse();
  }

  // The job log: one line per job with the brief and the profile version it
  // used. Newest last, capped; the suggestion reads recent briefs from it.
  function logJob(log, entry) {
    const next = [...log, entry];
    return next.length > LOG_CAP ? next.slice(next.length - LOG_CAP) : next;
  }

  const norm = (s) => s.trim().toLowerCase();

  // A product name is in a brief when it appears there. Latin-script names
  // match whole words only ('tea' is not in 'steak'); a name with CJK
  // characters, which have no spaces between words, matches as a substring.
  const CJK = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
  const isWordChar = (c) => c !== undefined && /[\p{L}\p{N}_]/u.test(c);
  function mentions(brief, name) {
    const b = norm(brief);
    const n = norm(name);
    if (n === '') return false;
    if (CJK.test(n)) return b.includes(n);
    for (let at = b.indexOf(n); at !== -1; at = b.indexOf(n, at + 1)) {
      if (!isWordChar(b[at - 1]) && !isWordChar(b[at + n.length])) return true;
    }
    return false;
  }

  // At most one suggestion, chosen by code from gaps in recent jobs: a
  // product the member named in a recent brief that has no photo. The most
  // recent brief wins; within a brief, the first product in profile order.
  function suggest(store, log) {
    const last = latest(store);
    if (last === null) return null;
    const products = last.profile.products ?? [];
    if (!products.length) return null;
    const photographed = new Set((last.profile.photos ?? []).map((ph) => (ph.product ? norm(ph.product) : '')));
    const recent = log.slice(-RECENT_JOBS).reverse();
    for (const job of recent) {
      const brief = String(job.brief ?? '');
      if (brief.trim() === '') continue;
      for (const p of products) {
        if (mentions(brief, p.name) && !photographed.has(norm(p.name))) {
          return { kind: 'photo', product: p.name };
        }
      }
    }
    return null;
  }

  root.BrandVersions = {
    SCHEMA,
    emptyStore,
    parseStore,
    intern,
    commit,
    latest,
    read,
    defaultLocale,
    prune,
    assetIds,
    summary,
    history,
    logJob,
    suggest,
  };
})(globalThis);
