import type { PaEditPetInput } from "@tec.pet/tecpet-sdk";
import {
  type BillingItemType,
  type GenderType,
  type PaPetResponse,
  TecpetSDK,
} from "@tec.pet/tecpet-sdk";
import { createAction, option } from "@typebot.io/forge";
import { auth } from "../../../auth";
import { baseOptions, tecpetDefaultBaseUrl } from "../../../constants";
import { logHandler } from "../../../helpers/logger";
import { normalizePetBirthDate } from "../../../helpers/petBirthDate";

export const editPet = createAction({
  auth,
  baseOptions,
  name: "Editar um pet",
  options: option.object({
    shopId: option.number.layout({
      label: "Id da loja",
      isRequired: true,
      helperText: "Id da loja",
    }),
    petId: option.number.layout({
      label: "Id do pet",
      isRequired: true,
      helperText: "Id do pet",
    }),
    petHair: option.string.layout({
      label: "Pelo do pet",
      isRequired: true,
      helperText: "Pelo do pet",
    }),
    petSize: option.string.layout({
      label: "Porte do pet",
      isRequired: true,
      helperText: "Porte do cliente",
    }),
    petWeight: option.string.layout({
      label: "Peso do pet",
      isRequired: true,
      helperText: "Nome do pet",
    }),
    petGender: option.string.layout({
      label: "Genero do pet",
      isRequired: true,
      helperText: "Genero do cliente",
    }),
    petBirthDate: option.string.layout({
      label: "Nascimento do pet",
      isRequired: true,
      helperText: "Nascimento do pet",
    }),
    editedPetWeight: option.string.layout({
      label: "Peso do pet editado",
      placeholder: "Selecione",
      inputType: "variableDropdown",
    }),
    editedPetGender: option.string.layout({
      label: "Genero do pet editado",
      placeholder: "Selecione",
      inputType: "variableDropdown",
    }),
    editedPetBirthDate: option.string.layout({
      label: "Nascimento do pet editado",
      placeholder: "Selecione",
      inputType: "variableDropdown",
    }),
    editedPetHair: option.string.layout({
      label: "Pelo do pet editado",
      placeholder: "Selecione",
      inputType: "variableDropdown",
    }),
    editedPetSize: option.string.layout({
      label: "Porte do pet editado",
      placeholder: "Selecione",
      inputType: "variableDropdown",
    }),
  }),
  getSetVariableIds: ({
    editedPetBirthDate,
    editedPetGender,
    editedPetHair,
    editedPetSize,
    editedPetWeight,
  }) => {
    const variables = [];

    if (editedPetBirthDate) variables.push(editedPetBirthDate);
    if (editedPetGender) variables.push(editedPetGender);
    if (editedPetHair) variables.push(editedPetHair);
    if (editedPetSize) variables.push(editedPetSize);
    if (editedPetWeight) variables.push(editedPetWeight);

    return variables;
  },
});
export const EditPetHandler = async ({
  credentials,
  options,
  variables,
}: {
  credentials: Record<string, unknown>;
  options: Record<string, unknown>;
  variables: any;
}) => {
  try {
    const tecpetSdk = new TecpetSDK(
      (credentials.baseUrl as string) ?? tecpetDefaultBaseUrl,
      credentials.apiKey as string,
    );

    const body: PaEditPetInput = {
      weight: Number(options.petWeight),
      genre: options.petGender as GenderType,
      hair: options.petHair as BillingItemType,
      size: options.petSize as BillingItemType,
    };

    logHandler("editPet", { shopId: Number(options.shopId), petId: Number(options.petId), weight: body.weight, genre: body.genre, hair: body.hair, size: body.size, hasBirthDate: Boolean(options.petBirthDate) });

    if (options.petBirthDate) {
      const birthDate = normalizePetBirthDate(options.petBirthDate);
      if (birthDate) {
        body.birthDate = birthDate;
      } else {
        logHandler("editPet", {
          birthDateRejected: true,
          rawBirthDate: String(options.petBirthDate).slice(0, 40),
          reason:
            "data de nascimento fora de dd/MM/yyyy e yyyy-MM-dd ou inexistente; o pet é salvo sem ela",
        });
      }
    }

    logHandler("editPet", { parsedBirthDate: body.birthDate ?? null });

    const editedPet: PaPetResponse = (await tecpetSdk.pet.edit(
      Number(options.petId),
      body,
    )) as PaPetResponse;

    if (editedPet) {
      variables.set([
        { id: options.editedPetWeight as string, value: editedPet.weight },
      ]);
      variables.set([
        { id: options.editedPetGender as string, value: editedPet.genre },
      ]);
      variables.set([
        {
          id: options.editedPetBirthDate as string,
          value: editedPet.birthDate,
        },
      ]);
      variables.set([
        { id: options.editedPetSize as string, value: editedPet.size },
      ]);
      variables.set([
        { id: options.editedPetHair as string, value: editedPet.hair },
      ]);
    }
  } catch (error) {
    console.error(error);
  }
};
