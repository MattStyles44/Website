import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { hostname, tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  haalVerlatenSlotWeg,
  metSyncSlot,
  syncSlotBestand,
} from "@/lib/offerte/sync-slot";

let map: string;
let slot: string;

beforeEach(async () => {
  map = await mkdtemp(path.join(tmpdir(), "signup-slot-"));
  slot = path.join(map, syncSlotBestand);
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await rm(map, { recursive: true, force: true });
});

/** Een slot van een ander, zoals het op schijf staat. */
async function slotVan(
  inhoud: { host?: string; pid?: number; token?: string },
  ouderdomMs = 0,
) {
  await writeFile(
    slot,
    JSON.stringify({
      token: inhoud.token ?? "token-van-een-ander",
      host: inhoud.host ?? hostname(),
      pid: inhoud.pid ?? process.pid,
      sinds: new Date().toISOString(),
    }),
  );
  if (ouderdomMs > 0) {
    const tijd = new Date(Date.now() - ouderdomMs);
    await utimes(slot, tijd, tijd);
  }
}

const klaar = async () => "klaar";

describe("metSyncSlot", () => {
  it("houdt een tweede tegen zolang de eerste loopt, en geeft daarna vrij", async () => {
    let tweede: unknown;
    const eerste = await metSyncSlot(map, async () => {
      tweede = await metSyncSlot(map, klaar, { pid: 1, host: "andere-host" });
      return "eerste";
    });
    expect(eerste).toEqual({ uitgevoerd: true, uitkomst: "eerste" });
    expect(tweede).toEqual({ uitgevoerd: false });
    await expect(readFile(slot)).rejects.toThrow(/ENOENT/);
  });

  it("schrijft token, host en pid in het slot", async () => {
    await metSyncSlot(map, async () => {
      expect(JSON.parse(await readFile(slot, "utf8"))).toMatchObject({
        token: expect.any(String),
        host: hostname(),
        pid: process.pid,
      });
    });
  });

  it("respecteert een vers slot van een andere host (gedeelde DATA_DIR)", async () => {
    await slotVan({ host: "andere-host", pid: 1 });
    expect(await metSyncSlot(map, klaar)).toEqual({ uitgevoerd: false });
  });

  it("neemt een slot over dat 5 minuten niet is aangeraakt, ook van een andere host", async () => {
    await slotVan({ host: "andere-host", pid: 1 }, 6 * 60 * 1000);
    expect(await metSyncSlot(map, klaar)).toEqual({
      uitgevoerd: true,
      uitkomst: "klaar",
    });
  });

  it("ziet pid-hergebruik: eigen host en pid, maar dit proces heeft het slot niet", async () => {
    // Bijv. een container die na een kill weer als pid 1 start: het oude
    // slot draagt hetzelfde pid als dit proces.
    await slotVan({});
    expect(await metSyncSlot(map, klaar)).toEqual({
      uitgevoerd: true,
      uitkomst: "klaar",
    });
  });

  it("neemt een slot over van een proces op deze host dat niet meer draait", async () => {
    await slotVan({ pid: 2 ** 22 + 12345 });
    expect((await metSyncSlot(map, klaar)).uitgevoerd).toBe(true);
  });

  it("respecteert een vers slot van een levend proces op deze host", async () => {
    // Een ander levend proces: de ouder van dit testproces.
    await slotVan({ pid: process.ppid });
    expect(await metSyncSlot(map, klaar)).toEqual({ uitgevoerd: false });
  });

  it("laat een vers maar onleesbaar slot staan (net aangemaakt)", async () => {
    await writeFile(slot, "{");
    expect(await metSyncSlot(map, klaar)).toEqual({ uitgevoerd: false });
  });

  it("raakt het slot aan zolang het werk loopt (hartslag)", async () => {
    await metSyncSlot(
      map,
      async () => {
        const oud = new Date(Date.now() - 4 * 60 * 1000);
        await utimes(slot, oud, oud);
        await new Promise((klaar) => setTimeout(klaar, 60));
        const { mtimeMs } = await stat(slot);
        expect(Date.now() - mtimeMs).toBeLessThan(10_000);
      },
      { hartslagMs: 20 },
    );
  });

  it("geeft alleen het eigen slot vrij (token), en ook als het werk faalt", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await metSyncSlot(map, async () => {
      // Intussen overgenomen door een ander.
      await slotVan({ host: "andere-host", token: "nieuwe-houder" });
    });
    expect(JSON.parse(await readFile(slot, "utf8")).token).toBe(
      "nieuwe-houder",
    );
    await rm(slot);

    await expect(
      metSyncSlot(map, async () => {
        throw new Error("mis");
      }),
    ).rejects.toThrow("mis");
    await expect(readFile(slot)).rejects.toThrow(/ENOENT/);
  });

  it("neemt een verlaten slot over via hernoemen, en laat geen bestanden achter", async () => {
    await slotVan({ host: "andere-host", pid: 1 }, 6 * 60 * 1000);
    expect((await metSyncSlot(map, klaar)).uitgevoerd).toBe(true);
    expect(await readdir(map)).toEqual([]);
  });
});

describe("haalVerlatenSlotWeg", () => {
  it("haalt het verlaten slot weg als de token klopt", async () => {
    await slotVan({ token: "verlaten" });
    expect(await haalVerlatenSlotWeg(slot, "verlaten")).toBe(true);
    expect(await readdir(map)).toEqual([]);
  });

  it("zet een intussen nieuw slot van een ander terug", async () => {
    // Tussen het oordeel "verlaten" en het weghalen nam een ander het over.
    await slotVan({ host: "andere-host", token: "nieuwe-houder" });
    expect(await haalVerlatenSlotWeg(slot, "verlaten")).toBe(false);
    expect(await readdir(map)).toEqual([syncSlotBestand]);
    expect(JSON.parse(await readFile(slot, "utf8")).token).toBe(
      "nieuwe-houder",
    );
  });

  it("vindt het goed als het slot al weg is", async () => {
    expect(await haalVerlatenSlotWeg(slot, "verlaten")).toBe(true);
  });
});
