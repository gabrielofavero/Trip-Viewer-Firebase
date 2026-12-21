# Destination Firestore Document Structure

> **Collection path:** `destinations/{destId}`
>
> Destination documents store curated location guides — restaurants, bars, cafés, shops, and tourist attractions grouped by category. Each destination is a standalone document (no subcollections).

---

## Top-Level Document Fields

### `title` — `string`
Display title of the destination (e.g. `"Rio de Janeiro"`, `"São Paulo"`).

### `currency` — `string`
3-letter currency code (e.g. `"BRL"`, `"EUR"`, `"USD"`). Used for price display across all category entries.

### `myMaps` — `string`
Google My Maps URL for the destination. Empty string if not set.

### `image` — `DestinationImage`
```ts
{
  background: string;   // background/hero image URL
  active:     boolean;  // whether the image section is active
}
```

> **Note:** `image` may be absent in legacy documents created before July 2026. Migration 15 (Step 5) populates missing fields with `{ active: false, background: "" }`.

### `modules` — `DestinationModules`
Feature toggles controlling which category sections are visible in the destination viewer.

```ts
{
  restaurants: boolean;
  snacks:      boolean;
  nightlife:   boolean;
  tourism:     boolean;
  shopping:    boolean;
  map:         boolean;  // whether the My Maps link section is active
}
```

### `sharing` — `Sharing`
```ts
{
  owner:   string;    // Firebase Auth UID of the destination owner
  active:  boolean;   // always true
  editors: string[];  // always empty (destinations aren't independently shared)
}
```

### `version` — `Version`
```ts
{
  lastUpdated: string;  // ISO 8601 timestamp, e.g. "2026-01-05T15:44:30.804Z"
}
```

### `associatedTrips` — `DestinationTripLink[]` (optional)
Trip associations for **trip-enriched destination data** (Dec 2026). Each link ties this destination to a trip that references it; the link's `id` is the key used by every entry's `tripTravel` map. Optional — a missing field means `[]` (legacy documents need no migration).

```ts
interface DestinationTripLink {
  id:                string;  // random 5-char link id, unique within the destination
  tripId:            string;  // trips/{tripId}
  tripTitle:         string;  // denormalized trip title at link time
  accommodationId:   string;  // trip accommodation id, or "" (2+ hotels / not set)
  accommodationName: string;  // hotel name or free-text manual name; "" hides the card line
  createdAt:         string;  // ISO 8601 timestamp
}
```

- Written on trip save (`pages/edit-trip/categories/destination-enrichment.ts`): for each destination linked to the trip that the user owns, appends a link when `enrichedDestinations !== false` and no link for that trip already exists. The accommodation is filled automatically only when the trip has exactly one accommodation; otherwise the destination editor asks for it (Basic Information → Associated trips → Accommodation).
- Editable in the destination editor's Basic Information: **Associated trips** select (only trips that already link the destination), **Accommodation** select (0 hotels → free-text input; 1 hotel → auto-selected; 2+ → select with hotel options + Manual free text) and the optional **Delete unused travel info** cleanup checkbox (prunes stale links and their `tripTravel` keys on save).
- Not mirrored in `destinationSummaries`.

---

## Category Fields

Each category is a top-level field containing a map of entry ID → entry object. Empty categories are `{}`.

| Category | Field | Description |
|---|---|---|
| Restaurants | `restaurants` | Full-service dining |
| Snacks | `snacks` | Cafés, bakeries, brunch spots, fast food |
| Nightlife | `nightlife` | Bars, pubs, clubs |
| Tourism | `tourism` | Tourist attractions, landmarks, museums |
| Shopping | `shopping` | Shops, markets, malls |

### Entry Object (`DestinationEntry`)

Each entry is keyed by a random alphanumeric ID (e.g. `"raXEw"`, `"jBFnV"`).

```ts
interface DestinationEntry {
  isNew:       boolean;  // whether this entry is marked as "new" / recently added
  createdAt:   string;   // ISO 8601 timestamp of creation
  name:        string;   // display name (e.g. "Taste Lab", "Arp Bar")
  emoji:       string;   // emoji icon for the entry (e.g. "🍴", "🥙", "☕🧇")
  description: Description;  // multi-language description (see below)
  website:     string;   // official website URL, or empty string
  map:         string;   // single Google Maps URL (used when <2 regions or strategy is "single")
  mapsPerRegion?: boolean;  // optional — "one map link per region" mode (2+ regions only)
  regionMaps?:  Record<string, string>;  // optional — region name → Google Maps URL (per-region mode)
  placeAPI:    PlaceAPI;  // normalized Places API data (see below)
  instagram:   string;   // Instagram profile URL, or empty string
  regions:     string[]; // one or more neighborhoods/areas within the destination (e.g. ["Ipanema", "Botafogo"])
  media:       string;   // TikTok or YouTube embed URL, or empty string
  price:       string;   // price indicator: "$", "$$", "$$$", "$$$$", or free-text
  rating:      string;   // numeric rating as string: "1"–"5", or empty string
  images:      EntryImage[];  // images attached to this place (see below)
  tripTravel?: Record<string, TravelOption[]>;  // trip link id → travel options (Dec 2026, see below)
}
```

> **Note — map links (F204):** A place keeps a **single** `map` link by default. When it has
> **2+ regions**, the owner can instead choose **one map link per region**
> (`mapsPerRegion: true`), storing each region's link in `regionMaps` (keyed by the
> region value, only non-empty links; `map` then holds the first region's link for
> backward compatibility). Viewer behavior: no links → no map action; exactly one
> link (single mode, or per-region with a single region filled) → opens directly;
> 2+ region links → the map action opens a small region picker. Existing documents
> need no migration — the default single-link path is unchanged.

> **Note:** The `placeAPI` field may be absent in entries created before August 2026. Always guard with `typeof entry.placeAPI?.id === 'string'` or optional chaining. Migration 17 backfills missing `placeAPI` with an empty template.
>
> **Note:** `regions` was added in August 2026 (Migration 19). Entries created before then stored a single `region` string; Migration 19 converts it to a one-element `regions` array and removes the legacy `region` field.

### `PlaceAPI` — Places API Data

Added August 2026. Stores a subset of the output of `scripts/export-maps-data/export-maps-data.py` (the app's destination format produced from Google Places API data) — only the actual place-data fields. The app-managed `media`/`isNew` are omitted, and `updatedAt` (instead of the script's `createdAt`) tracks the last Places API sync. Entries created before this date may lack the field; Migration 17 backfills with an empty template.

```ts
interface PlaceAPI {
  region:      string;  // neighborhood/area (e.g. "Ipanema", "Botafogo")
  name:        string;  // display name (e.g. "Taste Lab", "Arp Bar")
  website:     string;  // official website URL, or empty string
  rating:      string;  // numeric rating as string: "1"–"5", or empty string
  price:       string;  // price indicator: "$", "$$", "$$$", "$$$$", or "-"
  description: Description;  // multi-language description
  emoji:       string;  // emoji icon for the entry (e.g. "🍴", "🥙", "☕🧇")
  map:         string;  // Google Maps URL
  updatedAt:   string;  // ISO 8601 timestamp of the last Places API sync
  instagram:   string;  // Instagram profile URL, or empty string
  id:          string;  // Google Place ID used for Places API lookups, or empty string
}
```
```

> **Note:** The `placeAPI` field may be absent in entries created before August 2026. Always guard with optional chaining (e.g. `entry.placeAPI?.id`). Migration 17 backfills missing `placeAPI` with an empty template.

### `EntryImage` — Entry Images

Added August 2026. Each entry may hold up to 5 images (same shape as trip accommodation images). Entries created before this date may lack the field; Migration 15 (Phase 3) backfills with `[]`.

```ts
interface EntryImage {
  description: string;  // caption for the image, or empty string
  link:        string;  // image URL
}
```

### `Description` — Multi-Language

```ts
interface Description {
  pt?: string;  // Portuguese description
  en?: string;  // English description
  // other language codes may be added in the future
}
```

At minimum, `pt` is always present. English (`en`) is set when the user provides an English translation via the description modal.

### `tripTravel` — Trip-Enriched Travel Options (Dec 2026)

Optional per-entry map keyed by a `DestinationTripLink.id` from `associatedTrips`. Each value is a list of travel options between the trip's accommodation and this place:

```ts
interface TravelOption {
  transport: 'walk' | 'car' | 'bus' | 'metro' | 'train' | 'public_transport'
           | 'plane' | 'bike' | 'boat' | 'other';
  durationMinutes: number;                  // non-negative integer minutes
  distance: { value: number; unit: 'm' | 'km' | 'mi' | 'yd' | 'ft' };
}
```

- Validated/sorted by `public/assets/ts/models/trip-travel.model.ts` (`getEntryTravelOptions`): invalid options are dropped; options are ordered by distance ascending, then duration, then transport order (`walk`, `car`, `bus`, `metro`, `train`, `public_transport`, `plane`, `bike`, `boat`, `other`).
- Edited in the destination editor per entry accordion (**Trip travel** block: distance value + unit, duration in minutes, transport select, repeatable rows). Only rows with both a distance and a duration are saved; an entry with no valid options drops the field.
- Inside a trip view, the **internal place detail dialog** shows the travel line **`X from <accommodation> by <transport> (<distance>)`** (e.g. `15 min from Hotel X by On foot (900 m)`) under its title (view mode only) when: the page was mounted with a trip id (view lightbox), the trip's `enrichedDestinations !== false`, a link matches that trip, the link has a non-empty `accommodationName`, and the entry has ≥1 valid option for `tripTravel[link.id]`. The switch icon cycles options in the sorted order above (default = shortest distance; selection resets on reload). Destination cards and standalone destination pages do not show the line; the in-place edit form replaces it with the same editable travel rows used by the destination editor (plus the entry photos carousel and recent flag).
- Travel sort/filter (destination page, only offered when shown): sort by `shortest_first`/`longest_first` using the shortest registered travel time (duration in minutes; entries without travel info sort last); filters `under_30_walk` (a `walk` option < 30 min), `under_30_any` (any option < 30 min) and `over_60_any` (options exist and none < 60 min). Entries without travel data never match a travel filter.
- Not mirrored in `destinationSummaries`.

---

## Complete Example

```json
{
  "title": "Rio de Janeiro",
  "currency": "BRL",
  "myMaps": "https://www.google.com/maps/d/viewer?mid=1I57N4Q2LvrLCwCz9wKFwIv3TqvFDBN4H&usp=sharing",
  "image": {
    "background": "https://example.com/rio-hero.jpg",
    "active": true
  },
  "modules": {
    "restaurants": true,
    "snacks": true,
    "nightlife": true,
    "tourism": true,
    "shopping": false,
    "map": true
  },
  "sharing": {
    "owner": "eySHdjIyK0MNAgiPU77xE0d1CTjp",
    "active": true,
    "editors": []
  },
  "version": {
    "lastUpdated": "2026-01-05T15:44:30.804Z"
  },
  "associatedTrips": [
    {
      "id": "aB3xK",
      "tripId": "trip12345",
      "tripTitle": "Japan 2027",
      "accommodationId": "hotel1",
      "accommodationName": "Hotel Gracery Shinjuku",
      "createdAt": "2026-12-19T12:00:00.000Z"
    }
  ],
  "restaurants": {
    "raXEw": {
      "isNew": false,
      "createdAt": "2026-01-05T15:44:00.804Z",
      "name": "Taste Lab",
      "emoji": "🍴",
      "description": {
        "pt": "Espaço Gourmet com muitas opções de chefs premiados."
      },
      "website": "",
      "map": "https://maps.app.goo.gl/1P5phcxjkkTCjCJs8",
      "placeAPI": {
        "region": "",
        "name": "",
        "website": "",
        "rating": "",
        "price": "",
        "description": {
          "en": "",
          "pt": ""
        },
        "emoji": "",
        "map": "",
        "updatedAt": "",
        "instagram": "",
        "id": ""
      },
      "instagram": "",
      "regions": ["Cachambi"],
      "media": "https://www.tiktok.com/@erikagentille/video/7258423588607495429",
      "price": "$$$",
      "rating": "4",
      "images": [
        {
          "description": "Fachada do restaurante",
          "link": "https://example.com/taste-lab.jpg"
        }
      ],
      "tripTravel": {
        "aB3xK": [
          {
            "transport": "walk",
            "durationMinutes": 15,
            "distance": { "value": 900, "unit": "m" }
          },
          {
            "transport": "metro",
            "durationMinutes": 8,
            "distance": { "value": 2.4, "unit": "km" }
          }
        ]
      }
    }
  },
  "snacks": {
    "2K9Gu": {
      "isNew": false,
      "createdAt": "2026-01-05T15:44:09.804Z",
      "name": "Kebab Shop",
      "emoji": "🍢",
      "description": {
        "pt": "Fast Food Árabe. Bom para refeições informais e delivery"
      },
      "website": "",
      "map": "https://maps.app.goo.gl/AE8n8eMBS354kjmo8",
      "placeAPI": {
        "region": "",
        "name": "",
        "website": "",
        "rating": "",
        "price": "",
        "description": {
          "en": "",
          "pt": ""
        },
        "emoji": "",
        "map": "",
        "updatedAt": "",
        "instagram": "",
        "id": ""
      },
      "instagram": "https://www.instagram.com/kebabshop.br/",
      "regions": ["Leblon"],
      "media": "https://www.tiktok.com/@caroolnigro/video/7330085048646946053",
      "price": "$",
      "rating": "3",
      "images": []
    }
  },
  "nightlife": {},
  "tourism": {},
  "shopping": {}
}
```

---

## Firestore Path Summary

```
destinations/
└── {destId}                        ← Destination document (self-contained, no subcollections)
```

---

## User Summary Subcollection

Each destination also has a lightweight summary document used by the index page (home screen cards). These live under the user document:

```
users/{uid}/destinationSummaries/{destId}
```

### Summary Document Fields

```ts
{
  title:    string;              // destination title
  currency: string;              // 3-letter currency code
  image:    DestinationImage;    // image object (same shape as main doc)
  version:  { lastUpdated: string };  // ISO 8601 timestamp
}
```

> **Note:** Summaries created before July 2026 may not have the `image` field. Migration 15 (Step 5) adds it with default values.

### Denormalized metadata on trip docs

Trip documents also cache a lightweight copy of destination metadata at `trips/{id}.destinationRefs[i]` (since **August 2026**, migration 18 + trip save) so `view.html` can render the destination section without fetching the destination document on load: `{ id, title, image, categories, version }`. The `categories` object holds per-category **“has entries”** booleans — **not** this document's editor-side `modules` toggles. See `docs/database/trip-document-structure.md` for the full `DestinationRef` shape.

---

## Key Differences: Destination vs Trip

| Aspect | Destination | Trip |
|---|---|---|
| Subcollections | None | `accommodations`, `transportation`, `itinerary` |
| Entry images | `images` per entry (up to 5, link/URL) | `images` per accommodation (up to 5, link/URL) |
| Protected data | None | PIN-protected reservation codes/links |
| Categories | Inline entries in the doc itself | Category toggles only (`modules`) |
| Images | Single `image` object (background only) | Single `image` object |
| Dates | None | `start` / `end` DateObjects |
| Travelers | None | `travelers` array |
| Links | Only `myMaps` (single URL) | `links` object with multiple URLs |
| Colors | None | `colors` object with theme support |
| Visibility | None | `visibility` object (light/dark mode) |
| PIN | None | `pin` field for sensitive data protection |
| Trip-enriched travel | `associatedTrips` + per-entry `tripTravel` (Dec 2026) | `enrichedDestinations` flag (writes links to owned destinations on save) |
