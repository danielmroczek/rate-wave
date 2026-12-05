// Testy inkrementalnej synchronizacji przez pCloud `diff`.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openDB, put, get, STORES } from "../store/db.js";
import { loadLibrary } from "./library-cache.js";
import { PCLOUD_SOURCE_KEY } from "../auth/token-store.js";
import { applyDiffEvents, loadDiffid, saveDiffid, syncLibrary } from "./sync.js";

const LIB = {
  tracks: [
    {
      key: "pcloud|1",
      fileid: 1,
      name: "old.mp3",
      rocznik: "2024",
      folderid: "10",
      size: 5,
      modified: 100,
      fingerprint: { size: 5, modified: 100 },
    },
  ],
  roczniki: [{ name: "2024", count: 1 }],
  fingerprint: { size: 5, modified: 100 },
  folderId: "0",
  folderName: null,
  folderPath: null,
};

const sameParent = async () => ({ folderid: "10", rocznik: "2024" });

describe("applyDiffEvents", () => {
  it("rename (modifyfile) zmienia tylko nazwę i zgłasza renamed", async () => {
    const res = await applyDiffEvents({
      library: LIB,
      rootFolderId: "0",
      resolveParent: sameParent,
      entries: [
        {
          event: "modifyfile",
          metadata: { fileid: 1, name: "new.mp3", parentfolderid: 10, size: 5, modified: 100 },
        },
      ],
    });
    expect(res.changed).toBe(true);
    expect(res.renamed).toEqual(["pcloud|1"]);
    expect(res.library.tracks[0]).toMatchObject({ name: "new.mp3", rocznik: "2024" });
  });

  it("deletefile usuwa Utwór i przelicza Roczniki", async () => {
    const res = await applyDiffEvents({
      library: LIB,
      rootFolderId: "0",
      resolveParent: sameParent,
      entries: [{ event: "deletefile", metadata: { fileid: 1 } }],
    });
    expect(res.removed).toBe(true);
    expect(res.library.tracks).toHaveLength(0);
    expect(res.library.roczniki[0].count).toBe(0);
  });

  it("createfile w rootcie dodaje MP3; poza rootem ignoruje", async () => {
    const inside = await applyDiffEvents({
      library: LIB,
      rootFolderId: "0",
      resolveParent: sameParent,
      entries: [
        { event: "createfile", metadata: { fileid: 2, name: "a.mp3", parentfolderid: 10, size: 7, modified: 200 } },
      ],
    });
    expect(inside.added).toBe(true);
    expect(inside.library.tracks.map((t) => t.key)).toContain("pcloud|2");

    const outside = await applyDiffEvents({
      library: LIB,
      rootFolderId: "0",
      resolveParent: async () => null,
      entries: [
        { event: "createfile", metadata: { fileid: 3, name: "b.mp3", parentfolderid: 99, size: 7, modified: 200 } },
      ],
    });
    expect(outside.added).toBe(false);
    expect(outside.library.tracks.map((t) => t.key)).not.toContain("pcloud|3");
  });

  it("zmiana size/modified aktualizuje Fingerprint", async () => {
    const res = await applyDiffEvents({
      library: LIB,
      rootFolderId: "0",
      resolveParent: sameParent,
      entries: [
        {
          event: "modifyfile",
          metadata: { fileid: 1, name: "old.mp3", parentfolderid: 10, size: 9, modified: 300 },
        },
      ],
    });
    expect(res.library.tracks[0].fingerprint).toEqual({ size: 9, modified: 300 });
  });

  it("zdarzenia folderowe → needsRelist", async () => {
    const res = await applyDiffEvents({
      library: LIB,
      rootFolderId: "0",
      resolveParent: sameParent,
      entries: [{ event: "modifyfolder", metadata: { folderid: 10, name: "2024" } }],
    });
    expect(res.needsRelist).toBe(true);
  });
});

describe("syncLibrary", () => {
  let db;

  beforeEach(async () => {
    globalThis.indexedDB = new IDBFactory();
    db = await openDB();
    await put(db, STORES.SOURCES, PCLOUD_SOURCE_KEY, { token: "t", hostname: "h", locationid: 1 });
  });

  afterEach(() => db?.close());

  it("brak diffid → baseline + zapis last=0", async () => {
    const calls = [];
    const api = async ({ method, params }) => {
      calls.push({ method, params });
      return { result: 0, diffid: 42, entries: [] };
    };
    const res = await syncLibrary({
      db,
      pcloudApi: api,
      token: "t",
      hostname: "h",
      rootFolderId: "0",
      rootPath: null,
      library: LIB,
    });
    expect(res.baseline).toBe(true);
    expect(await loadDiffid(db)).toBe(42);
    expect(calls[0].params.last).toBe("0");
  });

  it("diff od zapisanego diffid aplikuje rename i zapisuje cache", async () => {
    await saveDiffid(db, 42);
    const api = async ({ method, params }) => {
      if (method !== "diff") throw new Error(`unexpected ${method}`);
      expect(params.diffid).toBe("42");
      return {
        result: 0,
        diffid: 43,
        entries: [
          {
            event: "modifyfile",
            metadata: { fileid: 1, name: "new.mp3", parentfolderid: 10, size: 5, modified: 100 },
          },
        ],
      };
    };
    const res = await syncLibrary({
      db,
      pcloudApi: api,
      token: "t",
      hostname: "h",
      rootFolderId: "0",
      rootPath: null,
      library: LIB,
    });
    expect(res.changed).toBe(true);
    expect(res.library.tracks[0].name).toBe("new.mp3");
    expect(await loadDiffid(db)).toBe(43);
    const saved = await loadLibrary(db);
    expect(saved.tracks[0].name).toBe("new.mp3");
    const row = await get(db, STORES.SOURCES, PCLOUD_SOURCE_KEY);
    expect(row.diffid).toBe(43);
    expect(row.token).toBe("t");
  });
});
