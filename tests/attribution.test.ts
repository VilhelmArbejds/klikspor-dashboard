import { describe, expect, it } from "vitest";
import { attribute, buildJourney, daysToPurchase, MODEL_IDS, type JourneyTouch } from "@/lib/attribution";
import { CHANNELS } from "@/lib/channels";

const D = (d: string) => new Date(d + "T12:00:00Z");
const t = (id: keyof typeof CHANNELS, d: string): JourneyTouch => ({ channel: CHANNELS[id], at: D(d) });
const order = D("2026-12-20");
const sum = (c: { weight: number }[]) => c.reduce((s, x) => s + x.weight, 0);

describe("attribution", () => {
  const touches = [t("meta_ads", "2026-12-01"), t("direct", "2026-12-05"), t("direct", "2026-12-06"), t("organic_search", "2026-12-10"), t("email", "2026-12-19"), t("direct", "2026-12-20")];
  const j = buildJourney(touches, order, 30);

  it("slår gentagelser sammen og respekterer vinduet", () => {
    expect(j.map((x) => x.channel.id)).toEqual(["meta_ads", "direct", "organic_search", "email", "direct"]);
    expect(buildJourney(touches, order, 12).map((x) => x.channel.id)).toEqual(["organic_search", "email", "direct"]);
    expect(buildJourney([t("google_ads", "2026-12-21")], order, 30)).toEqual([]);
  });

  it("invariant: hver model summer til 1", () => {
    for (const m of MODEL_IDS) {
      expect(sum(attribute(j, m, true))).toBeCloseTo(1, 10);
      expect(sum(attribute([], m, true))).toBeCloseTo(1, 10);
      expect(sum(attribute(j, m, false))).toBeCloseTo(1, 10);
      expect(sum(attribute(j.slice(0, 2), m, true))).toBeCloseTo(1, 10);
    }
  });

  it("modellerne giver de forventede kanaler", () => {
    expect(attribute(j, "last", true)).toEqual([{ channel: CHANNELS.direct, weight: 1 }]);
    expect(attribute(j, "last_non_direct", true)[0].channel.id).toBe("email");
    expect(attribute(j, "first", true)[0].channel.id).toBe("meta_ads");
    const lin = Object.fromEntries(attribute(j, "linear", true).map((c) => [c.channel.id, c.weight]));
    expect(lin.direct).toBeCloseTo(0.4);
    expect(lin.meta_ads).toBeCloseTo(0.2);
    const pos = Object.fromEntries(attribute(j, "position", true).map((c) => [c.channel.id, c.weight]));
    expect(pos.meta_ads).toBeCloseTo(0.4);
    expect(pos.direct).toBeCloseTo(0.4 + 0.2 / 3);
  });

  it("ukoblet ordre er Ukendt, koblet uden kilde er Direkte", () => {
    for (const m of MODEL_IDS) {
      expect(attribute(j, m, false)[0].channel.id).toBe("unknown");
      expect(attribute([], m, true)[0].channel.id).toBe("direct");
    }
  });

  it("kun direkte besøg: sidste ikke-direkte falder tilbage til direkte", () => {
    expect(attribute([t("direct", "2026-12-19")], "last_non_direct", true)[0].channel.id).toBe("direct");
  });

  it("dage fra første kilde", () => {
    expect(daysToPurchase(j, order)).toBe(19);
    expect(daysToPurchase([], order)).toBeNull();
  });
});
