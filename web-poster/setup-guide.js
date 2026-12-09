// Setup guide logic (agentfleet-team/fisheraiagent issue 177): progress against the
// setup checklist and the one next step, both chosen by code from the saved
// brand profile and the recent job log. Nothing here blocks a job: a member
// with an empty profile still makes a poster (P6).
//
// A classic script with no DOM access (the tests load it under node). It
// needs SetupChecklist and BrandVersions loaded first and exposes one
// global, SetupGuide.
(function (root) {
  const RECENT_JOBS = 10;

  const filled = (s) => typeof s === 'string' && s.trim() !== '';

  // Whether a saved profile (the stored form of a brand version) satisfies
  // each checklist item.
  const DONE = {
    story: (p) => filled(p.story),
    products: (p) => (p.products ?? []).some((x) => filled(x.name) && (x.contents ?? []).length > 0),
    photos: (p) => {
      const named = (p.products ?? []).filter((x) => filled(x.name));
      const shown = new Set((p.photos ?? []).filter((x) => filled(x.product)).map((x) => x.product.trim().toLowerCase()));
      return named.length > 0 && named.every((x) => shown.has(x.name.trim().toLowerCase()));
    },
    descriptions: (p) => (p.photos ?? []).length > 0 && (p.photos ?? []).every((x) => filled(x.description)),
    logo: (p) => p.logo !== undefined,
    audience: (p) => (p.audience ?? []).some((x) => filled(x.cares) || filled(x.pain)),
    position: (p) => filled(p.position?.word),
    colours: (p) => (p.colours ?? []).length > 0,
  };

  // The two gates of the one word, asked once it is set. Each carries the
  // member's answer (null while unanswered) and, for a "no", a plain
  // suggestion. A gate never blocks anything and never changes the word.
  function gatesOf(checklist, profile) {
    if (!filled(profile.position?.word)) return null;
    return checklist.gates.map((gate) => {
      const answer = profile.position[gate.id] ?? null;
      return {
        id: gate.id,
        question: gate.question,
        answer,
        ...(answer === 'no' ? { suggestion: gate.suggestion } : {}),
      };
    });
  }

  // The state the page shows:
  //   welcome  no brand version saved yet
  //   total    items counted
  //   done     items done
  //   items    [{ id, done }] in checklist order
  //   gates    null until the one word is set, else [{ id, question, answer, suggestion? }]
  //   next     null when everything is done and nothing is suggested, else
  //            { id } for a checklist item or { id: 'photo-of', product } for
  //            a product the recent briefs name that has no photo
  function evaluate(store, log) {
    const checklist = root.SetupChecklist;
    const last = root.BrandVersions.latest(store);
    const profile = last === null ? {} : last.profile;
    const items = checklist.items.map((item) => ({ id: item.id, done: DONE[item.id](profile) }));
    const done = items.filter((i) => i.done).length;
    return {
      version: checklist.version,
      welcome: last === null,
      total: items.length,
      done,
      items,
      next: nextStep(checklist, items, store, log),
      gates: gatesOf(checklist, profile),
    };
  }

  // The next step. First, a product the member named in a recent brief that
  // has no photo (the issue 160 hint). Otherwise the missing item that improves
  // the most of the last ten jobs: each job counts for an item when the item
  // affects that kind of job. Ties go to the checklist order.
  function nextStep(checklist, items, store, log) {
    const hint = root.BrandVersions.suggest(store, log);
    if (hint) return { id: 'photo-of', product: hint.product };
    const recent = log.slice(-RECENT_JOBS);
    let best = null;
    let bestScore = -1;
    checklist.items.forEach((item, at) => {
      if (items[at].done) return;
      const score = recent.filter((job) => item.affects.includes(job.kind)).length;
      if (score > bestScore) {
        best = item.id;
        bestScore = score;
      }
    });
    return best === null ? null : { id: best };
  }

  root.SetupGuide = { evaluate };
})(globalThis);
