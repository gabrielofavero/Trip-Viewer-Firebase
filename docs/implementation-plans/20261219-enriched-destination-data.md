# Enriched Destination Data Linked to a Trip

- **Date:** 2026-12-19
- **Status:** Done — P0–P9 delivered (P0–P8 on 2026-12-19; deployed as 2.30.0 build 93 + production feed on 2026-12-20); decisions resolved (decision 7 revised 2026-12-19: travel line in the detail dialog only — removed from cards)
- **Scope:** Destination document ↔ trip associations, per-entry travel info (distance / duration / transport), trip editor enrichment toggle, destination page detail-dialog travel info + travel sort/filter, test-data pipeline (prod backup → local → feed → local backup → post-deploy prod restore)
- **Backlog ticket:** F212 (in README Done)

## Viability verdict

| Claim                                                                            | Verdict   | Detail                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------------- | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A destination document can hold the trip associations and per-entry travel data  | ✅        | `destinations/{destId}` is a self-contained document; category entries are maps keyed by entry id (`PlaceItem`), so extra fields (`tripTravel`) survive if the editor's save carries them (`set-destination.ts`).                                                                                                                                                                                                                        |
| The destination editor can list trips that link this destination                 | ⚠️      | Trip summaries (`users/{uid}/tripSummaries`) do **not** contain `destinationRefs`. The editor must read the user's trip summaries, then fetch each own trip doc (`get(trips/{id})`) and filter by `destinationRefs[].id === DOCUMENT_ID`. A user has few trips, so the extra reads are acceptable.                                                                                                                                 |
| The destination editor can list the selected trip's hotels                       | ✅        | `getAccommodations(tripId)` (`database.ts`) / `getTripAccommodations` (`trip.service.ts`) reads `trips/{tripId}/accommodations`; `firestore.rules` allows the trip owner (and active-trip readers).                                                                                                                                                                                                                                  |
| Trip save can push the association into linked destination documents             | ✅        | `utils/set.ts` → `setDocument()` accepts async `batchFunctions(ops)` before commit; `ops.update('destinations/{id}', { associatedTrips })` only replaces that field. `DOCUMENT_ID` is already resolved for new trips (`ops.create` runs before batch functions). Guard: only destinations whose `sharing.owner === current uid` can be updated (rules: `canUpdateDoc()`), so shared foreign-owned destinations must be skipped. |
| Destination page can show travel info only in trip context                       | ✅        | `mountDestination(container, { destinationId, tripId, … })` receives `tripId` from `destination.html?t=…`/`?v=…` and from the view.html lightbox (`tripId: DOCUMENT_ID`, `pages/trip-detail/support/embed.ts`). No `tripId` → render exactly what exists today.                                                                                                                                                                |
| Sort / filter can be extended with travel criteria                               | ✅        | `sort.ts` / `filter.ts` are section-driven per category (`SORT_OPTIONS`, `FILTER_OPTIONS`, `shouldDisplay*()`), and the drawer renders every section present. New `travel` section gated by a `shouldDisplayTravel()` helper.                                                                                                                                                                                                      |
| Summary mirrors need new fields                                                  | ✅ (none) | Destination summary mirrors only `title`, `currency`, `image`, `version`; trip summary mirrors `title`, `start`, `end`, `colors`, `image`, `modules`, `pin`, `version`, `travelers`. The new fields are not mirrored — app saves need no summary change; **direct data scripts still bump `version.lastUpdated` and patch the summaries**.                                                                    |
| Prod backup → local restore → feed → local backup → post-deploy prod restore | ✅        | `tmp/prod-to-local.mjs` already copies the whole production Firestore + Auth users into the emulator; backups follow `tmp/prd-backup-<timestamp>.json`; prod patches use the Firestore REST helper (`.github/skills/destination-feeding/scripts/firestore-rest.mjs`, merge-only field masks).                                                                                                                                              |

## Key facts (grounded in the codebase)

| Concern                      | Where                                                                                                                                                                                         | Fact                                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Destination schema           | `public/assets/ts/models/schema.ts` (`Destination`, `PlaceItem`, `DestinationRef`, `Trip`)                                                                                          | Categories are `Record<entryId, PlaceItem>`; entries are 5-char ids (`utils/dom.ts` → `getRandomID`). `Trip` has no enrichment flag yet.                                                                                                                   |
| Destination editor HTML      | `public/edit/destination.html` `section[data-category="basic-information"]`                                                                                                               | Title, currency, images, delete. Entry accordions are generated per category (`.accordion-item`, `.accordion-body`).                                                                                                                                            |
| Destination editor load      | `pages/edit-destination/existing-destination.ts` (`populateExistingDestinationForm`, `loadBasicDestinationData`, `loadExistingDestination`, `addDestinationHTML`)                   | Rebuilds entries from `FIRESTORE_DESTINATIONS_DATA[category]`.                                                                                                                                                                                                    |
| Entry accordion templates    | `pages/edit-destination/new-destination.ts` (`addRestaurants`, `addSnacks`, `addNightlife`, `addTourism`, `addShopping`)                                                          | Five near-duplicate jQuery templates; each calls `addDestinationsListeners(category, j)` / `addListenerToRemoveDestination`.                                                                                                                                    |
| Destination save             | `pages/edit-destination/set-destination.ts` (`buildDestinationObject`, `buildDestinationCategoryObject`) + `edit-destination.ts` (`runDestinationSave` → `setDocument`)          | `buildDestinationCategoryObject` spreads the existing item then overwrites known fields — unknown fields survive only if explicitly re-emitted. `setDocument` computes a minimal diff and syncs the user summary when `title/currency/image/version` change. |
| Trip editor destinations tab | `public/edit/trip.html` `section[data-category="destinations"]`; `pages/edit-trip/existing-trip.ts` (`loadDestinationsData`); `new-trip.ts` (`loadNewTrip`, `loadDestinations`) | Picker cards `#destinations-checkboxes .destination-card[data-destination-id]`.                                                                                                                                                                                   |
| Trip save                    | `pages/edit-trip/set-trip.ts` (`getTripObjectFull`, `setTripData`)                                                                                                                      | `destinationRefs: await getDestinationsArray()`; batch functions: `setProtectedDataAndExpenses`, `writeTripSubcollections`, `writeQueuedPeople`. `FIRESTORE_ACCOMMODATIONS_NEW_DATA` is populated in `buildTripObject()` before batch functions run.    |
| Accommodations               | `pages/edit-trip/categories/accommodation.ts` (`getAccommodationArray`)                                                                                                                   | Accommodation ids are 5-char, `name` is the display name; loaded via `getAccommodations(tripId)`.                                                                                                                                                               |
| Destination page mount       | `pages/destination/mount.ts` (`mountDestination`, `loadDestinationByType`, `applyContent`, `LazyGrid` render call → `getDestinationCardHTML`)                                    | `mountDestination` reads destination doc + optional trip data; `loadPlannedDestination()` builds trip context today.                                                                                                                                            |
| Card render                  | `pages/destination/support/card.ts` (`getDestinationCardHTML`, `getCardBadgesHTML`)                                                                                                     | Card = image + badges + body/title. Badges: planned check (trip-only) + priority score circle.                                                                                                                                                                      |
| Trip context                 | `pages/destination/support/trip.ts` (`getTripData`, `refreshTripData`, `loadPlannedDestination`, `PLANNED_DESTINATION`)                                                             | Only `TRIP_ID` + itinerary drive planned state today.                                                                                                                                                                                                             |
| Sort / filter                | `pages/destination/support/sort-and-filter/{sort,filter,sort-and-filter}.ts`, `support/drawer.ts`, `support/preferences.ts`                                                             | Options cached per category in module objects (`SORT_OPTIONS`, `FILTER_OPTIONS`); preferences persisted in `sessionStorage` (`destinations-filtered-preferences`, `destinations-sorted-preferences`).                                                     |
| Actions                      | `ui/actions.ts`                                                                                                                                                                             | Delegated `[data-action]`; `[data-stop-propagation]` stops the outer action (needed for a switch button inside a card).                                                                                                                                         |
| Translations                 | `public/assets/json/languages/en.json`, `pt.json`; `i18n/translation.ts`                                                                                                                | `translate(key, { param })` replaces `{{param}}`.                                                                                                                                                                                                               |
| CSS                          | `public/assets/css/destination/destination.css` (`.dest-card-body`, `.dest-card-title`), `public/assets/css/edit/edit.css`                                                            | Theme/neutral tokens only (`css-ui-patterns`).                                                                                                                                                                                                                    |
| View lightbox                | `pages/trip-detail/support/embed.ts` → `openDestinationLightbox()`                                                                                                                       | Calls `mountDestination(container, { destinationId, tripId: DOCUMENT_ID, type, data: getState() })` — trip context is present.                                                                                                                                   |
| Static export                | `static-export/data-gather.ts` → `backup/document-bundle.ts`                                                                                                                             | Destination export is standalone (no trip context) → no enriched line. Trip export embeds destination data; verify trip id resolution in static mode during implementation.                                                                                        |
| Backup / import              | `backup/import-documents.ts`                                                                                                                                                                | Import assigns new trip/destination ids and remaps `destinationRefs`; `associatedTrips[].tripId` would need remapping or graceful stale handling.                                                                                                               |
| Test tooling                 | `tmp/prod-to-local.mjs`, `scripts/dev/query-firestore.js`, `scripts/dev/ntfy.mjs`, `.github/skills/destination-feeding/scripts/firestore-rest.mjs`                                    | Prod → emulator copy, emulator queries (Admin SDK), Firestore REST bulk patches.                                                                                                                                                                                   |

## Where the proposal diverges from reality

1. **"Just like we don't show priority outside a trip"** — the priority score badge is actually rendered in both standalone and trip contexts (`card.ts` → `getScoreBadgeHTML`). The enriched line is gated strictly on **trip context** (`mountDestination` received a `tripId`), so the standalone destination page stays byte-for-byte visually unchanged (no empty line, no layout shift).
2. **"List of trips that already have the destination linked"** — trip summaries don't carry destination links, so the editor reads the user's trip docs to filter the list (not just summaries). Shared trips/foreign-owned destinations are out of scope (destination save requires ownership).
3. **"This creates an id for us to associate"** — the association id is a `DestinationTripLink.id` (5-char, `getRandomID` with pool from existing link ids) created when the trip is selected in the destination editor (or appended by the trip save). Every entry's travel list is keyed by this id: `entry.tripTravel[linkId]`.
4. **Trip checkbox + destination write** — the checkbox is stored on the trip (`enrichedDestinations`, missing = `true` so legacy trips behave as checked). On trip save, checked = ensure each linked destination has an association for this trip; if one already exists it is left untouched ("if so, just ignore"); unchecked = no write (nothing is deleted). Destinations not owned by the signed-in user are skipped so the batch doesn't fail the rules. **Unchecked hides the enriched info on the destination page for that trip** (associations/data are kept); a separate unchecked cleanup checkbox in the destination editor lets the owner delete travel info that is no longer used.
5. **"Shortest distance" + switch** — "shortest" is the option with the smallest distance normalized to meters (tie → shortest duration); options are ordered by distance ascending and the switch icon cycles that ordered list (selection resets on page reload).
6. **"More than 1h away (no transportation method have something shorter than 1h)"** — defined as: the entry has travel options and **every** option is ≥ 60 min (no option is shorter than 1 h).
7. **Backup/restore & static export** — no new summary fields; whole-document backup carries the new fields automatically. Trip import must remap/clear `associatedTrips[].tripId` (see P8). Static destination export has no trip context → unchanged.

## Data model

### Destination document (`destinations/{destId}`)

```ts
interface Destination {
	// …existing fields…
	associatedTrips?: DestinationTripLink[];
	restaurants: Record<string, PlaceItem & { tripTravel?: Record<string, TravelOption[]> }>;
	// same Map for snacks / nightlife / tourism / shopping
}

interface DestinationTripLink {
	id: string;                // 5-char [A-Za-z0-9], unique inside the destination
	tripId: string;            // trips/{tripId}
	tripTitle: string;         // denormalized (selects, labels, trip-deleted fallback)
	accommodationId: string;   // trips/{tripId}/accommodations/{id}; '' = manual text / unresolved
	accommodationName: string; // snapshot shown in the card line (hotel name or free text)
	createdAt: string;         // ISO 8601
}

type TravelTransport =
	| 'walk' | 'car' | 'bus' | 'metro' | 'train'
	| 'public_transport' | 'plane' | 'bike' | 'boat' | 'other';

type DistanceUnit = 'm' | 'km' | 'mi' | 'yd' | 'ft'; // metric first: m, km, mi, yd, ft

interface TravelOption {
	transport: TravelTransport;
	durationMinutes: number;               // integer minutes (approx.)
	distance: { value: number; unit: DistanceUnit };
}
```

### Trip document (`trips/{tripId}`)

```ts
interface Trip {
	// …existing fields…
	enrichedDestinations?: boolean; // checkbox in the Destinations tab; missing = true
}
```

- `enrichedDestinations === false` hides the trip's travel info on the destination page (detail-dialog travel line + travel sort/filter) while keeping the destination document data intact.

- Not mirrored in `tripSummaries` and not a form of cache for the destination page (the page reads the destination document + the association link, which already carries `accommodationName`).
- The auto-link write on trip save touches only `associatedTrips` on the destination document (no `version` bump there, so summaries never go stale).

## End-to-end flow

```mermaid
flowchart TD
  subgraph Trip editor
    A[Destinations tab<br/>enriched-destinations-enabled checkbox<br/>default ON] --> B[Save trip]
    B --> C{enabled & module on?}
    C -- yes --> D[writeDestinationTripLinks batch fn]
    D --> E[For each linked destination owned by uid:<br/>has link for this trip? skip : append link]
    E --> F[ops.update destinations/{id} associatedTrips]
  end

  subgraph Destination editor
    G[Basic information → Associated trips] --> H{Trips linked to this destination?}
    H -- none --> H1[Message: link a trip to this destination first]
    H -- some --> I[Pick trip]
    I --> J[Pick accommodation from trip hotels<br/>1 hotel = auto · 0 = manual input · Manual option always]
    J --> K[Link id created / reused<br/>→ associatedTrips]
    K --> L[Each entry accordion → trip travel rows<br/>distance + unit · duration · transport · add/remove]
    L --> M[Save destination<br/>associatedTrips + entry.tripTravel[linkId]]
  end

  subgraph Destination page
    N[Open from view trip lightbox<br/>tripId present] --> O[resolve link for tripId]
    O --> P[Card line: X from accommodation by transport distance<br/>default = shortest distance · switch cycles options]
    P --> Q[Sort: distance closest/furthest]
    P --> R[Filter: <30m walk · <30m any · over 1h]
    S[Open standalone<br/>no tripId] --> T[Unchanged UI — no travel line, no travel sort/filter]
  end

  M -. data consumed by .-> N
  F -. seeds link .-> G
```

## Phases

### P0 — Data model & pure travel logic

**Files:** `public/assets/ts/models/schema.ts`, new `public/assets/ts/models/trip-travel.model.ts`

- Extend `Destination` (`associatedTrips?`), `PlaceItem` (`tripTravel?`), `Trip` (`enrichedDestinations?`); add `DestinationTripLink`, `TravelOption`, `TravelTransport`, `DistanceUnit`.
- New pure module `trip-travel.model.ts` (no DOM, no Firestore):
  - constants: `TRAVEL_TRANSPORTS`, `DISTANCE_UNITS`, thresholds (`30`, `60`), unit conversion factors;
  - `toMeters(distance)`, `formatDistance(distance)`, `formatDuration(minutes)` (e.g. `15 min`, `1h 05min`), `getTravelCardText(link, option)` (uses `translate('destination.tripTravel.card', { duration, accommodation, transport, distance })`);
  - `getTripLink(dest, tripId)`, `isTripEnrichmentEnabled(trip)`, `getEntryTravelOptions(entry, linkId)` (validated, sorted by distance asc → duration asc), `getDefaultTravelOption(options)`, `cycleTravelOption(options, index)`;
  - filter/sort predicates: `matchesTravelFilter(options, filterValue)`, `minTravelDistanceMeters(options)`, `minTravelDuration(options)`;
  - `createTripLinkId(existingIds)` wrapping `getRandomID({ pool })`;
  - exported constants consumed by the UI phases: `TRAVEL_TRANSPORTS`, `DISTANCE_UNITS` (`m, km, mi, yd, ft`), `TRAVEL_FILTER_OPTIONS` (`under_30_walk`, `under_30_any`, `over_60_any`), `TRAVEL_SORT_VALUES` (`closest_first`, `furthest_first`), thresholds (30 / 60).
- **Delivered:** model/types + `public/assets/ts/models/trip-travel.model.ts` + unit test `scripts/tests/trip-travel.test.js`.

### P1 — Edit destination: Associated trips + accommodation

**Files:** `public/edit/destination.html`, new `pages/edit-destination/categories/associated-trips.ts`, `pages/edit-destination/edit-destination.ts`, `pages/edit-destination/existing-destination.ts`, `pages/edit-destination/set-destination.ts`

- **HTML (basic-information section):** new block `#associated-trips-section` with:
  - select `#associated-trip-select` (placeholder + linked trips),
  - empty-state message `#associated-trips-empty` ("Link a trip to this destination first — Trip editor → Destinations"),
  - accommodation row `#associated-accommodation-row`: select `#associated-accommodation-select` (hotels + `Manual` option) and manual text input `#associated-accommodation-manual`.
- **New module `associated-trips.ts`:**
  - `loadAssociatedTripsPage()` — `getUID()` → `getUserTripSummaries(uid)` → fetch each trip doc (`get('trips/{id}', false)`) → keep trips whose `destinationRefs`/`destinations` contain `DOCUMENT_ID` (and are owned by the uid) → sort by title → populate the select. If empty → show the message and hide the accommodation row.
  - Restore saved `FIRESTORE_DESTINATIONS_DATA.associatedTrips` (selected trip, hotel/manual selection); keep stale links (trip no longer linked) untouched in the save payload.
  - `onAssociatedTripSelect(tripId)` — `getAccommodations(tripId)`:
    - 0 hotels → show manual input only;
    - 1 hotel → auto-select it;
    - 2+ hotels → select with hotels + `Manual`, default to saved selection (placeholder "Select accommodation" when none was saved yet);
    - `Manual` → free-text input (`accommodationId: ''`, `accommodationName: text`).
    - Creates a `DestinationTripLink` with a fresh `id` when the trip wasn't associated before; keeps the existing id/key otherwise.
  - `getAssociatedTripsObject()` — normalized array for saving (trims, drops entries without `tripId`, refreshes hotel name from the fetched list when `accommodationId` still exists).
  - `getActiveAssociationIds()` / dispatch `destination:associatedTripsChanged` so entry blocks re-render.
- **Cleanup checkbox (resolved decision 6):** unchecked-by-default switch in the basic-information block — when checked on save, remove travel data no longer used: `associatedTrips` links whose trip either is not linked to the destination anymore, has `enrichedDestinations === false`, or whose `accommodationName` is empty; and every entry's `tripTravel[linkId]` for those removed links (plus empty `tripTravel` objects). Label e.g. "Delete travel info from trips that no longer share enriched data".
- **Wiring:** call `loadAssociatedTripsPage()` after the destination document is loaded and before `snapshotFormState()` (`edit-destination.ts`); re-render entry trip-travel blocks on change.
- **Save:** `buildDestinationObject()` in `set-destination.ts` writes `associatedTrips` (keep `[]` / omit when empty; diff-based save writes only the field).
- **Delivered:** `public/assets/ts/pages/edit-destination/categories/associated-trips.ts`, HTML block + en/pt keys + CSS, `edit-destination.ts` load hook, `set-destination.ts` save + cleanup pruning. Entry-block re-render listener (`destination:associatedTripsChanged`) is consumed in P2.

### P2 — Edit destination: per-entry trip travel editor

**Files:** new `pages/edit-destination/categories/trip-travel.ts`, `pages/edit-destination/new-destination.ts`, `pages/edit-destination/existing-destination.ts`, `pages/edit-destination/set-destination.ts`

- **UI block per entry** (inserted into each `.accordion-body` by a shared helper so the 5 templates stay untouched): container `#<category>-trip-travel-<j>`, one sub-block per association in `associatedTrips`:
  - header: trip title • accommodation (hotel name or manual text);
  - repeatable rows: distance value (`number`), distance unit (`m`/`km`/`mi`/`yd`/`ft`, metric first), duration (`number`, minutes), transport (`select`), remove-row button; footer "Add duration" button;
  - resolved decision 1: **one travel block per entry accordion**; with **1 association** the block is rendered directly; with **2+ associations** the block starts collapsed behind an indicator/button (e.g. "Trip travel (N)") that expands to show the per-trip sub-blocks so the accordion does not grow unbounded. No associations → block hidden.
- **Module `trip-travel.ts`:**
  - `initEntryTripTravel(category, j, item)` — renders from `item.tripTravel[linkId]` and binds add/remove listeners (delegated on the container);
  - `getEntryTripTravel(category, j)` — parses rows to `Record<linkId, TravelOption[]>`; validates enums, positive numbers; drops empty/invalid rows; returns `{}` when nothing is filled.
  - `renderAllEntryTripTravel()` — re-render every existing entry after the association list/hotel changes.
- **Hooks:** call `initEntryTripTravel(...)` at the end of each `add*()` in `new-destination.ts` and inside `addDestinationHTML()` in `existing-destination.ts`.
- **Save:** `buildDestinationCategoryObject()` sets `item.tripTravel = travel` when non-empty, otherwise `delete item.tripTravel` (spread of the existing item otherwise keeps stale data).
- **Preserve on enrichment:** verify `places/places-apply-flow.ts` and `support/mymaps-import.ts` keep unknown entry fields (`tripTravel`) when they patch entries; fix any overwrite in that phase.
- **Delivered:** `public/assets/ts/pages/edit-destination/categories/trip-travel.ts` (block injected into each accordion body, collapsible `Trip travel (N)` toggle for 2+ associations, repeatable rows + add/remove, DOM capture preserves partial rows), hooks in `new-destination.ts` (`initEntryTripTravel`) and `existing-destination.ts` (`addDestinationHTML`), `set-destination.ts` save (`getEntryTripTravel` + orphan-key preservation, cleanup prunes), My Maps replace carries existing `tripTravel` over (`mymaps-import.ts`), en/pt keys (`destination.tripTravel.*`) and `edit.css` styles. Places apply flow only updates individual fields, so the travel block is untouched.

### P3 — Trip editor: enrichment checkbox + destination link write on save

**Files:** `public/edit/trip.html`, `pages/edit-trip/existing-trip.ts`, `pages/edit-trip/new-trip.ts`, `pages/edit-trip/set-trip.ts`, new `pages/edit-trip/categories/destination-enrichment.ts`

- **HTML (`section[data-category="destinations"]`):** switch `#enriched-destinations-enabled` + label + small description ("Allow this trip to store distance and duration from the hotel on the linked destinations").
- **Load:** `existing-trip.ts` `loadDestinationsData` → `checked = getState().enrichedDestinations !== false`; `new-trip.ts` `loadNewTrip` → checked by default.
- **Save trip doc:** `getTripObjectFull()` adds `enrichedDestinations: getID('enriched-destinations-enabled').checked`.
- **New module `destination-enrichment.ts`:** `writeDestinationTripLinks(ops)` (async batch function registered in `setTripData()`'s `batchFunctions`):
  - guard: checkbox checked (+ destinations module enabled); linked ids from `FIRESTORE_NEW_DATA.destinationRefs` (or `getState()` fallback);
  - for each destination id: `get('destinations/{id}', false)`; skip when missing or `sharing.owner !== uid`; read `associatedTrips ?? []`; if it already has `tripId === DOCUMENT_ID` → skip ("if so, just ignore");
  - else append `{ id: createTripLinkId(existingIds), tripId: DOCUMENT_ID, tripTitle: getID('title').value, accommodationId, accommodationName, createdAt }` — accommodation from `FIRESTORE_ACCOMMODATIONS_NEW_DATA`: exactly 1 → its `id`/`name`; 0 or 2+ → `''`/`''` (destination editor resolves);
  - `ops.update('destinations/{id}', { associatedTrips })` — only that field; no `version` bump (not in summary).
- **Gotcha:** `setDocument` runs `buildTripObject` first (fills `FIRESTORE_NEW_DATA` and `FIRESTORE_ACCOMMODATIONS_NEW_DATA`), then batch functions; new-trip id is already assigned by `ops.create` before batch functions execute. Dryrun mode logs the extra ops automatically.
- **Delivered:** `#enriched-destinations-enabled` switch in `public/edit/trip.html` destinations tab (inside the enabled content), load defaults in `existing-trip.ts` (`!== false`) and `new-trip.ts` (checked), `enrichedDestinations` saved in `getTripObjectFull`, new `pages/edit-trip/categories/destination-enrichment.ts` batch function registered in `setTripData` (owner guard, existing-link skip, single-hotel auto-link, no `version` bump), en/pt keys (`trip.destination.enriched.*`).

### P4 — Destination page: card travel line + switch

**Files:** new `pages/destination/support/trip-travel.ts`, `pages/destination/mount.ts`, `pages/destination/support/card.ts`, `pages/destination/support/event-listeners.ts`, `public/assets/css/destination/destination.css`

- **New module `pages/destination/support/trip-travel.ts`:**
  - `loadTripTravelContext(tripId)` — called from `mountDestination` next to `loadPlannedDestination()`; resets state when no `tripId`; looks up `getTripLink(FIRESTORE_DESTINATIONS_DATA, tripId)` and clears per-card selection indexes. Also requires `isTripEnrichmentEnabled(getState())` (trip's `enrichedDestinations !== false`) — unchecked on the trip = hidden (resolved decision 6).
  - `hasTripTravelContext()` — true only when `tripId` is present, the trip has enrichment enabled, and the destination has a link for that trip.
  - `getTripTravelCardInfo(entryId)` → `{ text, optionCount }` or `null` — uses `getEntryTravelOptions(entry, link.id)`; default option = shortest distance; selected index per entry persists in module state (`SELECTED_OPTION[id]`).
  - `cycleCardTravel(entryId)` — advances index modulo option count; updates only that card's `.dest-card-travel` text/aria-label/title in the DOM (works with `LazyGrid` re-renders because state is keyed by entry id).
- **Card render (`card.ts`):** `getDestinationCardHTML({ j, id, item, planned, travel })` adds, inside `.dest-card-body` under the title (only when `travel`):
  ```html
  <div class="dest-card-travel">
    <span class="dest-card-travel-text">15 min from Hotel Gracery by Walk (900 m)</span>
    <!-- only when optionCount > 1 -->
    <button class="dest-card-travel-switch" data-action="cycle-card-travel" data-stop-propagation data-id="…" title="…" aria-label="…">
      <i class="iconify" data-icon="tabler:switch-horizontal"></i>
    </button>
  </div>
  ```

  `data-stop-propagation` prevents opening the destination dialog (`ui/actions.ts`).
- **Mount (`mount.ts`):** call `loadTripTravelContext(opts.tripId)`; pass `travel: getTripTravelCardInfo(entry.id)` in the `LazyGrid` render callback. Reset `SORT_OPTIONS`/`FILTER_OPTIONS` caches + travel context on every mount (view lightbox remounts the component).
- **Listeners (`event-listeners.ts`):** register `'cycle-card-travel'`.
- **CSS (`destination.css`):** `.dest-card-travel` (small muted text, wraps up to 2 lines), `.dest-card-travel-switch` (inline icon button, theme/neutral tokens, touch-friendly), dark-mode + standalone untouched (element not rendered).
- **Dialog (only surface):** shows the travel line under the title in view mode — updated 2026-12-19 after testing feedback (originally on cards, briefly cards + dialog; final: dialog only, the card travel line was removed — see resolved decision 7): `dialog.ts` `getDialogViewHTML` reuses `getTravelLineHTML` + `getTripTravelLineInfo`; `.dest-card-travel` carries `data-entry-id` so `cycleCardTravel()` updates the rendered line; the in-place edit form still replaces the body and the line returns on cancel.
- **Delivered:** new `pages/destination/support/trip-travel.ts` (`loadTripTravelContext`, `refreshTripTravelContext`, `hasTripTravelContext`, `getTripTravelCardInfo`, `cycleCardTravel`; selection keyed `${category}:${entryId}`, defaults to shortest distance — `getEntryTravelOptions` is already sorted asc; gated by `isTripEnrichmentEnabled(getState())`), `mount.ts` calls `loadTripTravelContext(opts.tripId)` after `setState(tripData)`, passes `travel` in the `LazyGrid` render callback and refreshes the travel context in `refreshDestination()`; `card.ts` `getDestinationCardHTML({ ..., travel })` + `getCardTravelHTML` (escape helpers added; switch button only when `optionCount > 1`); `event-listeners.ts` registers `'cycle-card-travel'`; `destination.css` `.dest-card-travel` / `-text` / `-switch` (theme + neutral tokens, `--bg-tertiary` hover, dark-mode inherited); en/pt key `destination.tripTravel.switch`. Deviations: the switch icon is an inline SVG (Material `swap_horiz` path) instead of an Iconify icon, so the build keeps its 127-icon bundle untouched. `SORT_OPTIONS`/`FILTER_OPTIONS` cache reset on remount moved to P5, where travel sort/filter options are added to those caches.

### P5 — Destination page: travel sort & filter

**Files:** `pages/destination/support/sort-and-filter/{sort,filter,sort-and-filter}.ts`, `.../support/preferences.ts`

- **`shouldDisplayTravel()`** in `sort-and-filter.ts`: trip context + destination has a link for the active trip + at least one entry in the current category has ≥1 valid option. Use it in `noFilters()` (so the filter button shows when travel filters are the only filters) and in the option loaders.
- **Sort (`sort.ts`):**
  - new type `travel` with `closest_first` / `furthest_first` (title `destination.sort.travel.title`);
  - comparator uses `minTravelDistanceMeters(options)`; entries without travel info sort last (`Infinity`);
  - keep `planned` branch behavior (planned-first still uses existing comparators; travel tie-break falls through to name).
- **Filter (`filter.ts`):**
  - new section `travel` (only loaded when `shouldDisplayTravel()`), resolved decision 2:
    - `under_30_walk` — has a `walk` option with `durationMinutes < 30` ("less than 30 min on foot");
    - `under_30_any` — has any option with `durationMinutes < 30` ("less than 30 min by any method");
    - `over_60_any` — has options and **every** option has `durationMinutes >= 60` ("more than 1h away" — no method shorter than 1 h);
  - entries without travel data are excluded by every travel filter;
  - guard with `shouldDisplayTravel()` exactly like the other sections so stale `sessionStorage` preferences are ignored outside trip context.
- **Preferences (`preferences.ts`):** add `travel: 'everything'` to `FILTER_PREFERENCES`; `travel` is a valid `SORT_PREFERENCES.type`; keep unknown/old values safe.
- **Caching gotcha:** `SORT_OPTIONS[ACTIVE_CATEGORY]` / `FILTER_OPTIONS[ACTIVE_CATEGORY]` are cached and `loadSortAndFilter()` defaults to `force = false`. When the lightbox re-mounts (with/without trip context), clear these caches or pass `force = true` so the travel section appears/disappears correctly.
- **Drawer:** needs only the titles (`SORT_OPTIONS.titles.travel`, `FILTER_OPTIONS.titles.travel`); `FILTER_SORT_DATA` needs no new dataset (options are fixed labels).
- **Delivered:** `trip-travel.ts` now exports `getActiveEntryTravelOptions(entryId)`; `sort-and-filter.ts` adds `shouldDisplayTravel()` (trip context + ≥1 entry of the active category with valid options, included in `noFilters()`) and `resetSortAndFilterCache()` (drops cached category maps, keeps `titles`, called from `mountDestination` right after `loadTripTravelContext`); `sort.ts` adds the `travel` sort type (`closest_first`/`furthest_first`, `compareTravelDistance`, entries without travel last, safe fallback to name sort when `travel` is stored outside trip context) + options/title; `filter.ts` adds the `travel` filter section (`TRAVEL_FILTER_OPTIONS` → drawer, `matchesTravelFilter` predicate, skipped for old/missing preferences, entries without data excluded) + title; `preferences.ts` `travel: 'everything'`; en/pt keys `destination.filter.travel.*` and `destination.sort.travel.*`.
- **Post-delivery update (2026-12-21):** the travel sort now ranks entries by the shortest registered travel time (`minTravelDuration`, values `shortest_first`/`longest_first`, `compareTravelDuration`) instead of distance; entries without travel data still sort last. The dialog option switch order (ascending distance) is unchanged.

### P6 — Translations, CSS polish, docs

**Files:** `public/assets/json/languages/{en,pt}.json`, `public/assets/css/edit/edit.css`, `docs/database/destination-document-structure.md`, `.github/skills/data-model/SKILL.md`

- i18n keys (both `en` and `pt`, `{{param}}` placeholders):
  - `destination.associatedTrips.*` — title, empty message, trip select placeholder, accommodation label/placeholder, `manual`, manual placeholder;
  - `destination.tripTravel.*` — section title, distance/duration/transport labels, add/remove, `card` template (`"{{duration}} from {{accommodation}} by {{transport}} ({{distance}})"`), `transport.{walk,car,bus,metro,train,public_transport,plane,bike,boat,other}`, distance unit labels, duration format (`{{h}}h {{m}}min`);
  - `destination.filter.travel.{title,under_30_walk,under_30_any,over_60_any}`;
  - `destination.sort.travel.{title,closest_first,furthest_first}`;
  - `trip.destination.enriched.title/subtitle` (checkbox label + description).
- CSS: `.trip-travel-*` form styles in `edit.css` (rows grid, amount/unit pairs, remove/add buttons, dark mode) using theme/neutral tokens only.
- Docs: destination & trip document structure docs and `data-model` skill updated with the new fields.
- **Delivered:** i18n audit run across every P0–P5 source file + both edit pages: all 105 referenced keys exist in both `en.json` and `pt.json` (`destination.associatedTrips` 9 keys, `destination.tripTravel` 24 keys, `destination.filter.travel` 4, `destination.sort.travel` 3, `trip.destination.enriched` 2 — parity verified en/pt). Deviations: distance units are displayed as locale-neutral symbols (`m`, `km`, `mi`, `yd`, `ft`) — no unit label keys needed; duration format strings are `{{h}} h`, `{{m}} min`, `{{h}} h {{m}} min` (spaces, matching `formatDuration` examples and the model tests). CSS confirmed complete in `edit.css` (`.trip-travel-section`, `-toggle`, `-groups`, `-group`, `-group-header`, `-group-title`, `-group-sep`, `-rows`, `-row`, `-distance`, `-remove`, `-add`, responsive mobile stack) using only theme/neutral tokens (`--bg-secondary`, `--box-color-hover`, `--border-color`, `--text-primary/secondary/muted`, `--theme-color`, `--radius-md`, `--transition-fast`) which are all defined in `variables.css` + `dark-mode.css`; destination card travel CSS was added in P4. Docs updated: `docs/database/destination-document-structure.md` (`associatedTrips` top-level field, `tripTravel` entry field + TravelOption section, example, comparison table row), `docs/database/trip-document-structure.md` (`enrichedDestinations` field + link-write behavior), `.github/skills/data-model/SKILL.md` (trip `enrichedDestinations`, destination `associatedTrips`/`tripTravel` shapes and a **Trip-enriched destination data (Dec 2026)** section covering write paths, page gating, sort/filter rules, model helpers and owner-only rules).

### P7 — Test data: prod backup → local restore → feed → local enriched backup

> Scratch scripts/data live in `tmp/` (not committed). Data-only work → no backlog ticket. Follow `destination-feeding` (REST + summary sync) and `firebase-emulators` skills.

1. **Backup production data (read-only):**
   - Export a full snapshot of the production documents that matter (destinations Tokyo/Osaka/Kyoto + Japan trip + its subcollections + owner user doc + summaries) to `tmp/prd-backup-<timestamp>.json` before touching anything (hard rule: backup first). Include the owner user doc/arrays driving the change.
2. **Restore into the local emulator:**
   - `npm run backup` first (rotating local snapshot in `.emulator-data-backups/`), stop stray emulator ports (`npm run kill-ports`), start emulators, then run `node tmp/prod-to-local.mjs --write --skip-auth` (or include auth with fresh `tmp/prod-users.json` if login is needed).
3. **Feed Tokyo / Osaka / Kyoto + the Japan trip (emulator only):**
   - Scratch script `tmp/feed-enriched.mjs` (Admin SDK against `FIRESTORE_EMULATOR_HOST=localhost:8085` or the REST bulk helper):
     - read the Japan trip id + its accommodations via `scripts/dev/query-firestore.js`;
     - on Tokyo/Osaka/Kyoto: add `associatedTrips` link (unique id per doc, `tripId`, `tripTitle`, hotel `accommodationId`/`accommodationName`), and add `tripTravel[linkId]` to representative entries across categories — include single-option and multi-option entries (e.g. walk + metro) so the switch icon, default shortest-distance choice, and all three filters are exercisable;
     - on the Japan trip: ensure `destinationRefs` includes all three destination ids (with metadata via `buildDestinationMetadata` shape), set `enrichedDestinations: true`, bump `version.lastUpdated`, mirror `users/{owner}/tripSummaries/{tripId}`;
     - on each touched destination: bump `version.lastUpdated` and mirror `users/{owner}/destinationSummaries/{destId}` (summary-sync rule; never expose owner mismatch).
   - Verify with `query-firestore.js` (counts, link ids, summary values) and non-browser checks (helper logic / dryrun).
4. **Backup the enriched local data (for post-deploy restore):**
   - Export the enriched payload to `tmp/local-enriched-backup-<timestamp>.json` (the 3 destination docs' `associatedTrips`, entries' `tripTravel`, `version.lastUpdated`; the Japan trip's `destinationRefs`, `enrichedDestinations`, `version.lastUpdated`; both summaries);
   - also snapshot the whole emulator (`npm run backup`);
   - generate the post-deploy restore plan/script `tmp/enriched-restore-prod.mjs` (merge-only):
     - PATCH masks: `associatedTrips`, per entry `<category>.<entryId>.tripTravel` (never the whole category map — incident 2026-11-22), trip `destinationRefs`/`enrichedDestinations`/`version.lastUpdated`, summaries;
     - mirror summaries on the production owner UID.
- **Delivered:** 
  - **Prod backup (read-only):** `tmp/prd-backup-2026-12-19T23-52-35-942Z-enriched.json` (525.9 KB) — Tokyo `iaZbrtqFsX7lh7wFzxrK`, Osaka `s7hdNMiTcFfxWWXdcp2e`, Kyoto `hHQoLF2bpOEwCUT2pZVa`, Japan trip `YogjIO18JZfum055RWsq` + subcollections (4 accommodations, 18 itinerary days, 7 transportation legs), owner user doc `SihZPW7xcEek6DNOnHSbfQSD5Ru2`, trip summary + 3 destination summaries. Nothing written to production.
  - **Local restore:** `npm run backup` first (`backup-20261219-205252`), Firestore-only emulator started with `--import/--export-on-exit .emulator-data`, then `node tmp/prod-to-local.mjs --write --skip-auth` — 810 docs in 171 collections restored (the script was fixed for firebase-admin v14 modular API: `getApps`/`getFirestore`/`getAuth` via `createRequire(functions/package.json)`). Auth skipped (no browser validation).
  - **Feed (`tmp/feed-enriched.mjs`, emulator-only guard, `--dry-run`):** link ids Tokyo `eTk01` (Cerulean Tower Tokyu Hotel, `NFu3G`), Osaka `eOs01` (MIMARU Osaka Shinsaibashi East, `Vur6a`), Kyoto `eKy01` (Hilton Kyoto, `QKLpV`); 8 representative entries per category (Kyoto snacks 6/6, nightlife 7/7) rotating 8 scenarios — single/multi options (switch icon), unsorted stored options, units m/km/mi/ft/yd, filters walk<30 / any<30 / all ≥60. Totals: Tokyo 40 entries (multi 20, walk<30 15, any<30 30, ≥60 10), Osaka 40 (same), Kyoto 37 (multi 19, walk<30 14, any<30 27, ≥60 10). Trip: `enrichedDestinations: true`, `destinationRefs` metadata refreshed for all 3, `version.lastUpdated` = `2026-12-19T23:56:12.969Z`; destination summaries + trip summary mirror the same version. Verified via `query-firestore.js` and `tmp/verify-enriched-emulator.mjs` (real `trip-travel.model.ts` helpers: link lookup, default = shortest distance, card text `15 min from Cerulean Tower Tokyu Hotel by On foot (900 m)`, cycling, all 3 filter counts, closest-first sort with no-travel entries last).
  - **Local enriched backup:** `tmp/local-enriched-backup-2026-12-19T23-56-59-339Z.json` (61.6 KB; 40/40/37 entries + links + trip refs/flag/version + summaries); whole emulator exported to `.emulator-data/` and snapshotted as `.emulator-data-backups/backup-20261219-205707`. Emulator stopped and `firestore-debug.log` removed afterwards.
  - **Post-deploy restore script `tmp/enriched-restore-prod.mjs`:** dry-run by default (read-only; ran successfully against prod, plan printed); `--apply` first writes `tmp/prd-backup-<ts>-enriched-restore.json`, then merge-only PATCHes — destination `associatedTrips` + `version.lastUpdated` plus per-entry leaf masks `<category>.<entryId>.tripTravel.<linkId>` (chunks of 10, never a whole category map), trip `destinationRefs` (merges/keeps other refs) + `enrichedDestinations` + `version.lastUpdated`, summaries `version.lastUpdated` (full recreate if missing) — and verifies the result. **Not applied — P9 gate.**

### P8 — Backup/restore import compatibility

**Files:** `public/assets/ts/backup/import-documents.ts` (and/or `normalize.ts`)

- Importing a destination with a new id or a trip with a remapped id leaves `associatedTrips[].tripId` pointing at old ids. On trip import, remap matching `associatedTrips[].tripId` (or drop links whose trip isn't part of the import). Destination-side stale links must never crash the editor or card (lookup by `tripId` only matches live trips).
- Whole-document account backup/restore already copies the new fields (no whitelist changes).
- **Delivered:** new pure module `public/assets/ts/backup/enriched-links.ts` (`remapImportedTripDestinationLinks(destData, { oldTripId, newTripId, tripTitle })`) — remaps links whose `tripId === _meta.sourceId` to the new trip id (sets the link `tripTitle` to the imported trip title, keeps link `id`/accommodation/createdAt so `tripTravel` stays keyed correctly), drops links to any other trip (or all links when `sourceId` is missing), and prunes `tripTravel` keys not belonging to a kept link (drops empty maps/fields); malformed `associatedTrips` values (non-array, null/string items) are tolerated. `import-documents.ts` `importTrip` calls it on every embedded destination before writing the doc + summary, logging remapped/dropped/pruned counts. Stale-link safety: added `associated-trips.ts` `getAssociationList()` filter (only associations whose trip is in `LINKED_TRIPS`; stale links stay in `ASSOCIATIONS` so saving preserves their data and the cleanup checkbox prunes them, but the per-entry Trip travel editor no longer renders blocks for trips that don't exist/isn't linked). Account restore needed no change (it writes documents with the same ids, so `tripId`/`linkId` references stay valid). Tests: new `scripts/tests/enriched-import.test.js` (5 cases: remap + drop + travel-key pruning, unknown `sourceId` drops all, non-array links, malformed entries/empty input, remapped link without id prunes orphan travel) and an extended `scripts/tests/trip-travel.test.js` stale/malformed-link case. `backup-restore` and `data-model` skills updated with the import behavior.

### P9 — Post-deploy production restore (manual gate)

Run **only after the user deploys and gives explicit go-ahead**:

1. Backup production again (`tmp/prd-backup-<timestamp>.json`).
2. Apply the merge-only plan from `tmp/enriched-restore-prod.mjs` (fields listed in P7.4) via Firestore REST, syncing trip/destination summaries + `version.lastUpdated`.
3. Verify the 3 destination docs + Japan trip + summaries and report the backup path.

- **Delivered (2026-12-20, superseded the P7-limited restore):** after the user authorized the deploy and asked to link Tokyo/Osaka/Kyoto with their hotels and feed **every** destination item on the Japão trip:
  - **Deploy:** `npm run deploy` → version `2.30.0`, build `93`, Firebase hosting version `34dfe8c8271938bc` (hosting + Firestore rules); CHANGELOG heading + M260/F212/B249 lines; `public/version.json` stamped. No pending migrations (registered 18–23 already completed in `scripts/build/migrations-state.json`).
  - **Backups:** full prod snapshot `tmp/prd-backup-2026-12-20T02-18-35-395Z-full.json` (810 docs, 171 collections, 4.01 MB) before deploy; pristine scoped snapshot `tmp/prd-backup-2026-12-20T03-15-35-198Z-japan-travel.json` (before first write attempt); pre-apply snapshot `tmp/prd-backup-2026-12-20T03-15-53-489Z-japan-travel.json`.
  - **Implementation (`tmp/`, not committed):** `prd-backup-all.mjs` (full REST dump), `prod-travel-maps-geocode.mjs` (geocoded every entry from its `map` Google Maps search query — Places API `SearchTextRequest` daily quota was exhausted mid-run, so Maps search pages were used + `prod-travel-overrides.json` for 18 edge cases), `prod-travel-route.mjs` (car/foot via FOSSGIS OSM routing with BRouter fallback; transit via Transitous/MOTIS; cached in `prod-travel-routes.json`), `prod-travel-apply.mjs` (merge-only REST PATCHes with quoted field-path segments), `prod-travel-restore.mjs` (rollback from a scoped backup: `--file <backup> --apply`), `inspect-prod-travel.mjs` (read-only verification).
  - **Applied:** Tokyo — link `eTk01`, hotel Cerulean Tower Tokyu Hotel (`NFu3G`), 153/153 entries, 201 options; Osaka — link `eOs01`, hotel MIMARU Osaka Shinsaibashi East (`Vur6a`), 73/73 entries, 99 options; Kyoto — link `eKy01`, hotel Hilton Kyoto (`QKLpV`), 63/63 entries, 76 options. Totals: 289 entries, 376 options (walk 163, train 121, public_transport 46, car 24, metro 14, bus 8); filters walk<30 93, any<30 172, over60 36, multi-option 87. Option rules: walk when the OSM foot route ≤ 60 min; transit from Transitous when straight-line ≥ 1.2 km (mode mapped from MOTIS legs; mixed modes → `public_transport`; distance = car route); car fallback when neither walk nor transit is available. `enrichedDestinations: true` on `trips/YogjIO18JZfum055RWsq`; trip `destinationRefs` metadata refreshed; destination + trip summaries `version.lastUpdated` synced (`2026-12-20T03:15:52.344Z`). Verified: all entries fed, link/hotel/version/summary checks ok.
  - **Rollback:** `node tmp/prod-travel-restore.mjs --file tmp/prd-backup-2026-12-20T03-15-35-198Z-japan-travel.json --apply` restores the pristine pre-write state (associatedTrips, version, trip refs/flag, summaries and removes the added `tripTravel.<linkId>` leaves). `tmp/enriched-restore-prod.mjs` (P7 test-data restore) was **not** applied — superseded by this full feed.

## Files

**New**

- `public/assets/ts/models/trip-travel.model.ts`
- `public/assets/ts/backup/enriched-links.ts`
- `public/assets/ts/pages/edit-destination/categories/associated-trips.ts`
- `public/assets/ts/pages/edit-destination/categories/trip-travel.ts`
- `public/assets/ts/pages/edit-trip/categories/destination-enrichment.ts`
- `public/assets/ts/pages/destination/support/trip-travel.ts`
- `scripts/tests/trip-travel.test.js`, `scripts/tests/enriched-import.test.js`
- Scratch only (`tmp/`, not committed): `tmp/feed-enriched.mjs`, `tmp/local-enriched-backup-<ts>.json`, `tmp/enriched-restore-prod.mjs`

**Modified**

- `public/assets/ts/models/schema.ts`
- `public/edit/destination.html`, `public/edit/trip.html`
- `public/assets/ts/pages/edit-destination/edit-destination.ts`, `existing-destination.ts`, `new-destination.ts`, `set-destination.ts`
- `public/assets/ts/pages/edit-trip/existing-trip.ts`, `new-trip.ts`, `set-trip.ts`
- `public/assets/ts/pages/destination/mount.ts`, `support/card.ts`, `support/event-listeners.ts`
- `public/assets/ts/pages/destination/support/sort-and-filter/sort.ts`, `filter.ts`, `sort-and-filter.ts`, `support/preferences.ts`
- `public/assets/ts/backup/import-documents.ts`
- `public/assets/css/destination/destination.css`, `public/assets/css/edit/edit.css`
- `public/assets/json/languages/en.json`, `pt.json`
- `docs/database/destination-document-structure.md`, `docs/database/trip-document-structure.md`, `.github/skills/data-model/SKILL.md`

## Resolved decisions (user answers, 2026-12-19)

1. **Entry editor scope:** one travel block per entry accordion. If the destination has multiple associations, an indicator/button expands the per-trip options (so the accordion doesn't grow a lot); with a single association it renders straightforwardly.
2. **Filter semantics:** `< 30 min on foot`, `< 30 min by any method`, and `more than 1h away` (every registered option ≥ 60 min — no method shorter than 1 h).
3. **Transport methods:** `walk, car, bus, metro, train, public_transport, plane, bike, boat, other`.
4. **Distance units:** include `ft`; metric first — order `m, km, mi, yd, ft`.
5. **Trip-save auto-link with 2+ hotels:** leave the accommodation empty; the destination editor asks later.
6. **Unchecking the trip checkbox:** keep the data but hide it on the destination page for that trip. Add an unchecked-by-default checkbox in destination basic information to delete travel info no longer being used.
7. **Display surface:** the internal place detail dialog (view mode) **only** — NOT the destination cards (revised 2026-12-19 after testing feedback; originally cards, briefly cards + dialog, final dialog only). The switch cycles options ascending by distance.
8. **Switch order:** cycle options in ascending distance order (default = shortest distance); selection resets on page reload.
9. **Shared/foreign-owned trips:** out of scope — owner's trips only.

## Risks & gotchas

- **Rules & ownership:** destination updates require `sharing.owner === auth.uid`. `writeDestinationTripLinks` must skip non-owned destinations or the whole trip-save batch fails.
- **Cache staleness (view lightbox):** destination-page modules are reused across mounts; `SORT_OPTIONS`, `FILTER_OPTIONS`, `FILTER_SORT_DATA` and the travel context/selection maps must be reset on every `mountDestination`, or a destination opened once standalone will not show travel sort/filter when reopened from a trip (and vice versa).
- **Summary sync:** app saves keep summaries in sync automatically (version bump triggers it). Direct emulator/prod scripts must patch `users/{owner}/*Summaries` and `version.lastUpdated` for every touched doc. The trip-save auto-link intentionally does **not** bump the destination `version` (not a mirrored field).
- **Entry preservation:** `buildDestinationCategoryObject` spreads the existing item — always re-emit `tripTravel` from the form or delete it when empty, and confirm Places apply / My Maps import flows preserve unknown entry fields.
- **Field-mask safety (data scripts):** never `updateMask.fieldPaths=<category>` with a partial map (incident 2026-11-22 deleted ~400 entries). Patch per entry (`<category>.<entryId>.tripTravel`).
- **Destination doc size:** every entry gains nested travel data; monitor the 1 MiB Firestore document limit for large destinations (Tokyo).
- **ID collisions:** link ids share the 5-char space per destination (`associatedTrips[].id`); generate with `getRandomID({ pool: existingLinkIds })`.
- **Accommodation rename:** `accommodationName` is a snapshot; refresh it in the destination editor save when `accommodationId` still resolves in the fetched trip hotels, otherwise keep the snapshot.
- **Stale links:** destination linked to a deleted/unlinked trip or imported copy — look up links strictly by `tripId` and never assume the trip/accommodation exists; ignore unknown links when rendering cards and keep them untouched on save.
- **Static export:** standalone destination export must remain unchanged (no `tripId`); verify the static trip export resolves the trip id in the lightbox (`mountDestination` gets `tripId: DOCUMENT_ID`).
- **Dryrun:** `setDocument` dryrun logs the new destination-doc ops; check the extra `destinations/{id}` updates appear and nothing writes when dryrun is on.
- **Data phase discipline:** emulator-only during development; the post-deploy production restore is gated on the user's explicit go-ahead and starts with a fresh production backup.
