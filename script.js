/* ============================================================
   Sakay — Manila rail helper
   Route previews for LRT-1, LRT-2 and MRT-3.

   Fares are loaded at runtime from fares.json (see FARE_DATA_URL)
   rather than hard-coded, so rate changes only require updating
   the feed. If the feed has no rates, the planner falls back to
   placeholders ("—").
============================================================ */

const LINES = [
  {
    code: "LRT-1",
    tag: "Green Line",
    color: "#0E9F5B",
    ink: "#FFFFFF",
    description: "Links Caloocan, Manila and Pasay along Rizal Avenue and Taft Avenue.",
    stations: [
      ["l1-fpj", "Fernando Poe Jr."],
      ["l1-balintawak", "Balintawak"],
      ["l1-monumento", "Monumento"],
      ["l1-5th", "5th Avenue"],
      ["l1-rpapa", "R. Papa"],
      ["l1-abad", "Abad Santos"],
      ["l1-blumentritt", "Blumentritt"],
      ["l1-tayuman", "Tayuman"],
      ["l1-bambang", "Bambang"],
      ["l1-doroteo", "Doroteo Jose"],
      ["l1-carriedo", "Carriedo"],
      ["l1-central", "Central Terminal"],
      ["l1-un", "United Nations"],
      ["l1-pedrogil", "Pedro Gil"],
      ["l1-quirino", "Quirino"],
      ["l1-vitocruz", "Vito Cruz"],
      ["l1-gilpuyat", "Gil Puyat"],
      ["l1-libertad", "Libertad"],
      ["l1-edsa", "EDSA"],
      ["l1-baclaran", "Baclaran"],
      ["l1-redemptorist", "Redemptorist"],
      ["l1-mia", "MIA"],
      ["l1-asiaworld", "Asia World"],
      ["l1-ninoy", "Ninoy Aquino"],
      ["l1-drsantos", "Dr. Santos"]
    ]
  },
  {
    code: "LRT-2",
    tag: "Purple Line",
    color: "#7B3FBF",
    ink: "#FFFFFF",
    description: "Runs east–west across Manila, San Juan, Quezon City, Marikina and Rizal.",
    stations: [
      ["l2-recto", "Recto"],
      ["l2-legarda", "Legarda"],
      ["l2-pureza", "Pureza"],
      ["l2-vmapa", "V. Mapa"],
      ["l2-jruiz", "J. Ruiz"],
      ["l2-gilmore", "Gilmore"],
      ["l2-betty", "Betty Go-Belmonte"],
      ["cubao", "Araneta Center-Cubao"],
      ["l2-anonas", "Anonas"],
      ["l2-katipunan", "Katipunan"],
      ["l2-santolan", "Santolan"],
      ["l2-marikina", "Marikina–Pasig"],
      ["l2-antipolo", "Antipolo"]
    ]
  },
  {
    code: "MRT-3",
    tag: "Yellow Line",
    color: "#F4B81F",
    ink: "#3D2E00",
    description: "Follows EDSA from Quezon City down to Pasay, passing the business districts.",
    stations: [
      ["m3-north", "North Avenue"],
      ["m3-quezon", "Quezon Avenue"],
      ["m3-gma", "GMA–Kamuning"],
      ["cubao", "Araneta Center-Cubao"],
      ["m3-santolan", "Santolan–Annapolis"],
      ["m3-ortigas", "Ortigas"],
      ["m3-shaw", "Shaw Boulevard"],
      ["m3-boni", "Boni"],
      ["m3-guadalupe", "Guadalupe"],
      ["m3-buendia", "Buendia"],
      ["m3-ayala", "Ayala"],
      ["m3-magallanes", "Magallanes"],
      ["m3-taft", "Taft Avenue"]
    ]
  }
];

// Walking transfers between separate station IDs.
// (Araneta Center–Cubao is a single shared station ID on LRT-2 and MRT-3.)
const TRANSFERS = [
  { from: "l1-doroteo", to: "l2-recto" },
  { from: "l1-edsa", to: "m3-taft" }
];

// ------------------------------------------------------------
// Fare data source
// Fares are never hard-coded in the app. They load at runtime from
// FARE_DATA_URL — a data script (window.SAKAY_FARES = {...}) that
// is cache-busted on every load and refresh. Using a script tag
// instead of fetch() means the feed also loads when index.html is
// opened straight from disk (file://), where browsers block fetch.
// Point FARE_DATA_URL at any hosted JS data file to centralise it.
// ------------------------------------------------------------
const FARE_DATA_URL = "fares.js";
const FARE_REFRESH_MS = 5 * 60 * 1000; // refetch on focus/interval when stale
let fareRequestId = 0;

const fareState = {
  status: "loading", // "loading" | "ready" | "empty" | "error"
  data: null,
  error: "",
  lastChecked: 0
};

const lineByCode = new Map(LINES.map((line) => [line.code, line]));
const stationById = new Map();
const adjacency = new Map();

for (const line of LINES) {
  line.stations.forEach(([id, name]) => {
    if (!stationById.has(id)) {
      stationById.set(id, { id, name, lines: [] });
      adjacency.set(id, []);
    }
    const station = stationById.get(id);
    if (!station.lines.includes(line.code)) station.lines.push(line.code);
  });

  for (let i = 0; i < line.stations.length - 1; i += 1) {
    const a = line.stations[i][0];
    const b = line.stations[i + 1][0];
    adjacency.get(a).push({ to: b, line: line.code, type: "ride" });
    adjacency.get(b).push({ to: a, line: line.code, type: "ride" });
  }
}

for (const transfer of TRANSFERS) {
  adjacency.get(transfer.from).push({ to: transfer.to, line: null, type: "transfer" });
  adjacency.get(transfer.to).push({ to: transfer.from, line: null, type: "transfer" });
}

// ------------------------------------------------------------
// Routing
// ------------------------------------------------------------
const RIDE_COST = 10;
const TRANSFER_COST = 28; // prefer fewer transfers over a couple of extra stops

function shortestPath(startId, goalId) {
  if (!stationById.has(startId) || !stationById.has(goalId)) return null;

  const dist = new Map();
  const prev = new Map();
  const visited = new Set();

  for (const id of stationById.keys()) dist.set(id, Infinity);
  dist.set(startId, 0);

  while (true) {
    let current = null;
    let best = Infinity;

    for (const [id, value] of dist) {
      if (!visited.has(id) && value < best) {
        best = value;
        current = id;
      }
    }

    if (current === null || current === goalId) break;
    visited.add(current);

    for (const edge of adjacency.get(current)) {
      const cost = edge.type === "ride" ? RIDE_COST : TRANSFER_COST;
      const next = best + cost;
      if (next < dist.get(edge.to)) {
        dist.set(edge.to, next);
        prev.set(edge.to, { from: current, line: edge.line, type: edge.type });
      }
    }
  }

  if (dist.get(goalId) === Infinity) return null;

  const edges = [];
  let cursor = goalId;
  while (cursor !== startId) {
    const step = prev.get(cursor);
    edges.unshift({ from: step.from, to: cursor, line: step.line, type: step.type });
    cursor = step.from;
  }
  return edges;
}

function buildRoute(fromId, toId) {
  const edges = shortestPath(fromId, toId);
  if (!edges) return null;

  const segments = [];
  let currentLeg = null;
  let stops = 0;

  for (const edge of edges) {
    if (edge.type === "transfer") {
      segments.push({ type: "transfer", from: edge.from, to: edge.to });
      currentLeg = null;
      continue;
    }

    stops += 1;
    if (!currentLeg || currentLeg.line !== edge.line) {
      currentLeg = { type: "leg", line: edge.line, stations: [edge.from] };
      segments.push(currentLeg);
    }
    currentLeg.stations.push(edge.to);
  }

  const legs = segments.filter((segment) => segment.type === "leg");
  return {
    segments,
    stops,
    transfers: Math.max(legs.length - 1, 0),
    walkOnly: legs.length === 0,
    lines: legs.map((leg) => leg.line)
  };
}

// ------------------------------------------------------------
// Markup helpers
// ------------------------------------------------------------
const ICONS = {
  transfer: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h12l-3.5-3.5M20 17H8l3.5 3.5"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  empty: '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H15a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h6.5"/></svg>',
  refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.34 6.34"/><path d="M20 4v7h-7"/></svg>'
};

function esc(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[ch]));
}

function emptyState(title, text) {
  return `
    <div class="empty-state">
      <span class="empty-icon">${ICONS.empty}</span>
      <p class="empty-title">${esc(title)}</p>
      <p class="empty-text">${esc(text)}</p>
    </div>`;
}

function legMarkup(leg) {
  const line = lineByCode.get(leg.line);
  const names = leg.stations.map((id) => stationById.get(id).name);
  const count = names.length - 1;
  const collapsible = names.length > 7;
  const hiddenCount = names.length - 4;

  const items = names.map((name, index) => {
    const isEnd = index === 0 || index === names.length - 1;
    const isExtra = collapsible && index >= 2 && index < names.length - 2;
    const classes = ["station"];
    if (isEnd) classes.push("station--end");
    if (isExtra) classes.push("station--extra");
    return `<li class="${classes.join(" ")}"${isExtra ? " hidden" : ""}>${esc(name)}</li>`;
  });

  if (collapsible) {
    const moreLabel = `Show ${hiddenCount} more ${hiddenCount === 1 ? "stop" : "stops"}`;
    const toggle = `
      <li class="stations-toggle">
        <button type="button" class="stations-toggle-btn" aria-expanded="false" data-more="${esc(moreLabel)}">
          <span class="toggle-text">${esc(moreLabel)}</span>${ICONS.chevron}
        </button>
      </li>`;
    // Insert the toggle right after the first two visible stations.
    items.splice(2, 0, toggle);
  }

  return `
    <section class="leg" style="--c:${line.color}" aria-label="${esc(line.code)} segment">
      <header class="leg-head">
        <span class="badge" style="background:${line.color};color:${line.ink}">${esc(line.code)}</span>
        <span class="leg-count">${count} ${count === 1 ? "stop" : "stops"}</span>
      </header>
      <ol class="stations">
        ${items.join("")}
      </ol>
    </section>`;
}

function transferMarkup(segment) {
  const from = stationById.get(segment.from).name;
  const to = stationById.get(segment.to).name;
  const text = from === to ? `Transfer at ${from}` : `Walk from ${from} to ${to}`;
  return `
    <div class="transfer">
      <span class="transfer-icon">${ICONS.transfer}</span>
      <div class="transfer-copy">
        <span class="transfer-label">Transfer</span>
        <span class="transfer-text">${esc(text)}</span>
      </div>
    </div>`;
}

// ------------------------------------------------------------
// Live fare data
// ------------------------------------------------------------
function fareKey(a, b) {
  return [a, b].sort().join("|");
}

function normalizeSource(value, fallback) {
  const source = value && typeof value === "object" ? value : fallback;
  if (!source || typeof source !== "object") return null;
  return {
    name: typeof source.name === "string" ? source.name.trim() : "",
    title: typeof source.title === "string" ? source.title.trim() : "",
    url: typeof source.url === "string" ? source.url.trim() : ""
  };
}

function normalizeFareData(raw) {
  if (!raw || typeof raw !== "object" || !raw.lines || typeof raw.lines !== "object") {
    return null;
  }

  const globalUpdated = typeof raw.updated === "string" ? raw.updated : "";
  const globalSource = raw.source && typeof raw.source === "object" ? raw.source : null;
  const lines = {};

  for (const [code, entry] of Object.entries(raw.lines)) {
    if (!entry || typeof entry !== "object") continue;
    const fares = {};

    if (entry.fares && typeof entry.fares === "object") {
      for (const [key, value] of Object.entries(entry.fares)) {
        const amount = Number(value);
        const parts = String(key).split("|").map((part) => part.trim());
        if (parts.length === 2 && parts[0] && parts[1] && Number.isFinite(amount) && amount >= 0) {
          fares[fareKey(parts[0], parts[1])] = amount;
        }
      }
    }

    lines[code] = {
      ...entry,
      fares,
      updated: typeof entry.updated === "string" && entry.updated ? entry.updated : globalUpdated,
      source: normalizeSource(entry.source, globalSource)
    };
  }

  return {
    currency: typeof raw.currency === "string" ? raw.currency : "PHP",
    fareType: typeof raw.fareType === "string" ? raw.fareType.trim() : "",
    updated: globalUpdated,
    source: normalizeSource(raw.source, null),
    lines
  };
}

function hasAnyFares(data) {
  return Boolean(
    data && Object.values(data.lines).some((line) => Object.keys(line.fares).length > 0)
  );
}

function lineHasFares(code) {
  return Boolean(
    fareState.data && fareState.data.lines[code] && Object.keys(fareState.data.lines[code].fares).length > 0
  );
}

function legFare(lineCode, fromId, toId) {
  const line = fareState.data && fareState.data.lines[lineCode];
  if (!line) return null;
  const amount = line.fares[fareKey(fromId, toId)];
  return typeof amount === "number" ? amount : null;
}

function computeRouteFare(route) {
  const legs = route.segments.filter((segment) => segment.type === "leg");
  if (legs.length === 0) return { legs: [], total: 0, complete: true };

  const items = [];
  let total = 0;
  let complete = true;

  for (const leg of legs) {
    const first = leg.stations[0];
    const last = leg.stations[leg.stations.length - 1];
    const fare = legFare(leg.line, first, last);
    items.push({ line: leg.line, stops: leg.stations.length - 1, fare });
    if (fare === null) complete = false;
    else total += fare;
  }

  return { legs: items, total: complete ? total : null, complete };
}

function formatPeso(amount) {
  return `₱${Number.isInteger(amount) ? amount : amount.toFixed(2)}`;
}

function formatUpdated(value) {
  if (!value) return "";
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" });
}

function safeHttpUrl(value) {
  if (typeof value !== "string" || !value.trim()) return "";
  try {
    const url = new URL(value, window.location.href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch (error) {
    return "";
  }
}

function fareSourceReference(lineCode) {
  const data = fareState.data;
  const line = data && data.lines[lineCode];
  if (!line) return "";

  const source = line.source;
  const name = source && source.name ? source.name : "";
  const title = source && source.title ? source.title : name;
  const url = source ? safeHttpUrl(source.url) : "";
  let label = "";

  if (name && url) {
    label = `<a href="${esc(url)}" title="${esc(title)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`;
  } else if (name) {
    label = esc(name);
  }

  const updated = formatUpdated(line.updated || data.updated);
  if (label && updated) return `${label} (${esc(updated)})`;
  if (label) return label;
  if (updated) return esc(`Updated ${updated}`);
  return "";
}

function fareMetaParts(result) {
  const data = fareState.data;
  if (!data) return [];

  const parts = [];
  if (data.fareType) parts.push(esc(data.fareType));

  const usedLines = [];
  if (result && result.legs && result.legs.length) {
    for (const leg of result.legs) {
      if (!usedLines.includes(leg.line)) usedLines.push(leg.line);
    }
  } else {
    for (const code of Object.keys(data.lines)) {
      if (lineHasFares(code)) usedLines.push(code);
    }
  }

  for (const code of usedLines) {
    const reference = fareSourceReference(code);
    if (reference) parts.push(reference);
  }

  if (!parts.length) {
    const updated = formatUpdated(data.updated);
    if (updated) parts.push(esc(`Updated ${updated}`));
    const source = data.source;
    const name = source && source.name ? source.name : "";
    const url = source ? safeHttpUrl(source.url) : "";
    if (name && url) {
      parts.push(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(name)}</a>`);
    } else if (name) {
      parts.push(esc(name));
    }
  }

  return parts;
}

function farePanelMarkup(route) {
  const status = fareState.status;
  const refresh = status === "loading"
    ? ""
    : `<button type="button" class="fare-refresh" data-action="refresh" aria-label="Refresh fares" title="Refresh fares">${ICONS.refresh}</button>`;

  const rowsFor = (result) => result.legs.map((leg) => `
    <div>
      <dt>${esc(leg.line)} · ${leg.stops} ${leg.stops === 1 ? "stop" : "stops"}</dt>
      <dd>${leg.fare === null ? "—" : formatPeso(leg.fare)}</dd>
    </div>`).join("");

  if (status === "ready") {
    const result = computeRouteFare(route);
    const meta = result.legs.length ? fareMetaParts(result) : [];

    if (result.complete && result.legs.length === 0) {
      return `
        <aside class="fare-panel fare-panel--live" aria-label="Fare estimate">
          ${refresh}
          <p class="fare-label">Estimated fare</p>
          <p class="fare-amount"><span class="fare-currency">₱</span><span class="fare-value">0</span></p>
          <span class="fare-badge fare-badge--live">Walk transfer</span>
          <dl class="fare-rows">
            <div><dt>Train fare</dt><dd>₱0</dd></div>
          </dl>
          <p class="fare-note">These linked stations are a short walk apart — no train ride needed.</p>
        </aside>`;
    }

    if (result.complete) {
      const amount = Number.isInteger(result.total) ? String(result.total) : result.total.toFixed(2);
      return `
        <aside class="fare-panel fare-panel--live" aria-label="Fare estimate">
          ${refresh}
          <p class="fare-label">Estimated fare</p>
          <p class="fare-amount"><span class="fare-currency">₱</span><span class="fare-value">${esc(amount)}</span></p>
          <span class="fare-badge fare-badge--live">Live fares</span>
          <dl class="fare-rows">${rowsFor(result)}</dl>
          <p class="fare-note">${meta.length ? meta.join(" · ") : "Fares from the live data feed."}</p>
        </aside>`;
    }

    return `
      <aside class="fare-panel" aria-label="Fare estimate">
        ${refresh}
        <p class="fare-label">Estimated fare</p>
        <p class="fare-amount"><span class="fare-currency">₱</span><span class="fare-value fare-value--empty">—</span></p>
        <span class="fare-badge fare-badge--partial">Partial fares</span>
        <dl class="fare-rows">${rowsFor(result)}</dl>
        <p class="fare-note">Some legs of this route aren’t in the fare feed yet.${meta.length ? ` ${meta.join(" · ")}` : ""}</p>
      </aside>`;
  }

  if (status === "loading") {
    return `
      <aside class="fare-panel" aria-label="Fare estimate">
        <p class="fare-label">Estimated fare</p>
        <p class="fare-amount"><span class="fare-currency">₱</span><span class="fare-value fare-value--empty">—</span></p>
        <span class="fare-badge">Checking fares…</span>
        <dl class="fare-rows">
          <div><dt>Base fare</dt><dd>—</dd></div>
          <div><dt>Per-km rate</dt><dd>—</dd></div>
          <div><dt>Transfer fee</dt><dd>—</dd></div>
        </dl>
        <p class="fare-note">Looking up the latest fare data…</p>
      </aside>`;
  }

  if (status === "error") {
    return `
      <aside class="fare-panel" aria-label="Fare estimate">
        ${refresh}
        <p class="fare-label">Estimated fare</p>
        <p class="fare-amount"><span class="fare-currency">₱</span><span class="fare-value fare-value--empty">—</span></p>
        <span class="fare-badge fare-badge--error">Feed offline</span>
        <dl class="fare-rows">
          <div><dt>Base fare</dt><dd>—</dd></div>
          <div><dt>Per-km rate</dt><dd>—</dd></div>
          <div><dt>Transfer fee</dt><dd>—</dd></div>
        </dl>
        <p class="fare-note">Couldn’t load the fare feed right now. Check your connection, then hit refresh.</p>
      </aside>`;
  }

  // "empty" — the feed loaded, but it contains no rates yet.
  return `
    <aside class="fare-panel" aria-label="Fare estimate">
      ${refresh}
      <p class="fare-label">Estimated fare</p>
      <p class="fare-amount"><span class="fare-currency">₱</span><span class="fare-value fare-value--empty">—</span></p>
      <span class="fare-badge">Coming soon</span>
      <dl class="fare-rows">
        <div><dt>Base fare</dt><dd>—</dd></div>
        <div><dt>Per-km rate</dt><dd>—</dd></div>
        <div><dt>Transfer fee</dt><dd>—</dd></div>
      </dl>
      <p class="fare-note">Fare data isn’t loaded yet. Your route is ready — the price tag comes later.</p>
    </aside>`;
}

function routeMarkup(route) {
  let transferLabel = "Direct ride";
  if (route.walkOnly) {
    transferLabel = "Walk transfer";
  } else if (route.transfers > 0) {
    transferLabel = `${route.transfers} ${route.transfers === 1 ? "transfer" : "transfers"}`;
  }
  const directRide = route.transfers === 0 && !route.walkOnly;

  return `
    <div class="route-meta">
      <p class="result-label">Your route</p>
      <div class="chips">
        <span class="chip">${route.stops} ${route.stops === 1 ? "stop" : "stops"}</span>
        <span class="chip${directRide ? " chip--good" : ""}">${transferLabel}</span>
      </div>
    </div>
    <div class="route-body">
      <div class="timeline">
        ${route.segments.map((segment) => (
          segment.type === "leg" ? legMarkup(segment) : transferMarkup(segment)
        )).join("")}
      </div>
      ${farePanelMarkup(route)}
    </div>`;
}

// ------------------------------------------------------------
// Rendering & events
// ------------------------------------------------------------
const els = {};

function render() {
  const fromId = els.from.value;
  const toId = els.to.value;

  if (!fromId || !toId) return;

  if (fromId === toId) {
    els.result.innerHTML = emptyState(
      "You’re already there",
      "Pick a different destination to plan your ride."
    );
    return;
  }

  const route = buildRoute(fromId, toId);
  if (!route) {
    els.result.innerHTML = emptyState(
      "No route found",
      "We couldn’t connect those two stations. Try another pair."
    );
    return;
  }

  els.result.innerHTML = routeMarkup(route);
  bindResultActions();
}

function bindResultActions() {
  bindToggles();
  els.result.querySelectorAll('[data-action="refresh"]').forEach((btn) => {
    btn.addEventListener("click", () => loadFares());
  });
}

function bindToggles() {
  els.result.querySelectorAll(".stations-toggle-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const leg = btn.closest(".leg");
      const wasExpanded = btn.getAttribute("aria-expanded") === "true";

      leg.querySelectorAll(".station--extra").forEach((item) => {
        item.hidden = wasExpanded;
      });

      btn.setAttribute("aria-expanded", String(!wasExpanded));
      btn.classList.toggle("is-open", !wasExpanded);
      btn.querySelector(".toggle-text").textContent = wasExpanded
        ? btn.dataset.more
        : "Show fewer stops";
    });
  });
}

function populateSelect(select, defaultValue) {
  for (const line of LINES) {
    const group = document.createElement("optgroup");
    group.label = `${line.code} · ${line.tag}`;

    line.stations.forEach(([id, name]) => {
      const option = document.createElement("option");
      option.value = id;
      option.textContent = name;
      group.appendChild(option);
    });

    select.appendChild(group);
  }
  select.value = defaultValue;
}

function renderLines() {
  els.linesGrid.innerHTML = LINES.map((line) => {
    const first = line.stations[0][1];
    const last = line.stations[line.stations.length - 1][1];
    const count = line.stations.length;
    const dots = line.stations.map(() => '<span class="mini-dot"></span>').join("");

    return `
      <article class="line-card" style="--c:${line.color}">
        <div class="line-card-top">
          <span class="badge" style="background:${line.color};color:${line.ink}">${esc(line.code)}</span>
          <span class="line-tag">${esc(line.tag)}</span>
        </div>
        <p class="line-desc">${esc(line.description)}</p>
        <div class="line-route" role="img" aria-label="From ${esc(first)} to ${esc(last)}">
          <div class="line-route-track" aria-hidden="true">
            <span class="route-pin"></span>
            <span class="route-pin"></span>
          </div>
          <div class="line-route-names">
            <span>${esc(first)}</span>
            <span>${esc(last)}</span>
          </div>
        </div>
        <div class="line-card-meta">
          <div class="mini-dots" aria-hidden="true">${dots}</div>
          <span class="line-count">${count} stations</span>
        </div>
        <div class="line-card-foot">
          <span>Fare table</span>
          <span class="soon-pill${lineHasFares(line.code) ? " soon-pill--live" : ""}">${lineHasFares(line.code) ? "Live" : "Coming soon"}</span>
        </div>
      </article>`;
  }).join("");
}

// ------------------------------------------------------------
// Fare feed lifecycle
// ------------------------------------------------------------
function updateHeaderStatus() {
  const status = fareState.status;
  const nav = document.getElementById("nav-fare-status");
  const pill = document.getElementById("planner-fare-status");
  const pillText = document.getElementById("planner-fare-status-text");
  const stat = document.getElementById("stat-fares");

  let navText = "Fares coming soon";
  let pillLabel = "Fares pending";
  let statText = "—";
  let tone = "";

  if (status === "loading") {
    navText = "Checking fares…";
    pillLabel = "Checking fares…";
    statText = "…";
  } else if (status === "ready") {
    navText = "Live fares";
    pillLabel = "Fares live";
    statText = "Live";
    tone = "live";
  } else if (status === "error") {
    navText = "Fares offline";
    pillLabel = "Fares offline";
    statText = "Offline";
    tone = "error";
  }

  if (nav) {
    nav.textContent = navText;
    nav.dataset.tone = tone;
  }
  if (pill) pill.dataset.tone = tone;
  if (pillText) pillText.textContent = pillLabel;
  if (stat) stat.textContent = statText;
}

function syncFareUI() {
  renderLines();
  render();
  updateHeaderStatus();
}

function loadFares({ silent = false } = {}) {
  if (!silent && fareState.status !== "loading") {
    fareState.status = "loading";
    syncFareUI();
  }

  const hadData = hasAnyFares(fareState.data);
  const requestId = (fareRequestId += 1);

  const url = new URL(FARE_DATA_URL, window.location.href);
  url.searchParams.set("v", String(Date.now()));

  const script = document.createElement("script");
  let settled = false;

  const settle = (ok) => {
    if (settled) return;
    settled = true;
    script.remove();

    // A newer request superseded this one — let it update the state.
    if (requestId !== fareRequestId) return;

    if (ok) {
      const data = normalizeFareData(window.SAKAY_FARES);
      if (data) {
        fareState.data = data;
        fareState.status = hasAnyFares(data) ? "ready" : "empty";
        fareState.error = "";
      } else {
        ok = false;
        fareState.error = "Invalid fare data";
      }
    }

    if (!ok) {
      if (!fareState.error) fareState.error = "Unable to load fares";
      // If we already had fares, a failed background refresh keeps them on screen.
      if (!hadData) {
        fareState.data = null;
        fareState.status = "error";
      }
    }

    fareState.lastChecked = Date.now();
    syncFareUI();
  };

  // Clear the previous payload so a failed request can't reuse stale data.
  window.SAKAY_FARES = undefined;
  script.src = url.toString();
  script.async = true;
  script.onload = () => settle(true);
  script.onerror = () => settle(false);
  document.head.appendChild(script);
}

function init() {
  els.from = document.getElementById("from-station");
  els.to = document.getElementById("to-station");
  els.swap = document.getElementById("swap-btn");
  els.result = document.getElementById("result");
  els.linesGrid = document.getElementById("lines-grid");
  els.form = document.getElementById("trip-form");

  populateSelect(els.from, "l1-fpj");
  populateSelect(els.to, "l2-antipolo");
  renderLines();
  render();
  updateHeaderStatus();
  loadFares();

  const statStations = document.getElementById("stat-stations");
  if (statStations) statStations.textContent = String(stationById.size);

  const year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());

  els.from.addEventListener("change", render);
  els.to.addEventListener("change", render);
  els.form.addEventListener("submit", (event) => event.preventDefault());

  const swapIcon = els.swap.querySelector("svg");
  let swapTurns = 0;
  els.swap.addEventListener("click", () => {
    const previousFrom = els.from.value;
    els.from.value = els.to.value;
    els.to.value = previousFrom;
    swapTurns += 1;
    swapIcon.style.transform = `rotate(${swapTurns * 180}deg)`;
    render();
  });

  // Keep fares fresh: refetch when the tab regains focus after a while,
  // and periodically while it stays open.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && Date.now() - fareState.lastChecked > FARE_REFRESH_MS) {
      loadFares({ silent: true });
    }
  });
  window.setInterval(() => {
    if (document.visibilityState === "visible") loadFares({ silent: true });
  }, FARE_REFRESH_MS);
}

if (typeof document !== "undefined") {
  init();
}



