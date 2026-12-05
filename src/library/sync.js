// Inkrementalna synchronizacja biblioteki pCloud przez `diff` (rename/create/
// delete) — bez pollingu: jedno tanie `diff` na starcie i powrót do karty.
// `diffid` trzymamy w rekordzie źródła; zdarzenia folderowe → cichy relist.

import { get, put, STORES } from "../store/db.js";
import { PCLOUD_SOURCE_KEY } from "../auth/token-store.js";
import { folderPathOf } from "./root-path.js";
import { saveLibrary } from "./library-cache.js";
import { saveTracks } from "./library-cache.js";

const DIFF_LIMIT = 500;

/** @param {IDBDatabase} db */
export async function loadDiffid(db) {
  const row = /** @type {any} */ (await get(db, STORES.SOURCES, PCLOUD_SOURCE_KEY));
  return typeof row?.diffid === "number" ? row.diffid : null;
}

/**
 * Zapisuje `diffid`, zachowując pozostałe pola źródła.
 * @param {IDBDatabase} db
 * @param {number} diffid
 */
export async function saveDiffid(db, diffid) {
  const row =
    /** @type {any} */ (await get(db, STORES.SOURCES, PCLOUD_SOURCE_KEY)) ?? {};
  row.diffid = diffid;
  await put(db, STORES.SOURCES, PCLOUD_SOURCE_KEY, row);
}

/** @param {any} md */
function isAudioFile(md) {
  return Boolean(md) && !md.isfolder && /\.mp3$/i.test(String(md.name ?? ""));
}

/**
 * Aplikuje zdarzenia `diff` do biblioteki w pamięci. Czysta logika + wstrzykiwane
 * `resolveParent(folderid)` → `{ folderid, rocznik } | null` (null = poza rootem).
 *
 * @param {{ library: import("./listing.js").Library, entries: any[], rootFolderId: string,
 *   resolveParent: (folderId: string) => Promise<{ folderid: string, rocznik: string | null } | null> }} opts
 * @returns {Promise<{ library: import("./listing.js").Library, changed: boolean, added: boolean,
 *   removed: boolean, renamed: string[], needsRelist: boolean }>}
 */
export async function applyDiffEvents({ library, entries, rootFolderId, resolveParent }) {
  const tracks = library.tracks.map((t) => ({ ...t }));
  const roczniki = library.roczniki.map((r) => ({ ...r }));
  const index = new Map(tracks.map((t, i) => [t.key, i]));
  /** @type {Set<string>} */
  const renamed = new Set();
  let changed = false;
  let added = false;
  let removed = false;
  let needsRelist = false;

  for (const entry of entries) {
    const event = String(entry?.event ?? "");
    const md = entry?.metadata;
    if (event === "reset") {
      needsRelist = true;
      continue;
    }
    if (event === "createfolder" || event === "deletefolder" || event === "modifyfolder") {
      needsRelist = true;
      continue;
    }
    if (!md || typeof md.fileid === "undefined") continue;

    const key = `pcloud|${md.fileid}`;
    const at = index.get(key);

    if (event === "deletefile") {
      if (at === undefined) continue;
      tracks.splice(at, 1);
      // przebuduj indeks po splice (rzadkie zdarzenie)
      index.clear();
      tracks.forEach((t, i) => index.set(t.key, i));
      changed = true;
      removed = true;
      continue;
    }

    if (event !== "createfile" && event !== "modifyfile") continue;

    if (at !== undefined) {
      const track = tracks[at];
      let touched = false;
      if (String(md.name ?? "") !== track.name) {
        track.name = String(md.name);
        renamed.add(key);
        touched = true;
      }
      if (md.parentfolderid != null && String(md.parentfolderid) !== String(track.folderid)) {
        const loc = await resolveParent(String(md.parentfolderid));
        if (!loc) {
          tracks.splice(at, 1);
          index.clear();
          tracks.forEach((t, i) => index.set(t.key, i));
          changed = true;
          removed = true;
          continue;
        }
        track.folderid = loc.folderid;
        track.rocznik = loc.rocznik;
        touched = true;
      }
      if (typeof md.size === "number" && md.size !== track.size) {
        track.size = md.size;
        track.fingerprint = { ...track.fingerprint, size: md.size };
        touched = true;
      }
      if (typeof md.modified === "number" && md.modified !== track.modified) {
        track.modified = md.modified;
        track.fingerprint = { ...track.fingerprint, modified: md.modified };
        touched = true;
      }
      if (touched) changed = true;
      continue;
    }

    // Nowy plik (createfile albo modifyfile spoza cache) — tylko MP3 w rootcie.
    if (!isAudioFile(md)) continue;
    const loc = await resolveParent(String(md.parentfolderid ?? "0"));
    if (!loc) continue;
    tracks.push({
      key,
      fileid: Number(md.fileid),
      name: String(md.name),
      rocznik: loc.rocznik,
      folderid: loc.folderid,
      size: Number(md.size) || 0,
      modified: Number(md.modified) || 0,
      fingerprint: { size: Number(md.size) || 0, modified: Number(md.modified) || 0 },
    });
    index.set(key, tracks.length - 1);
    changed = true;
    added = true;
  }

  if (changed) {
    const counts = new Map();
    for (const t of tracks) {
      if (t.rocznik != null) counts.set(t.rocznik, (counts.get(t.rocznik) ?? 0) + 1);
    }
    const known = new Set(roczniki.map((r) => r.name));
    for (const r of roczniki) r.count = counts.get(r.name) ?? 0;
    for (const name of counts.keys()) {
      if (!known.has(name)) roczniki.push({ name, count: counts.get(name) ?? 0 });
    }
  }

  return {
    library: { ...library, tracks, roczniki, folderId: rootFolderId },
    changed,
    added,
    removed,
    renamed: [...renamed],
    needsRelist,
  };
}

/**
 * Jedno przejście synchronizacji: `diff` od zapisanego `diffid` i aplikacja zdarzeń.
 * Brak `diffid` = pierwszy start → zapisuje `last=0` i sygnalizuje `baseline`
 * (widok robi jednorazowy relist, żeby nadgonić zmiany sprzed tej funkcji).
 *
 * @param {{ db: IDBDatabase, pcloudApi: (o: any) => Promise<any>, token?: string,
 *   hostname?: string, rootFolderId: string, rootPath: string | null,
 *   library: import("./listing.js").Library }} opts
 */
export async function syncLibrary({
  db,
  pcloudApi,
  token,
  hostname,
  rootFolderId,
  rootPath,
  library,
}) {
  const stored = await loadDiffid(db);
  if (stored == null) {
    const last = await pcloudApi({
      method: "diff",
      params: { last: "0" },
      token,
      hostname,
    });
    if (typeof last?.diffid === "number") await saveDiffid(db, last.diffid);
    return { baseline: true, changed: false, added: false, removed: false, renamed: [], needsRelist: false };
  }

  /** @type {any[]} */
  const entries = [];
  let diffid = stored;
  let needsRelist = false;
  for (let page = 0; page < 5; page++) {
    const resp = await pcloudApi({
      method: "diff",
      params: { diffid: String(diffid), limit: String(DIFF_LIMIT), timeformat: "timestamp" },
      token,
      hostname,
    });
    const pageEntries = resp?.entries ?? [];
    entries.push(...pageEntries);
    if (typeof resp?.diffid === "number") diffid = resp.diffid;
    if (pageEntries.length < DIFF_LIMIT) break;
    if (page === 4) needsRelist = true;
  }

  const rootAbs =
    rootFolderId === "0"
      ? null
      : rootPath ?? (await folderPathOf({ pcloudApi, token, hostname, folderId: rootFolderId })).path;
  const pathCache = new Map();
  /** @type {(folderId: string) => Promise<{ folderid: string, rocznik: string | null } | null>} */
  async function resolveParent(folderId) {
    const id = String(folderId);
    if (rootFolderId === "0") {
      if (id === "0") return { folderid: "0", rocznik: null };
      const cached = pathCache.get(id);
      const path = cached ?? (await folderPathOf({ pcloudApi, token, hostname, folderId: id })).path;
      pathCache.set(id, path);
      const first = (path ?? "").split("/").filter(Boolean)[0] ?? null;
      return { folderid: id, rocznik: first };
    }
    if (!rootAbs) return null;
    if (id === String(rootFolderId)) return { folderid: id, rocznik: null };
    const cached = pathCache.get(id);
    const path = cached ?? (await folderPathOf({ pcloudApi, token, hostname, folderId: id })).path;
    pathCache.set(id, path);
    if (!path) return null;
    if (path === rootAbs) return { folderid: id, rocznik: null };
    if (!path.startsWith(rootAbs + "/")) return null;
    const rest = path.slice(rootAbs.length + 1).split("/");
    return { folderid: id, rocznik: rest[0] ?? null };
  }

  const applied = await applyDiffEvents({
    library,
    entries,
    rootFolderId,
    resolveParent,
  });

  if (applied.changed) {
    await saveTracks(db, applied.library.tracks);
    await saveLibrary(db, applied.library);
  }
  await saveDiffid(db, diffid);

  return {
    baseline: false,
    changed: applied.changed,
    added: applied.added,
    removed: applied.removed,
    renamed: applied.renamed,
    needsRelist: applied.needsRelist || needsRelist,
    library: applied.library,
  };
}
