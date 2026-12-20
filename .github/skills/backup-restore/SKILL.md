---
name: backup-restore
description: 'Use when you need to understand, modify, or debug the backup/restore system — full account export/import, per-document export/import, legacy JSON normalization, PIN-protected data handling, or file format structure.'
applyTo: 'public/assets/ts/backup/**'
---

# Backup & Restore System

TripViewer has a complete data portability system: full account backup/restore, individual document export/import, and legacy format normalization. All operations handle the PIN-protected two-tier data model.

---

## Files

```
public/assets/ts/backup/
├── backup.ts              ← Full account export (all user data → JSON file)
├── restore.ts             ← Full account import (JSON file → Firestore)
├── export-documents.ts    ← Per-document export (select individual trips/destinations/listings)
├── document-bundle.ts     ← Shared per-document gather logic (used by JSON export AND static export)
├── import-documents.ts    ← Per-document import (JSON files → Firestore, with conflict detection)
└── normalize.ts           ← Legacy (Portuguese) JSON → English normalization
```

---

## Full Account Backup (`backup.ts`)

### Entry point: `backupOnClickAction()`

Triggered from the Settings panel. Flow:

```
1. prepareMissingData()
   └─ Fetches trip/destination/listing summaries from user subcollections
   └─ For PIN-protected trips, resolves each PIN from the owner-readable
      `protected/{tripId}` lookup doc (`resolveTripPin`) — no user input

2. Check: any PIN-protected trips?
   ├─ YES → Prompt user: "Backup sensitive data too?"
   │         ├─ Yes → backupAccountData(includeProtected=true)   (PINs already resolved)
   │         └─ No  → backupAccountData(includeProtected=false)
   └─ NO  → backupAccountData(includeProtected=false)

3. backupAccountData()
   └─ Fetches all user documents (trips, destinations, listings, expenses)
   └─ For PIN-protected trips: fetches from protected/* subcollections
   └─ Assembles JSON blob → triggers browser download
```

### Output format:
```json
{
    "version": "2.0",
    "exportedAt": "2026-07-28T...",
    "owner": "eySHdjIyK0MNAgiPU77xE0d1CTjp",
    "account": {
        "user": { /* user doc data */ },
        "trips": { "tripId1": { ... }, "tripId2": { ... } },
        "destinations": { "destId1": { ... } },
        "listings": { "listingId1": { ... } },
        "expenses": { "tripId1": { ... } },
        "protected": { "tripId1": { /* sensitive data */ } }
    }
}
```

---

## Full Account Restore (`restore.ts`)

### Entry point: `restoreOnClickAction()`

Triggered from Settings panel. Flow:

```
1. User clicks "Import Account" → file picker opens
2. File read → JSON.parse()
3. normalizeLegacyJson() — translate Portuguese field names if detected
4. Validation: isRestoreValid() — checks structure and owner
5. fixRestoreOwnership() — updates sharing.owner to current UID
6. restoreAccount() — writes all documents to Firestore
7. Toast notification: success or error
```

### Validation rules:
- Must have `account` property
- Must have at least one document collection
- Owner check: warns if backup owner differs from current user (auto-fixes)

### Ownership handling:
If the backup was created by a different user, `sharing.owner` is automatically updated to the current UID. A count is reported in the success message.

---

## Document Export (`export-documents.ts`)

Export individual documents (trips, destinations, listings) rather than the full account.

### Features:
- **Multi-select** UI — pick which documents to export
- **Category filter** — trips, destinations, or listings
- **PIN handling** — protected-data PINs are auto-resolved from the owner-readable
  `protected/{tripId}` lookup doc; no prompt
- **Security warning** — warns that exported files contain plain-text sensitive data

### Output format (single document):
```json
{
    "trip": { /* trip document data */ },
    "expenses": { /* expenses data */ },
    "subcollections": {
        "accommodations": { ... },
        "transportation": { ... },
        "itinerary": { ... },
        "protected": { ... }
    }
}
```

---

## Shared Document Bundle (`document-bundle.ts`)

The pure gather logic for a **single document** lives in `document-bundle.ts` so
it can be shared by two consumers without duplicating code:

| Consumer | Module | Uses `buildExportDocument()` to... |
|---|---|---|
| JSON export | `backup/export-documents.ts` | produce the per-document JSON download (byte-for-byte compatible output) |
| Static web export | `static-export/data-gather.ts` | build the `data.json` local bundle (`paths` map) for the offline ZIP |

Key exports:
- `getCollectionDocs(collectionPath)` → `{ id: doc, ... }` map
- `getDocument(docPath)` → doc or `null`
- `fetchReferencedDestinations(tripData)` → referenced/full destination docs
- `resolveTripPin(tripId)` → the PIN from the owner-readable `protected/{tripId}` lookup doc
- `fetchProtectedData(...)` → PIN-protected subcollection data
- `buildExportDocument(docId, docType, pin)` → the `{ _meta, trip/destination/listing,
  accommodations?, transportation?, itinerary?, expenses?, destinations?, protected? }` shape

> **Contract:** when modifying `document-bundle.ts`, the JSON export output must
> stay **byte-for-byte compatible** (same `_meta`, same fields, same order) —
> both consumers rely on the same shape.

> **PIN auto-resolve:** `buildTripExport` resolves a protected trip's PIN from the
> owner-readable `protected/{tripId}` lookup doc when the caller passes no pin, so
> owner-driven exports (backup/JSON/static) never prompt for it.

---

## Document Import (`import-documents.ts`)

Import individual documents from JSON files.

### Features:
- **Conflict detection** — if a document with the same ID already exists, prompts the user
- **Destination handling** — if imported docs reference destinations that exist, offers "Import Main Only" or "Import All"
- **Multi-file support** — can import multiple files at once
- **Validation** — checks that files have `trip`, `destination`, or `listing` property- **Enriched destination links** — trip import gives the trip a new id, so `backup/enriched-links.ts` (`remapImportedTripDestinationLinks`) remaps each embedded destination's `associatedTrips[].tripId` from `_meta.sourceId` to the new trip id (refreshing `tripTitle`), drops links to trips not part of the import, and prunes the matching `tripTravel` keys. Standalone destination imports keep `associatedTrips` as exported; those links are stale and are ignored by the destination page/editor (cleanup checkbox can prune them).
---

## Legacy JSON Normalization (`normalize.ts`)

### `normalizeLegacyJson(json)` → normalized JSON

Detects Portuguese field names (pre-migration format) and translates them to English:

```typescript
// Input (legacy Portuguese):
{ "viagens": { "abc": { "titulo": "Eurotrip", "moeda": "BRL" } } }

// Output (normalized English):
{ "trips": { "abc": { "title": "Eurotrip", "currency": "BRL" } },
  "_normalizationMeta": { "wasLegacy": true, "fieldsRenamed": 2 } }
```

### Detection heuristic:
- Checks for Portuguese collection names as top-level keys (`viagens`, `usuarios`, `gastos`, `destinos`, `listagens`)
- If found, applies the same FIELD_MAP as Phase 1 migration
- Adds `_normalizationMeta` with stats

---

## PIN-Protected Data in Backups

When a trip uses `pin: "sensitive-only"`:

1. **Backup:** No PIN entry is required. The current user is the trip owner (or an
   admin), so the app reads the `protected/{tripId}` lookup document
   (`resolveTripPin()` in `document-bundle.ts`) to resolve each trip's PIN
   automatically, then fetches the protected subcollection data.

2. **Restore:** Protected data is written to `trips/protected/{pin}/{tripId}` and
   `expenses/protected/{pin}/{tripId}`. The `protected/{tripId}` lookup document is
   also created.

3. **Security warning:** Backup and export show a warning that exported files contain
   plain-text sensitive data.

---

## File Download/Upload

### Download (backup/export)
```typescript
// Creates a Blob → creates an object URL → triggers <a> download
const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
const url = URL.createObjectURL(blob);
// Triggers download via hidden <a> element
```

### Upload (restore/import)
```typescript
// Hidden <input type="file"> triggers FileReader
const reader = new FileReader();
reader.onload = (e) => {
    const json = JSON.parse(e.target.result);
    restoreAccountData(json);
};
reader.readAsText(file);
```

---

## UI Components Used

| Component | Used For |
|---|---|
| `displayPrompt()` | Confirmation dialogs (backup PINs, restore overwrite) |
| `displayMessage()` | Error messages, conflict notifications |
| `displayError()` | Critical failures |
| `openToast()` | Success/partial success notifications |
| `startLoadingScreen()` / `stopLoadingScreen()` | Blocking UI during long operations |

---

## Error Handling

- **Partial backup:** If some protected data can't be fetched (e.g. missing lookup doc), the backup completes with a warning listing skipped items
- **Restore validation:** Invalid files are rejected before any writes occur
- **Network errors:** Caught and displayed via `displayError()`
- **Legacy format:** Automatically normalized — no user intervention needed
