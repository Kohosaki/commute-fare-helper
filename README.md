# Sakay — LRT & MRT Route + Fare Helper

A small static website that plans routes across Metro Manila's LRT-1, LRT-2 and MRT-3 and shows live single-journey fares from a data feed.

- `index.html` — page markup
- `styles.css` — responsive design
- `script.js` — station data, route finding, fare loading/rendering
- `fares.js` — the fare feed the site loads at runtime (seeded from official operator fare matrices)

## Run it

Just open `index.html` — double-clicking it works, no server needed. Fares load from `fares.js` in the same folder.

For live refreshes while browsing, serve the folder over `http(s)` or host it on GitHub Pages, Netlify, Vercel or Cloudflare Pages:

```powershell
# any static server works, e.g.
npx serve .
# or
python -m http.server 8080
```

## Where the fares come from

The feed contains the full station-to-station **single-journey** (walk-up ticket) matrix for each line, taken from the operators' published matrices:

| Line | Basis | Rate effective | Source |
| --- | --- | --- | --- |
| LRT-1 | Single Journey Fare Matrix (₱20–₱55, 25 stations) | April 2, 2025 | [LRMC — Fare Matrix](https://lrmc.ph/our-business-featured/fare-matrix/) |
| LRT-2 | Single Journey Fare Matrix with 50% discount (₱8–₱18, 13 stations) | March 23, 2026 | [LRTA — Tickets and Fares](https://www.lrta.gov.ph/tickets-and-fares/) |
| MRT-3 | Fare Matrix with 50% discount (₱6–₱14, 13 stations) | March 23, 2026 | [DOTr MRT-3 — Fare matrix (PDF)](https://www.dotrmrt3.gov.ph/discounted-fare-matrix.pdf) |

Notes:

- **LRT-1 is not included** in the March 23, 2026 50% discount for LRT-2 and MRT-3; LRMC's page still lists the April 2, 2025 matrices.
- LRT-1 and LRT-2 stored-value (beep card) fares are lower than single-journey fares. Sakay shows single-journey fares for all lines; if you'd rather show beep-card rates, replace the LRT-1/LRT-2 `fares` tables with those matrices (LRMC's SVC image and LRTA's stored-value discount matrix).
- Matrix station names are mapped onto the site's station IDs by position. Naming differences: LRT-1 **Asia World** = PITX, **Redemptorist** = Redemptorist-Aseana, **MIA** = MIA Road, **Ninoy Aquino** = Ninoy Aquino Avenue, **United Nations** = UN Avenue, **Central Terminal** = Central, **Doroteo Jose** = D. Jose; LRT-2 **Betty Go-Belmonte** = Betty Go, **Araneta Center-Cubao** = Cubao, **Marikina–Pasig** = Marikina.
- The matrices were transcribed from the official images/PDF and checked for symmetry and completeness. Fares and discounts can change — confirm at the station or on the official pages above.

## How live fares work

Fares are **not hard-coded** in the app. On page load, and again whenever the tab regains focus or every 5 minutes, `script.js` injects a cache-busted `<script>` tag for `FARE_DATA_URL` (`fares.js` by default) and re-renders the fare panel.

`fares.js` is a plain data script that assigns the fare object to `window.SAKAY_FARES`:

```js
window.SAKAY_FARES = {
  "version": 2,
  "currency": "PHP",
  "fareType": "Single-journey fares",
  "updated": "2026-03-23",
  "lines": { /* ...full feed in fares.js... */ }
};
```

Using a data script instead of `fetch()` means the feed loads even when `index.html` is opened via `file://` (where browsers block `fetch()` of local files). When the site is hosted, editing `fares.js` updates it on the next load/refresh — no code changes. To keep the feed somewhere else, point `FARE_DATA_URL` in `script.js` at any hosted JS data file.

### Updating the fare feed

Edit the object in `fares.js`:

```js
window.SAKAY_FARES = {
  "version": 2,
  "currency": "PHP",
  "fareType": "Single-journey fares",
  "updated": "2026-03-23",
  "lines": {
    "LRT-1": {
      "type": "matrix",
      "updated": "2025-04-02",
      "source": {
        "name": "LRMC",
        "title": "Light Rail Manila Corporation — LRT-1 fare matrix",
        "url": "https://lrmc.ph/our-business-featured/fare-matrix/"
      },
      "fares": {
        "l1-balintawak|l1-fpj": 20,
        "l1-baclaran|l1-fpj": 45,
        "l1-doroteo|l1-fpj": 30
      }
    },
    "LRT-2": { "type": "matrix", "updated": "2026-03-23", "source": { "name": "LRTA", "url": "https://www.lrta.gov.ph/tickets-and-fares/" }, "fares": {} },
    "MRT-3": { "type": "matrix", "updated": "2026-03-23", "source": { "name": "DOTr MRT-3", "url": "https://www.dotrmrt3.gov.ph/discounted-fare-matrix.pdf" }, "fares": {} }
  }
};
```

- Keys are `stationIdA|stationIdB` (order does not matter; values can be numbers or numeric strings). Station IDs live in the `LINES` array in `script.js`, e.g. `l1-fpj`, `l1-doroteo`, `l2-recto`, `cubao`, `m3-taft`.
- A trip spanning multiple lines sums the fare of each line's leg (each line is a separate ticket). Walking transfers between linked stations cost nothing extra.
- Leave a line's `fares` empty (or omit pairs) and the UI shows `—` / "Partial fares" for routes that use it.
- `fareType` is shown at the start of the fare panel note; each line's `updated` date and `source` (name + link + optional `title`) are shown for the lines used by the current route. Top-level `updated`/`source` act as fallbacks if a line omits them.

### Keeping it updated automatically

There is no official machine-readable fare API for LRT/MRT in the Philippines — operators publish fare matrices as images or PDFs. So automatic updates need one of these:

1. **Manual / editorial:** update `fares.js` (or a hosted sheet converted to the same format) when DOTr or the operators announce a fare change.
2. **Scheduled check (GitHub Actions cron):** periodically fetch the official fare-matrix pages, compare hashes/URLs with the last run, and open an issue or commit a new `fares.js` when they change.
3. **Serverless scraper / OCR:** a function that extracts the matrix from official images/PDFs and serves it as a JS data file — most automated, but brittle when source pages change.

## UI states

| Feed state | Fare panel | Header pill |
| --- | --- | --- |
| Loading | `₱ —` + "Checking fares…" | Checking fares… |
| Has fares | Total + per-line breakdown, "Live fares", fare type, effective dates and source links | Live fares |
| Reachable but empty | `₱ —` + "Coming soon" | Fares coming soon |
| Unreachable | `₱ —` + "Feed offline" + refresh button | Fares offline |

A refresh button in the fare panel re-loads the feed on demand.
