type WeightRange = {
  min?: number | string | null;
  max?: number | string | null;
};

export const isOpenEndedRange = (range: WeightRange): boolean =>
  range.max === null ||
  range.max === undefined ||
  Number(range.max) <= Number(range.min);

export const describeWeightRange = (range: WeightRange): string =>
  isOpenEndedRange(range)
    ? `acima de ${range.min} kg`
    : `de ${range.min} a ${range.max} kg`;

export const buildSizeWeightLabel = (range: WeightRange): string =>
  isOpenEndedRange(range)
    ? `Acima de ${range.min} kg`
    : `De ${range.min} a ${range.max} kg`;

export const buildSizeWeightAndNameLabel = (
  range: WeightRange & { name: string },
): string => `${range.name} - ${describeWeightRange(range)}`;
