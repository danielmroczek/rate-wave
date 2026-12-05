// Pamięć ostatnio użytego folderu głównego biblioteki (bilet #17 follow-up).
// Żyje w localStorage, więc przeżywa „Sign out" (który czyści rekord źródła),
// ale nie „Wyczyść wszystkie dane" (localStorage.clear()). Przy starcie wybór
// jest weryfikowany listfolderem, zanim zastąpi pytanie o folder.

/** Klucz localStorage — jeden na całą apkę (single-source MVP). */
export const LAST_ROOT_KEY = "rate-wave.pcloud.lastRoot";

/** @param {Storage} [storage] */
function _ls(storage) {
  return (
    storage ??
    globalThis.localStorage ?? {
      getItem: () => null,
      setItem: () => {},
    }
  );
}

/**
 * Czyta zapamiętany folder główny.
 * @param {Storage} [storage] — injectable dla testów
 * @returns {{ folderId: string, name: string | null, path: string | null } | null}
 */
export function loadLastRoot(storage) {
  try {
    const raw = _ls(storage).getItem(LAST_ROOT_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data.folderId !== "string" || data.folderId === "") return null;
    return {
      folderId: data.folderId,
      name: typeof data.name === "string" ? data.name : null,
      path: typeof data.path === "string" ? data.path : null,
    };
  } catch {
    return null;
  }
}

/**
 * Zapisuje ostatnio użyty folder główny.
 * @param {{ folderId: string, name: string | null, path?: string | null }} choice
 * @param {Storage} [storage] — injectable dla testów
 */
export function saveLastRoot({ folderId, name, path }, storage) {
  try {
    _ls(storage).setItem(
      LAST_ROOT_KEY,
      JSON.stringify({ folderId, name: name ?? null, path: path ?? null }),
    );
  } catch {
    /* brak miejsca / prywatny tryb — pamięć jest tylko wygodą */
  }
}
