import { describe, expect, it, mock } from "bun:test";

const sizeItems = [
  { name: "Micro", tag: "MICRO", min: 0, max: 3 },
  { name: "Pequeno", tag: "SMALL", min: 3, max: 10 },
  { name: "Médio", tag: "MEDIUM", min: 10, max: 25 },
  { name: "Grande", tag: "BIG", min: 25, max: 40 },
  { name: "Gigante", tag: "SUPERBIG", min: 40, max: 5 },
];
let currentSizeItems: Record<string, unknown>[] = sizeItems;

mock.module("@tec.pet/tecpet-sdk", () => ({
  TecpetSDK: class {
    billingMethod = {
      list: async () => [
        { tag: "SIZE", billingItems: currentSizeItems },
        { tag: "HAIR", billingItems: [{ name: "Curto", tag: "SHORT" }] },
      ],
    };
  },
}));

const { GetBillingMethodsHandler } = await import("./getBillingMethods");

const runWith = async (
  displayMode: string,
  items: Record<string, unknown>[] = sizeItems,
) => {
  currentSizeItems = items;
  const values: Record<string, unknown> = {};
  await GetBillingMethodsHandler({
    credentials: { baseUrl: "http://localhost", apiKey: "key" },
    options: {
      shopId: 3280,
      segmentType: "BATH_AND_GROOMING",
      displayMode,
      sizes: "sizes",
      sizesNames: "sizesNames",
      sizesTags: "sizesTags",
      hairs: "hairs",
      hairsNames: "hairsNames",
      hairsTags: "hairsTags",
    },
    variables: {
      set: (entries: { id: string; value: unknown }[]) => {
        for (const entry of entries) values[entry.id] = entry.value;
      },
    },
  });
  return values;
};

describe("GetBillingMethodsHandler size labels", () => {
  it("shows the open ended giant range as above min with name", async () => {
    const values = await runWith("SIZE_WEIGHT_AND_NAME");
    expect(values.sizesNames).toEqual([
      "Micro - de 0 a 3 kg",
      "Pequeno - de 3 a 10 kg",
      "Médio - de 10 a 25 kg",
      "Grande - de 25 a 40 kg",
      "Gigante - acima de 40 kg",
    ]);
    expect(values.sizesTags).toEqual([
      "MICRO",
      "SMALL",
      "MEDIUM",
      "BIG",
      "SUPERBIG",
    ]);
  });

  it("shows the open ended giant range as above min without name", async () => {
    const values = await runWith("SIZE_WEIGHT");
    expect((values.sizesNames as string[]).at(-1)).toBe("Acima de 40 kg");
    expect((values.sizesNames as string[])[0]).toBe("De 0 a 3 kg");
  });

  it("shows a null max range from trial shops as above min", async () => {
    const values = await runWith("SIZE_WEIGHT_AND_NAME", [
      { name: "Grande", tag: "BIG", min: 25, max: 45 },
      { name: "Gigante", tag: "SUPERBIG", min: 45, max: null },
    ]);
    expect(values.sizesNames).toEqual([
      "Grande - de 25 a 45 kg",
      "Gigante - acima de 45 kg",
    ]);
  });

  it("uses the label with name when display mode is missing", async () => {
    const values = await runWith("");
    expect((values.sizesNames as string[]).at(-1)).toBe(
      "Gigante - acima de 40 kg",
    );
  });

  it("keeps size names only mode unchanged", async () => {
    const values = await runWith("SIZE_NAME");
    expect((values.sizesNames as string[]).at(-1)).toBe("Gigante");
  });
});
