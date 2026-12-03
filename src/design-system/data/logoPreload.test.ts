import { afterEach, describe, expect, it, vi } from "vitest";
import { preloadTopLogos } from "./logoPreload";

describe("preloadTopLogos", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("requests the first N logo URLs once per chain", () => {
    const created: string[] = [];
    vi.stubGlobal("Image", class { set src(v: string) { created.push(v); } });
    preloadTopLogos(42161, 3);
    preloadTopLogos(42161, 3);
    expect(created).toHaveLength(3);
  });
});
