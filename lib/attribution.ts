import { CHANNELS, type Channel } from "./channels";

export const MODELS = {
  last: { name: "Sidste klik", desc: "Hele ordren går til den sidste kilde før købet, også hvis den var et direkte besøg." },
  last_non_direct: { name: "Sidste ikke-direkte klik", desc: "Hele ordren går til den sidste kilde, der ikke var et direkte besøg." },
  first: { name: "Første klik", desc: "Hele ordren går til kanalen, der bragte kunden ind første gang i perioden." },
  linear: { name: "Lineær", desc: "Ordren deles ligeligt mellem kanalerne i rejsen." },
  position: { name: "Starter + lukker", desc: "40 % til første og 40 % til sidste kanal. Resten deles mellem dem imellem." },
} as const;
export type ModelId = keyof typeof MODELS;
export const MODEL_IDS = Object.keys(MODELS) as ModelId[];

export interface JourneyTouch {
  channel: Channel;
  at: Date;
  /** Kommer fra Shopifys ordredata (første besøg), ikke fra Klikspors pixel. */
  via?: "shopify";
  /** Sessionen startede inde på shoppen (fx samtykke givet på side 2); den egentlige kilde er ukendt for pixelen. */
  internal?: boolean;
}

export interface Credit {
  channel: Channel;
  weight: number;
}

/**
 * Rejsen for én ordre: kilder inden for vinduet før ordren, ældste først.
 * Gentagelser af samme kanal i træk slås sammen (fem direkte besøg i træk tæller som ét skridt).
 */
export function buildJourney(touches: JourneyTouch[], orderAt: Date, lookbackDays: number): JourneyTouch[] {
  const from = orderAt.getTime() - lookbackDays * 86_400_000;
  const inWindow = touches
    .filter((t) => t.at.getTime() <= orderAt.getTime() && t.at.getTime() >= from)
    .sort((a, b) => a.at.getTime() - b.at.getTime());
  const out: JourneyTouch[] = [];
  for (const t of inWindow) if (out.at(-1)?.channel.id !== t.channel.id) out.push(t);
  return out;
}

/**
 * Fordeler én ordre på kanaler. Vægtene summer altid til 1.
 * linked=false: ordren kunne ikke kobles til et besøg → 100 % Ukendt i alle modeller.
 * Koblet, men ingen kilde i vinduet → 100 % Direkte.
 */
export function attribute(journey: JourneyTouch[], model: ModelId, linked: boolean): Credit[] {
  if (!linked) return [{ channel: CHANNELS.unknown, weight: 1 }];
  if (journey.length === 0) return [{ channel: CHANNELS.direct, weight: 1 }];

  let steps = journey;
  if (model === "last_non_direct") {
    const nonDirect = journey.filter((t) => t.channel.id !== "direct");
    steps = nonDirect.length ? nonDirect : journey;
  }
  const n = steps.length;
  const w = new Array<number>(n).fill(0);
  switch (model) {
    case "last":
    case "last_non_direct":
      w[n - 1] = 1;
      break;
    case "first":
      w[0] = 1;
      break;
    case "linear":
      w.fill(1 / n);
      break;
    case "position":
      if (n === 1) w[0] = 1;
      else if (n === 2) w[0] = w[1] = 0.5;
      else {
        w[0] = 0.4;
        w[n - 1] = 0.4;
        for (let i = 1; i < n - 1; i++) w[i] = 0.2 / (n - 2);
      }
      break;
  }
  const acc = new Map<string, Credit>();
  steps.forEach((t, i) => {
    if (!w[i]) return;
    const c = acc.get(t.channel.id);
    if (c) c.weight += w[i];
    else acc.set(t.channel.id, { channel: t.channel, weight: w[i] });
  });
  return [...acc.values()];
}

/** Dage fra første kilde i rejsen til købet (0 = samme dag). */
export function daysToPurchase(journey: JourneyTouch[], orderAt: Date): number | null {
  if (!journey.length) return null;
  return Math.max(0, Math.floor((orderAt.getTime() - journey[0].at.getTime()) / 86_400_000));
}
