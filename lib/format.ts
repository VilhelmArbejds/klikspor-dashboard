/** Tekster, der bruges både på serveren og i browseren. */

const PLURAL: Record<string, string> = {
  "POS-ordre": "POS-ordrer", "manuel ordre": "manuelle ordrer", abonnementsordre: "abonnementsordrer",
};

/** "2 POS-ordrer, 1 abonnementsordre" */
export function otherSourcesText(list: { label: string; orders: number }[]): string {
  return list
    .map(({ label, orders }) => `${orders} ${orders === 1 ? label : (PLURAL[label] ?? label.replace(/^ordre /, "ordrer "))}`)
    .join(", ");
}
