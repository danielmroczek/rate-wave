// @vitest-environment happy-dom
// Bilet #17 — testy widoku biblioteki: error path pickera (picker.open()
// odrzuca → dialog znika, onError → stan błędu na empty-state) oraz
// folderName po przebudowie (chip → wybór → sources.document.folderName =
// nowa nazwa). happy-dom dostarcza document; IDB przez fake-indexeddb.

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { IDBFactory } from "fake-indexeddb";
import { openDB as openAppDB, STORES } from "../store/db.js";
import { mountLibraryView, unmountLibraryView } from "./library-view.js";
import { get, put } from "../store/db.js";
import { loadLastRoot, saveLastRoot } from "./root-memory.js";

const FOLDERS = [
  { folderid: 1, name: "Muzyka" },
  { folderid: 2, name: "Audiobooki" },
];
/** Minimalna szafa IndexedDB — pełny schemat aplikacji przez openAppDB. */
function openDb() {
  return openAppDB();
}

/** Yes, fixture: pCloud root z dwoma podfolderami (Rocznikami). */
/** Mock pcloudApi: userinfo OK; recursive listing poddrzewa zwraca 1 utwór MP3. */
function makeApi() {
  return async ({ method, params = {} }) => {
    if (method === "userinfo") {
      return { result: 0, userid: 1, email: "a@b.c" };
    }
    if (method === "listfolder") {
      const fid = String(params.folderid ?? "0");
      if (fid === "0") {
        return {
          result: 0,
          metadata: {
            folderid: 0,
            name: "/",
            contents: FOLDERS.map((f) => ({ ...f, isfolder: true })),
          },
        };
      }
      const f = FOLDERS.find((x) => String(x.folderid) === fid);
      return {
        result: 0,
        metadata: {
          folderid: f.folderid,
          name: f.name,
          contents: [{ fileid: 900, name: "t.mp3", isfolder: false, size: 1 }],
        },
      };
    }
    throw new Error(`unexpected call: ${method} ${JSON.stringify(params)}`);
  };
}
/** Mock pcloudApi: each listing call rejects (scenariusz błędu sieci/API). */
function makeErrorApi() {
  return async ({ method }) => {
    if (method === "userinfo") return { result: 0, userid: 1, email: "a@b.c" };
    throw new Error("pCloud API error 1101: Invalid request.");
  };
}

let db;

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory();
  db = await openDb();
  localStorage.clear();
  document.body.innerHTML =
    '<div id="viewport"></div><div id="toolbar"></div><div id="count"></div><div id="empty-state" hidden></div>';
});

afterEach(() => {
  unmountLibraryView();
  db?.close();
});

/** Czeka aż predykat się spełni (z limitem) — klik jest async. */
async function waitFor(fn, timeout = 1000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      if (await fn()) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 10));
  }
  return false;
}

describe("mountLibraryView — listing error (bez interakcji usera hosting nie startuje)", () => {
  it("Use entire account → listing rzuca 1101, empty-state pokazuje błąd, onError wołany", async () => {
    let notified = "";
    const pending = mountLibraryView({
      db,
      pcloudApi: makeErrorApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onError: (e) => {
        notified = e.message;
      },
    });
    // Czekamy aż first-choice się wyrenderuje, potem wybieramy całe konto.
    await waitFor(() =>
      [...(document.getElementById("empty-state")?.querySelectorAll("button") ?? [])].some(
        (b) => b.textContent === "Use entire account",
      ),
    );
    [...document.getElementById("empty-state").querySelectorAll("button")]
      .find((b) => b.textContent === "Use entire account")
      .click();
    await expect(pending).rejects.toThrow(/1101/);
    const empty = document.getElementById("empty-state");
    expect(empty.textContent).toContain("1101");
    expect(notified).toContain("1101");
  });
});

describe("mountLibraryView — rebuild z pickera aktualizuje sources.folderName", () => {
  it("zmiana roota z chipu → sources.document.folderName = nowa nazwa", async () => {
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      folderId: "1",
      folderName: "Muzyka",
    });
    expect(document.getElementById("btn-root")?.textContent).toContain("Muzyka");

    const chip = document.getElementById("btn-root");
    expect(chip).toBeTruthy();
    chip.click();
    // dialog otwarty: wejdź do „Audiobooki" (2), potem „Use this folder".
    const dlg = document.getElementById("dlg-root-picker");
    await waitFor(() => dlg && dlg.open);
    expect(dlg).toBeTruthy();
    const target = [...dlg.querySelectorAll(".rocznik-btn")].find(
      (b) => b.textContent === "Audiobooki",
    );
    expect(target).toBeTruthy();
    target.click();
    await waitFor(() => [...(dlg?.querySelectorAll(".rocznik-btn") ?? [])].length === 0);
    const select = [...dlg.querySelectorAll("#root-picker-footer button")].find(
      (b) => b.textContent === "Use this folder",
    );
    expect(select.textContent).toBe("Use this folder");
    select.click();

    await waitFor(
      () =>
        document.getElementById("btn-root") !== undefined &&
        (document.getElementById("btn-root")?.textContent ?? "").includes("Audiobooki"),
    );
    const chipNow = document.getElementById("btn-root");
    expect(chipNow?.textContent).toContain("Audiobooki");
    await waitFor(async () => (await get(db, STORES.SOURCES, "pcloud"))?.folderId === "2");
    const row = await get(db, STORES.SOURCES, "pcloud");
    expect(row.folderId).toBe("2");
    expect(row.folderName).toBe("Audiobooki");
    expect(row.folderPath).toBe("/Audiobooki");
    // Cache też niesie root — chip i kolejny boot czytają go stąd.
    const cachedLib = await loadLibrary(db);
    expect(cachedLib.folderId).toBe("2");
    expect(cachedLib.folderName).toBe("Audiobooki");
    expect(cachedLib.folderPath).toBe("/Audiobooki");
    // Wybór z chipa trafia też do pamięci urządzenia (kolejne logowanie bez pytania).
    expect(loadLastRoot()).toEqual({ folderId: "2", name: "Audiobooki", path: "/Audiobooki" });
  });
});

describe("mountLibraryView — pamięć ostatniego folderu głównego", () => {
  /** API z pustym folderem (bez utworów → tag controller nie strzela do sieci). */
  const emptyApi = async ({ method, params = {} }) => {
    if (method !== "listfolder") throw new Error(`unexpected call: ${method}`);
    const fid = String(params.folderid ?? "0");
    if (fid === "2") {
      return { result: 0, metadata: { folderid: 2, name: "Audiobooki", contents: [] } };
    }
    if (fid === "0") {
      return { result: 0, metadata: { folderid: 0, name: "/", contents: [] } };
    }
    throw new Error(`pCloud API error 2005: Folder not found (${fid})`);
  };

  it("bez sources.folderId używa zapamiętanego folderu bez pytania", async () => {
    await put(db, STORES.SOURCES, "pcloud", {
      token: "t",
      hostname: "eapi.pcloud.com",
      locationid: 1,
    });
    saveLastRoot({ folderId: "2", name: "Audiobooki" });

    await mountLibraryView({
      db,
      pcloudApi: emptyApi,
      token: "t",
      hostname: "eapi.pcloud.com",
    });

    expect(document.getElementById("empty-state")?.textContent ?? "").not.toContain(
      "Choose where your library lives",
    );
    expect(document.getElementById("btn-root")?.textContent).toContain("Audiobooki");
    const row = await get(db, STORES.SOURCES, "pcloud");
    expect(row.folderId).toBe("2");
    expect(row.folderName).toBe("Audiobooki");
  });

  it("nieosiągalny zapamiętany folder → pyta ponownie i nadpisuje pamięć wyborem", async () => {
    await put(db, STORES.SOURCES, "pcloud", {
      token: "t",
      hostname: "eapi.pcloud.com",
      locationid: 1,
    });
    saveLastRoot({ folderId: "999", name: "Deleted" });

    const pending = mountLibraryView({
      db,
      pcloudApi: emptyApi,
      token: "t",
      hostname: "eapi.pcloud.com",
    });
    await waitFor(() =>
      (document.getElementById("empty-state")?.textContent ?? "").includes(
        "Choose where your library lives",
      ),
    );
    [...document.getElementById("empty-state").querySelectorAll("button")]
      .find((b) => b.textContent === "Use entire account")
      .click();
    await pending;

    expect(loadLastRoot()).toEqual({ folderId: "0", name: null, path: null });
    expect(document.getElementById("btn-root")?.textContent).toContain("All files");
  });

  it("brak sources i pamięci, ale cache zna root → chip pokazuje jego nazwę bez pytania", async () => {
    const tracks = await seedCache(db);
    await saveLibrary(db, {
      tracks,
      roczniki: [],
      fingerprint: { size: 3, modified: 2 },
      folderId: "2",
      folderName: "Audiobooki",
    });
    await put(db, STORES.SOURCES, "pcloud", {
      token: "t",
      hostname: "eapi.pcloud.com",
      locationid: 1,
    });

    await mountLibraryView({
      db,
      pcloudApi: emptyApi,
      token: "t",
      hostname: "eapi.pcloud.com",
    });

    expect(document.getElementById("empty-state")?.textContent ?? "").not.toContain(
      "Choose where your library lives",
    );
    expect(document.getElementById("btn-root")?.textContent).toContain("Audiobooki");
    expect(document.getElementById("btn-root")?.title).toBe("/Audiobooki");
    expect(loadLastRoot()).toEqual({ folderId: "2", name: "Audiobooki", path: "/Audiobooki" });
  });

  it("legacy cache bez roota → odtwarza folder z Roczników i pokazuje pełną ścieżkę", async () => {
    const tracks = [
      {
        key: "pcloud|1",
        fileid: 1,
        name: "a.mp3",
        rocznik: "2017",
        folderid: "100",
        size: 1,
        modified: 1,
        fingerprint: { size: 1, modified: 1 },
      },
    ];
    await saveTracks(db, tracks);
    await saveLibrary(db, {
      tracks,
      roczniki: [{ name: "2017", count: 1 }],
      fingerprint: { size: 1, modified: 1 },
    });
    await put(db, STORES.SOURCES, "pcloud", {
      token: "t",
      hostname: "eapi.pcloud.com",
      locationid: 1,
    });
    const treeApi = async ({ method, params = {} }) => {
      if (method !== "listfolder") throw new Error(`unexpected call: ${method}`);
      const fid = String(params.folderid ?? "0");
      if (fid === "100") {
        return { result: 0, metadata: { folderid: 100, name: "2017", parentfolderid: 200, contents: [] } };
      }
      if (fid === "200") {
        return {
          result: 0,
          metadata: {
            folderid: 200,
            name: "hi-q-recordings",
            parentfolderid: 300,
            contents: [{ folderid: 100, name: "2017", isfolder: true }],
          },
        };
      }
      if (fid === "300") {
        return { result: 0, metadata: { folderid: 300, name: "audio", parentfolderid: 0, contents: [] } };
      }
      throw new Error(`unexpected folder ${fid}`);
    };

    await mountLibraryView({
      db,
      pcloudApi: treeApi,
      token: "t",
      hostname: "eapi.pcloud.com",
    });

    const chip = document.getElementById("btn-root");
    expect(chip?.textContent).toContain("hi-q-recordings");
    expect(chip?.title).toBe("/audio/hi-q-recordings");
    expect(loadLastRoot()).toEqual({
      folderId: "200",
      name: "hi-q-recordings",
      path: "/audio/hi-q-recordings",
    });
  });
});

describe("mountLibraryView — selectKey: sync player → lista (bilet 06)", () => {
  it("podświetla wiersz wskazany przez player (N/P) bez grania", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    const played = [];
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t, opts) => played.push({ t, opts }),
    });
    expect(api.selectKey("pcloud|901")).toBe(true);
    expect(
      document.querySelector('.track-row[data-key="pcloud|901"]').classList.contains("sel"),
    ).toBe(true);
    expect(played).toEqual([]); // selekcja bez onPlay
    restoreHeight.mockRestore();
  });

  it("Utwór poza filtrem Rocznika → reset na „All” i wtedy zaznaczenie", async () => {
    const restoreHeight = stubListHeight();
    const tracks = [];
    // biblioteka: 2 utwory w różnych Rocznikach
    const libTracks = [
      {
        key: "pcloud|1",
        fileid: 1,
        name: "a.mp3",
        rocznik: "2001",
        folderid: "1",
        size: 1,
        modified: 1,
        fingerprint: { size: 1, modified: 1 },
      },
      {
        key: "pcloud|2",
        fileid: 2,
        name: "b.mp3",
        rocznik: "2002",
        folderid: "2",
        size: 1,
        modified: 1,
        fingerprint: { size: 1, modified: 1 },
      },
    ];
    await saveTracks(db, libTracks);
    await saveLibrary(db, {
      tracks: libTracks,
      roczniki: [
        { name: "2001", count: 1 },
        { name: "2002", count: 1 },
      ],
      fingerprint: { size: 2, modified: 1 },
    });
    tracks.length = 0;
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
    });
    // włącz filtr 2001: tylko a.mp3 widoczne
    [...document.querySelectorAll("#roczniki .rocznik-btn")]
      .find((b) => b.dataset.rocznik === "2001")
      .click();
    expect(document.querySelector('.track-row[data-key="pcloud|2"]')).toBeNull();
    // player wskoczył na b.mp3 (2002) — lista ma pokazać „All" + zaznaczyć
    expect(api.selectKey("pcloud|2")).toBe(true);
    expect(
      document.querySelector('.track-row[data-key="pcloud|2"]').classList.contains("sel"),
    ).toBe(true);
    // filtr wrócił na „All" — wiersz a.mp3 znowu na liście
    expect(document.querySelector('.track-row[data-key="pcloud|1"]')).toBeTruthy();
    // active sidebar = All
    const all = [...document.querySelectorAll("#roczniki .rocznik-btn")].find(
      (b) => b.dataset.rocznik === "__all__",
    );
    expect(all.classList.contains("active")).toBe(true);
    restoreHeight.mockRestore();
  });

  it("nieznany key → false, bez zmian", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
    });
    expect(api.selectKey("pcloud|GONE")).toBe(false);
    expect(document.querySelector(".track-row.sel")).toBeNull();
    restoreHeight.mockRestore();
  });
});

// ── Bilet 06: klik wiersza → onPlay; Pełny powrót sesji ────────────────────

import { vi } from "vitest";
import { loadLibrary, saveLibrary, saveTracks } from "./library-cache.js";
import { saveSession } from "../player/player-state.js";
import { enqueuePendingRating, listPendingRatings } from "../ratings/pending-ratings.js";

/** happy-dom: clientHeight=0 → windowed lista nie renderuje rzędów; mock 440px. */
function stubListHeight() {
  return vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(440);
}

/** Cached biblioteka z 2 utworami (pomija listing — onLoad z IDB). */
async function seedCache(db, { withTrack2 = true } = {}) {
  const tracks = [
    {
      key: "pcloud|900",
      fileid: 900,
      name: "t.mp3",
      rocznik: null,
      folderid: "50",
      size: 1,
      modified: 1,
      fingerprint: { size: 1, modified: 1 },
    },
  ];
  if (withTrack2) {
    tracks.push({
      key: "pcloud|901",
      fileid: 901,
      name: "u.mp3",
      rocznik: null,
      folderid: "50",
      size: 2,
      modified: 2,
      fingerprint: { size: 2, modified: 2 },
    });
  }
  await saveTracks(db, tracks);
  await saveLibrary(db, { tracks, roczniki: [], fingerprint: { size: 3, modified: 2 } });
  return tracks;
}

describe("mountLibraryView — klik wiersza (bilet 06)", () => {
  it("klik wiersza → onPlay(track) + zaznaczenie .sel", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    const played = [];
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t, opts) => played.push({ t, opts }),
      onPlaylist: () => {},
    });

    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    expect(row).toBeTruthy();
    row.click();
    await waitFor(() => played.length === 1);
    expect(played[0].t.key).toBe("pcloud|900");
    expect(row.classList.contains("sel")).toBe(true);
    restoreHeight.mockRestore();
  });
});

describe("mountLibraryView — Pełny powrót sesji (bilet 06)", () => {
  it("session.trackKey istnieje → onPlay(track, { startAt }) i zaznaczenie", async () => {
    const restoreHeight = stubListHeight();
    const tracks = await seedCache(db);
    await saveSession(db, { trackKey: "pcloud|901", positionSec: 33 });
    const played = [];
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t, opts) => played.push({ t, opts }),
    });
    expect(played).toEqual([{ t: tracks[1], opts: { startAt: 33 } }]);
    expect(
      document.querySelector('.track-row[data-key="pcloud|901"]').classList.contains("sel"),
    ).toBe(true);
    restoreHeight.mockRestore();
  });

  it("Utwór zniknął z biblioteki → degradacja: zaznaczenie listy (pierwszy wiersz), bez odtwarzania", async () => {
    const restoreHeight = stubListHeight();
    const tracks = await seedCache(db);
    await saveSession(db, { trackKey: "pcloud|GONE", positionSec: 10 });
    const played = [];
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t, opts) => played.push({ t, opts }),
    });
    expect(played).toEqual([]);
    expect(
      document.querySelector('.track-row[data-key="pcloud|900"]').classList.contains("sel"),
    ).toBe(true);
    expect(tracks).toHaveLength(2);
    restoreHeight.mockRestore();
  });

  it("pusta biblioteka → brak zaznaczenia, brak błędu", async () => {
    const restoreHeight = stubListHeight();
    await saveLibrary(db, { tracks: [], roczniki: [], fingerprint: { size: 0, modified: 0 } });
    await saveSession(db, { trackKey: "pcloud|900", positionSec: 5 });
    const played = [];
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t, opts) => played.push({ t, opts }),
    });
    expect(played).toEqual([]);
    expect(document.querySelector(".track-row.sel")).toBeNull();
    restoreHeight.mockRestore();
  });

  it("session restore działa też bez onPlay (tolerancja braku playera) — tylko zaznaczenie", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    await saveSession(db, { trackKey: "pcloud|900", positionSec: 7 });
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
    });
    expect(typeof api.selectKey).toBe("function");
    expect(
      document.querySelector('.track-row[data-key="pcloud|900"]').classList.contains("sel"),
    ).toBe(true);
    restoreHeight.mockRestore();
  });
});

// ── Bilet 08: zapis oceny — klik gwiazdki / klawisze 1–5/0, optimistic UI ──

/** Minimalne bajty „z chmury” (bez tagu — writer dołoży ID3v2.3). */
const MP3_BYTES = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 1, 2, 3, 4]);

function ratingIO({ onUpload } = {}) {
  const uploads = [];
  return {
    uploads,
    io: {
      fetchBytes: async () => MP3_BYTES,
      upload: async ({ folderId, filename, bytes }) => {
        uploads.push({ folderId, filename, size: bytes.length });
        await onUpload?.(uploads.length);
        return { fileid: 900, name: filename, size: bytes.length, modified: 20 };
      },
      now: () => 7,
    },
  };
}

describe("mountLibraryView — ocena (bilet 08)", () => {
  it("klik gwiazdki → optimistic synchronicznie; po sukcesie stan potwierdzony i cache", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    /** @type {any} */
    let release;
    const { io, uploads } = ratingIO({
      onUpload: () => new Promise((r) => (release = r)),
    });
    const changes = [];
    const played = [];
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t) => played.push(t.key),
      onRatingChange: (key, state) => changes.push({ key, ...state }),
      ratingIO: io,
    });

    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    row.querySelector('.star-btn[data-star="4"]').click();

    // Optimistic: mapa, DOM i pending — jeszcze przed fetch/uploadem.
    expect(api.getRating("pcloud|900")).toBe(4);
    expect(played).toEqual([]); // klik gwiazdki nie odtwarza wiersza
    expect([...row.querySelectorAll(".star-btn")].map((b) => b.textContent).join("")).toBe("★★★★☆");
    expect(changes[0]).toMatchObject({ key: "pcloud|900", rating: 4, pending: true });

    await waitFor(() => uploads.length === 1);
    expect(uploads[0]).toMatchObject({ folderId: "50", filename: "t.mp3" });
    release();
    await waitFor(() => changes.some((c) => c.pending === false && c.rating === 4));
    const rec = await get(db, STORES.TRACKS, "pcloud|900");
    expect(rec.rating).toBe(4);
    expect(rec.fingerprint.modified).toBe(20);
    restoreHeight.mockRestore();
  });

  it("klawisze 4 i 0 działają na zaznaczonym Utworze", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    const { io, uploads } = ratingIO();
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      ratingIO: io,
    });
    api.selectKey("pcloud|900");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true }));
    expect(api.getRating("pcloud|900")).toBe(4);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true }));
    expect(api.getRating("pcloud|900")).toBe(null);
    await waitFor(() => uploads.length === 2); // kolejność: najpierw 4★, potem usunięcie
    restoreHeight.mockRestore();
  });

  it("błąd uploadu → gwiazdki wracają do potwierdzonego stanu, komunikat widoczny", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      ratingIO: {
        fetchBytes: async () => MP3_BYTES,
        upload: async () => {
          throw new Error("upload failed");
        },
        now: () => 7,
      },
    });
    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    row.querySelector('.star-btn[data-star="5"]').click();
    expect(api.getRating("pcloud|900")).toBe(5);
    await waitFor(() => api.getRating("pcloud|900") === null);
    expect(row.querySelector(".star-btn[data-star='5']").textContent).toBe("☆");
    expect(document.getElementById("rating-note").hidden).toBe(false);
    expect(document.getElementById("rating-note").textContent).toContain("upload failed");
    restoreHeight.mockRestore();
  });
});

// ── Bilet 09: pending-ratings + ⏳ ─────────────────────────────────────────

describe("mountLibraryView — kolejka ocen i ⏳ (bilet 09)", () => {
  /** @returns {HTMLElement | null} */
  function pendingMark(key) {
    const row = document.querySelector(`.track-row[data-key="${key}"]`);
    return row?.querySelector(".pending-mark") ?? null;
  }

  it("rekord kolejki z poprzedniej sesji → gwiazdki + ⏳; start aplikacji flushuje i ⏳ znika", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    await enqueuePendingRating(db, {
      key: "pcloud|900",
      fingerprint: { size: MP3_BYTES.length, modified: 1 },
      ratingByte: 255,
      action: "set",
      createdAt: 1,
    });
    const uploads = [];
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      ratingIO: {
        fetchBytes: async () => MP3_BYTES,
        statFile: async () => ({ parentfolderid: "50", size: MP3_BYTES.length, modified: 1 }),
        upload: async ({ filename, bytes }) => {
          uploads.push(filename);
          return { fileid: 900, name: filename, size: bytes.length, modified: 20 };
        },
        now: () => 7,
      },
    });

    expect(api.getRating("pcloud|900")).toBe(5);
    expect(pendingMark("pcloud|900")?.hidden).toBe(false);

    await waitFor(() => uploads.length === 1);
    expect(await listPendingRatings(db)).toEqual([]);
    await waitFor(() => pendingMark("pcloud|900")?.hidden === true);
    expect(api.getRating("pcloud|900")).toBe(5);
    restoreHeight.mockRestore();
  });

  it("ocena przy martwej sieci → ⏳ zostaje; window.flush po powrocie sieci potwierdza", async () => {
    const restoreHeight = stubListHeight();
    const seeded = await seedCache(db);
    const tracks = seeded.map((t) => ({
      ...t,
      size: MP3_BYTES.length,
      fingerprint: { size: MP3_BYTES.length, modified: 1 },
    }));
    await saveTracks(db, tracks);
    await saveLibrary(db, { tracks, roczniki: [], fingerprint: { size: 3, modified: 2 } });
    let online = false;
    const uploads = [];
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      ratingIO: {
        fetchBytes: async () => {
          if (!online) throw new TypeError("Failed to fetch");
          return MP3_BYTES;
        },
        statFile: async () => ({ parentfolderid: "50", size: MP3_BYTES.length, modified: 1 }),
        upload: async ({ filename, bytes }) => {
          uploads.push(filename);
          return { fileid: 900, name: filename, size: bytes.length, modified: 20 };
        },
        now: () => 7,
      },
    });

    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    row.querySelector('.star-btn[data-star="4"]').click();
    expect(api.getRating("pcloud|900")).toBe(4);
    await waitFor(async () => (await listPendingRatings(db)).length === 1);
    expect(pendingMark("pcloud|900")?.hidden).toBe(false);

    online = true;
    await globalThis.flush();
    expect(uploads).toEqual(["t.mp3"]);
    expect(await listPendingRatings(db)).toEqual([]);
    await waitFor(() => pendingMark("pcloud|900")?.hidden === true);
    expect(api.getRating("pcloud|900")).toBe(4);
    restoreHeight.mockRestore();
  });
});

// ── Bilet 12: sort, szukajka, strzałki + Enter, „→ ☆” — ────────────────────

function setupToolbar() {
  document.getElementById("toolbar").innerHTML = `<input id="q" type="search" />`;
}

describe("mountLibraryView — sort + szukajka (bilet 12)", () => {
  let restoreHeight;
  let played;

  beforeEach(async () => {
    restoreHeight = stubListHeight();
    setupToolbar();
    await seedCache(db);
    played = [];
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t, opts) => played.push({ t, opts }),
    });
  });

  afterEach(() => {
    restoreHeight.mockRestore();
  });

  it("szukajka zawęża listę i aktualizuje licznik", async () => {
    const q = document.getElementById("q");
    q.value = "t.mp3";
    q.dispatchEvent(new Event("input", { bubbles: true }));
    // debounce ~200 ms
    await new Promise((r) => setTimeout(r, 400));
    const rows = [...document.querySelectorAll(".track-row")];
    expect(rows.map((r) => r.dataset.key)).toEqual(["pcloud|900"]);
    expect(document.getElementById("count").textContent).toContain("1 pozycji");
  });

  it("klik w kolumnę Nazwa przełącza kierunek sortowania", async () => {
    const nameHeader = [...document.querySelectorAll("#list-header .col-sort")].find((btn) =>
      btn.textContent.startsWith("Nazwa"),
    );
    expect(nameHeader).toBeTruthy();
    // kolejny klik na aktywnej kolumnie przełącza kierunek
    nameHeader.click();
    await new Promise((r) => setTimeout(r, 50));
    const rows = [...document.querySelectorAll(".track-row")];
    expect(rows.map((r) => r.dataset.key)).toEqual(["pcloud|901", "pcloud|900"]);
    expect(nameHeader.querySelector(".sort-arrow").textContent).toBe("↓");
  });

  it("klik w rating-desc sortuje po ocenie", async () => {
    // nadaj oceny przez klik w gwiazdkę w wierszu (optimistic → mapa ratings)
    const row900 = document.querySelector('.track-row[data-key="pcloud|900"]');
    row900.querySelector('.star-btn[data-star="1"]').click();
    const row901 = document.querySelector('.track-row[data-key="pcloud|901"]');
    row901.querySelector('.star-btn[data-star="5"]').click();

    const ratingHeader = [...document.querySelectorAll("#list-header .col-sort")].find((btn) =>
      btn.textContent.startsWith("Ocena"),
    );
    ratingHeader.click();
    await new Promise((r) => setTimeout(r, 50));
    const rows = [...document.querySelectorAll(".track-row")];
    expect(rows.map((r) => r.dataset.key)).toEqual(["pcloud|901", "pcloud|900"]);
    expect(ratingHeader.querySelector(".sort-arrow").textContent).toBe("↓");
  });

  it("licznik „bez oceny” aktualizuje się po ocenie", async () => {
    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    row.querySelector('.star-btn[data-star="3"]').click();
    await waitFor(() => document.getElementById("count").textContent === "2 pozycji … 1 bez oceny");
    expect(document.getElementById("count").textContent).toContain("1 bez oceny");
  });
});

describe("mountLibraryView — „→ ☆” (bilet 12)", () => {
  it("playNextUnrated skacze do następnego nieocenionego na bieżącej liście i odtwarza", async () => {
    const restoreHeight = stubListHeight();
    setupToolbar();
    await seedCache(db);
    const played = [];
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onPlay: (t) => played.push(t),
    });

    // Bez selection: pierwszy nieoceniony
    expect(api.playNextUnrated()).toBe(true);
    expect(played[0]?.key).toBe("pcloud|900");
    restoreHeight.mockRestore();
  });
});

// ── Bilet 13: BPM w liście + zapis TAP tempo ───────────────────────────────

/** Wartość TXXX `bpm` z bufora uploadu (null = brak). */
function bpmOf(bytes) {
  const size =
    ((bytes[6] & 0x7f) << 21) |
    ((bytes[7] & 0x7f) << 14) |
    ((bytes[8] & 0x7f) << 7) |
    (bytes[9] & 0x7f);
  let p = 10;
  while (p + 10 <= 10 + size) {
    const id = String.fromCharCode(...bytes.subarray(p, p + 4));
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const len =
      ((bytes[p + 4] << 24) | (bytes[p + 5] << 16) | (bytes[p + 6] << 8) | bytes[p + 7]) >>> 0;
    if (id === "TXXX") {
      const body = bytes.subarray(p + 10, p + 10 + len);
      const z = body.indexOf(0, 1);
      if (String.fromCharCode(...body.subarray(1, z)).toLowerCase() === "bpm") {
        const end = body.indexOf(0, z + 1);
        return Number(String.fromCharCode(...body.subarray(z + 1, end < 0 ? undefined : end)));
      }
    }
    p += 10 + len;
  }
  return null;
}

describe("mountLibraryView — BPM (bilet 13)", () => {
  it("rekord z BPM → kolumna Tempo w wierszu; api.getBpm zwraca wartość", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    await put(db, STORES.TRACKS, "pcloud|900", {
      fingerprint: { size: 1, modified: 1 },
      rating: 3,
      bpm: 128,
      tagsReadAt: 7,
    });
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
    });
    expect(api.getBpm("pcloud|900")).toBe(128);
    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    const cell = row.querySelector(".row-bpm");
    expect(cell.textContent).toBe("128");
    expect(cell.title).toBe("128 BPM");
    restoreHeight.mockRestore();
  });

  it("api.setBpm → optimistic w wierszu, upload z TXXX bpm i callback", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    await put(db, STORES.TRACKS, "pcloud|900", {
      fingerprint: { size: 1, modified: 1 },
      rating: 3,
      bpm: null,
      tagsReadAt: 7,
    });
    const uploads = [];
    const bpmChanges = [];
    const api = await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
      onBpmChange: (key, state) => bpmChanges.push({ key, ...state }),
      ratingIO: {
        fetchBytes: async () => MP3_BYTES,
        upload: async ({ filename, bytes }) => {
          uploads.push({ filename, bytes });
          return { fileid: 900, name: filename, size: bytes.length, modified: 20 };
        },
        now: () => 7,
      },
    });

    const row = document.querySelector('.track-row[data-key="pcloud|900"]');
    expect(api.setBpm("pcloud|900", 120)).toBe(true);
    expect(api.getBpm("pcloud|900")).toBe(120);
    expect(row.querySelector(".row-bpm").textContent).toBe("120");
    expect(bpmChanges[0]).toMatchObject({ key: "pcloud|900", bpm: 120, pending: true });

    await waitFor(() => uploads.length === 1);
    expect(bpmOf(uploads[0].bytes)).toBe(120);
    await waitFor(() =>
      bpmChanges.some((c) => c.pending === false && c.bpm === 120),
    );
    const rec = await get(db, STORES.TRACKS, "pcloud|900");
    expect(rec.bpm).toBe(120);
    expect(bpmChanges.some((c) => c.pending === false && c.bpm === 120)).toBe(true);
    restoreHeight.mockRestore();
  });

  it("sort Tempo ↑/↓ używa BPM z cache (bez BPM na końcu)", async () => {
    const restoreHeight = stubListHeight();
    await seedCache(db);
    await put(db, STORES.TRACKS, "pcloud|900", { bpm: 140 });
    await put(db, STORES.TRACKS, "pcloud|901", { bpm: 80 });
    await mountLibraryView({
      db,
      pcloudApi: makeApi(),
      token: "t",
      hostname: "eapi.pcloud.com",
    });
    const rowKeys = () => [...document.querySelectorAll(".track-row")].map((r) => r.dataset.key);

    const tempo = [...document.querySelectorAll("#list-header .col-sort")].find(
      (b) => b.dataset.col === "tempo",
    );
    tempo.click(); // Tempo ↑ — wolniejsze (80) najpierw
    expect(rowKeys()).toEqual(["pcloud|901", "pcloud|900"]);
    tempo.click(); // Tempo ↓
    expect(rowKeys()).toEqual(["pcloud|900", "pcloud|901"]);
    expect(tempo.getAttribute("aria-sort")).toBe("descending");
    restoreHeight.mockRestore();
  });
});
