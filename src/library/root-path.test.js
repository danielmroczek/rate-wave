// Testy ścieżki folderu pCloud i odtwarzania roota z legacy cache.

import { describe, it, expect } from "vitest";
import { folderPathOf, inferRootFromCache } from "./root-path.js";

/** Drzewo: /audio (300) / hi-q-recordings (200) / 2017 (100). */
const TREE = {
  100: { folderid: 100, name: "2017", parentfolderid: 200, contents: [] },
  200: {
    folderid: 200,
    name: "hi-q-recordings",
    parentfolderid: 300,
    contents: [{ folderid: 100, name: "2017", isfolder: true }],
  },
  300: { folderid: 300, name: "audio", parentfolderid: 0, contents: [] },
};

const fakeApi =
  (tree = TREE) =>
  async ({ method, params = {} }) => {
    if (method !== "listfolder") throw new Error(`unexpected call: ${method}`);
    const md = tree[String(params.folderid)];
    if (!md) throw new Error(`unexpected folder ${params.folderid}`);
    return { result: 0, metadata: md };
  };

describe("folderPathOf", () => {
  it("buduje nazwę i pełną ścieżkę od korzenia konta", async () => {
    expect(
      await folderPathOf({
        pcloudApi: fakeApi(),
        token: "t",
        hostname: "eapi.pcloud.com",
        folderId: "200",
      }),
    ).toEqual({ name: "hi-q-recordings", path: "/audio/hi-q-recordings" });
  });

  it("całe konto (0) → brak nazwy i ścieżki, bez requestu", async () => {
    let calls = 0;
    const api = async () => {
      calls++;
      throw new Error("should not be called");
    };
    expect(
      await folderPathOf({ pcloudApi: api, token: "t", hostname: "h", folderId: "0" }),
    ).toEqual({ name: null, path: null });
    expect(calls).toBe(0);
  });
});

describe("inferRootFromCache", () => {
  const library = {
    roczniki: [{ name: "2017", count: 1 }],
    tracks: [{ rocznik: "2017", folderid: "100" }],
  };

  it("rodzic folderu Rocznika = root (zweryfikowany po dzieciach)", async () => {
    expect(
      await inferRootFromCache({
        pcloudApi: fakeApi(),
        token: "t",
        hostname: "eapi.pcloud.com",
        library,
      }),
    ).toEqual({ folderId: "200" });
  });

  it("utwór wprost w rootcie → jego folderid to root", async () => {
    expect(
      await inferRootFromCache({
        pcloudApi: fakeApi(),
        token: "t",
        hostname: "eapi.pcloud.com",
        library: { roczniki: [], tracks: [{ rocznik: null, folderid: "300" }] },
      }),
    ).toEqual({ folderId: "300" });
  });

  it("kandydat bez wszystkich Roczników w dzieciach → null", async () => {
    const broken = { ...TREE, 200: { ...TREE[200], contents: [] } };
    expect(
      await inferRootFromCache({
        pcloudApi: fakeApi(broken),
        token: "t",
        hostname: "eapi.pcloud.com",
        library,
      }),
    ).toBeNull();
  });
});
