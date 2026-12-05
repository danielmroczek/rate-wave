// Odczyt pełnej ścieżki folderu pCloud (przez `parentfolderid`) oraz
// jednorazowe odtworzenie roota ze starego cache biblioteki, który nie zapisywał
// `folderId` (bilet #17 follow-up). Czyste funkcje — API wstrzykiwane.

const MAX_DEPTH = 32;

/** @param {{ pcloudApi: (o: any) => Promise<any>, token?: string, hostname?: string, folderId: string }} opts */
function listFolder({ pcloudApi, token, hostname, folderId }) {
  return pcloudApi({
    method: "listfolder",
    params: { folderid: String(folderId), timeformat: "timestamp" },
    token,
    hostname,
  });
}

/**
 * Buduje nazwę i pełną ścieżkę folderu (od korzenia konta), idąc w górę po
 * `parentfolderid`. Dla `folderId=0` (całe konto) zwraca `{ name: null, path: null }`.
 * @param {{ pcloudApi: (o: any) => Promise<any>, token?: string, hostname?: string, folderId: string }} opts
 * @returns {Promise<{ name: string | null, path: string | null }>}
 */
export async function folderPathOf({ pcloudApi, token, hostname, folderId }) {
  let id = String(folderId);
  if (id === "0") return { name: null, path: null };

  /** @type {{ folderid: string, name: string }[]} */
  const chain = [];
  for (let depth = 0; depth < MAX_DEPTH && id !== "0"; depth++) {
    const resp = await listFolder({ pcloudApi, token, hostname, folderId: id });
    const md = resp?.metadata ?? {};
    chain.push({ folderid: String(md.folderid ?? id), name: String(md.name ?? "") });
    const parent = String(md.parentfolderid ?? "0");
    if (parent === "0" || parent === id) break;
    id = parent;
  }

  chain.reverse();
  const name = chain.at(-1)?.name || null;
  const path = chain.length ? "/" + chain.map((c) => c.name).join("/") : null;
  return { name, path };
}

/**
 * Odtwarza `folderId` roota biblioteki z legacy cache (bez zapisanego roota).
 * Heurystyka: Rocznik jest 1. poziomem pod rootem, więc rodzic folderu o nazwie
 * Rocznika to root. Wynik jest weryfikowany — wszystkie Roczniki z cache muszą
 * być bezpośrednimi podfolderami kandydata; przy rozbieżności zwraca `null`.
 * @param {{ pcloudApi: (o: any) => Promise<any>, token?: string, hostname?: string,
 *   library?: { tracks?: any[], roczniki?: { name: string }[] } | null }} opts
 * @returns {Promise<{ folderId: string } | null>}
 */
export async function inferRootFromCache({ pcloudApi, token, hostname, library }) {
  const tracks = Array.isArray(library?.tracks) ? library.tracks : [];
  const roczniki = Array.isArray(library?.roczniki) ? library.roczniki.map((r) => String(r.name)) : [];
  if (!tracks.length) return null;

  // Utwór wprost w rootcie — jego folder to root.
  const direct = tracks.find((t) => t?.rocznik == null && t?.folderid != null);
  if (direct) return { folderId: String(direct.folderid) };
  if (!roczniki.length) return null;

  /** @param {any} track */
  async function parentOfRocznik(track) {
    let id = String(track.folderid);
    const target = String(track.rocznik);
    for (let depth = 0; depth < MAX_DEPTH && id !== "0"; depth++) {
      const resp = await listFolder({ pcloudApi, token, hostname, folderId: id });
      const md = resp?.metadata ?? {};
      if (String(md.name ?? "") === target) return String(md.parentfolderid ?? "0");
      const parent = String(md.parentfolderid ?? "0");
      if (parent === "0" || parent === id) return null;
      id = parent;
    }
    return null;
  }

  /** @type {any[]} */
  const sample = [];
  for (const rocznik of roczniki) {
    const track = tracks.find((t) => String(t?.rocznik) === rocznik && t?.folderid != null);
    if (track) sample.push(track);
    if (sample.length >= 3) break;
  }
  if (sample.length === 0) return null;

  /** @type {string | null} */
  let rootId = null;
  for (const track of sample) {
    const parentId = await parentOfRocznik(track);
    if (!parentId || parentId === "0") return null;
    if (rootId && rootId !== parentId) return null;
    rootId = parentId;
  }
  if (!rootId) return null;

  // Weryfikacja: wszystkie Roczniki z cache są bezpośrednimi podfolderami.
  const resp = await listFolder({ pcloudApi, token, hostname, folderId: rootId });
  const md = resp?.metadata ?? {};
  const childFolders = new Set(
    (md.contents ?? []).filter((it) => it?.isfolder).map((it) => String(it.name)),
  );
  for (const rocznik of roczniki) if (!childFolders.has(rocznik)) return null;

  return { folderId: String(md.folderid ?? rootId) };
}
