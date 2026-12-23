import { beforeEach, describe, expect, it, mock } from "bun:test";
import * as realSdk from "@tec.pet/tecpet-sdk";

const calls: { edit: unknown[][] } = { edit: [] };
let editResponse: unknown = null;

class FakeTecpetSDK {
  pet = {
    edit: async (...args: unknown[]) => {
      calls.edit.push(args);
      return editResponse;
    },
  };
}

mock.module("@tec.pet/tecpet-sdk", () => ({
  ...realSdk,
  TecpetSDK: FakeTecpetSDK,
}));

const { EditPetHandler } = await import("./editPet");

const credentials = { baseUrl: "http://api", apiKey: "key" };

const makeVariables = () => {
  const values: Record<string, unknown> = {};
  return {
    values,
    set: (items: { id: string; value: unknown }[]) => {
      for (const { id, value } of items) values[id] = value;
    },
  };
};

const baseOptions = {
  shopId: 3807,
  petId: 2574519,
  petWeight: "",
  petGender: "FEMALE",
  petHair: "SHORT",
  petSize: "SMALL",
  editedPetWeight: "varPeso",
  editedPetGender: "varSexo",
  editedPetBirthDate: "varNascimento",
  editedPetHair: "varPelo",
  editedPetSize: "varPorte",
};

beforeEach(() => {
  calls.edit = [];
  editResponse = null;
});

describe("EditPetHandler", () => {
  it("salva o pet quando a data de nascimento chega no formato da API", async () => {
    editResponse = {
      weight: null,
      genre: "FEMALE",
      birthDate: "2024-05-10",
      size: "SMALL",
      hair: "SHORT",
    };
    const variables = makeVariables();

    await EditPetHandler({
      credentials,
      options: { ...baseOptions, petBirthDate: "2024-05-10" },
      variables,
    });

    expect(calls.edit).toHaveLength(1);
    expect(calls.edit[0][0]).toBe(2574519);
    expect(calls.edit[0][1]).toMatchObject({
      genre: "FEMALE",
      hair: "SHORT",
      size: "SMALL",
      birthDate: "2024-05-10",
    });
    expect(variables.values.varSexo).toBe("FEMALE");
    expect(variables.values.varNascimento).toBe("2024-05-10");
  });

  it("converte a data digitada no bot", async () => {
    await EditPetHandler({
      credentials,
      options: { ...baseOptions, petBirthDate: "10/05/2024" },
      variables: makeVariables(),
    });

    expect(calls.edit[0][1]).toMatchObject({ birthDate: "2024-05-10" });
  });

  it("salva o resto do pet quando a data de nascimento não serve", async () => {
    await EditPetHandler({
      credentials,
      options: { ...baseOptions, petBirthDate: "5 meses" },
      variables: makeVariables(),
    });

    expect(calls.edit).toHaveLength(1);
    expect(calls.edit[0][1]).toMatchObject({
      genre: "FEMALE",
      hair: "SHORT",
      size: "SMALL",
    });
    expect(calls.edit[0][1]).not.toHaveProperty("birthDate");
  });
});
