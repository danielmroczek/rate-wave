// Testy pamięci ostatniego folderu głównego biblioteki.

import { describe, it, expect, beforeEach } from "vitest";
import { LAST_ROOT_KEY, loadLastRoot, saveLastRoot } from "./root-memory.js";

/** Minimalny Storage w pamięci (happy-dom dostarcza localStorage, ale nie chcemy współdzielić stanu). */
function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
  };
}

describe("root-memory", () => {
  let storage;

  beforeEach(() => {
    storage = makeStorage();
  });

  it("brak zapisu → null", () => {
    expect(loadLastRoot(storage)).toBeNull();
  });

  it("zapis i odczyt folderu z nazwą i ścieżką", () => {
    saveLastRoot({ folderId: "42", name: "Muzyka", path: "/audio/Muzyka" }, storage);
    expect(loadLastRoot(storage)).toEqual({
      folderId: "42",
      name: "Muzyka",
      path: "/audio/Muzyka",
    });
  });

  it("nazwa i ścieżka mogą być null (całe konto)", () => {
    saveLastRoot({ folderId: "0", name: null }, storage);
    expect(loadLastRoot(storage)).toEqual({ folderId: "0", name: null, path: null });
  });

  it("uszkodzony JSON albo brak folderId → null", () => {
    storage.setItem(LAST_ROOT_KEY, "{not json");
    expect(loadLastRoot(storage)).toBeNull();
    storage.setItem(LAST_ROOT_KEY, JSON.stringify({ name: "x" }));
    expect(loadLastRoot(storage)).toBeNull();
    storage.setItem(LAST_ROOT_KEY, JSON.stringify({ folderId: "" }));
    expect(loadLastRoot(storage)).toBeNull();
  });
});
