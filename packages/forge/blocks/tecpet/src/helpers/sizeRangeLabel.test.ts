import { describe, expect, it } from "bun:test";
import {
  buildSizeWeightAndNameLabel,
  buildSizeWeightLabel,
  isOpenEndedRange,
} from "./sizeRangeLabel";

describe("sizeRangeLabel", () => {
  it("keeps a normal range as from min to max", () => {
    const range = { name: "Grande", min: 25, max: 40 };
    expect(buildSizeWeightAndNameLabel(range)).toBe("Grande - de 25 a 40 kg");
    expect(buildSizeWeightLabel(range)).toBe("De 25 a 40 kg");
  });

  it("keeps a range starting at zero unchanged", () => {
    const range = { name: "Micro", min: 0, max: 3 };
    expect(buildSizeWeightAndNameLabel(range)).toBe("Micro - de 0 a 3 kg");
    expect(buildSizeWeightLabel(range)).toBe("De 0 a 3 kg");
  });

  it("shows a range with null max as above min", () => {
    const range = { name: "Gigante", min: 45, max: null };
    expect(buildSizeWeightAndNameLabel(range)).toBe("Gigante - acima de 45 kg");
    expect(buildSizeWeightLabel(range)).toBe("Acima de 45 kg");
  });

  it("shows a range with max below min as above min", () => {
    const range = { name: "Gigante", min: 40, max: 5 };
    expect(buildSizeWeightAndNameLabel(range)).toBe("Gigante - acima de 40 kg");
    expect(buildSizeWeightLabel(range)).toBe("Acima de 40 kg");
  });

  it("treats max equal to min as open ended, like the AI", () => {
    expect(isOpenEndedRange({ min: 40, max: 40 })).toBe(true);
  });

  it("keeps the untouched seed ranges as they are", () => {
    expect(
      [
        { name: "Micro", min: 0, max: 1 },
        { name: "Gigante", min: 4, max: 5 },
      ].map(buildSizeWeightAndNameLabel),
    ).toEqual(["Micro - de 0 a 1 kg", "Gigante - de 4 a 5 kg"]);
  });
});
