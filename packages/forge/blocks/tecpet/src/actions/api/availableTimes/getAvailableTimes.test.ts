import { beforeEach, describe, expect, it, mock } from "bun:test";
import * as realSdk from "@tec.pet/tecpet-sdk";

const calls: { bookingGet: unknown[][]; listTimes: unknown[] } = {
  bookingGet: [],
  listTimes: [],
};
let bookingResponse: unknown = null;

class FakeTecpetSDK {
  booking = {
    get: async (...args: unknown[]) => {
      calls.bookingGet.push(args);
      return bookingResponse;
    },
  };
  availableTimes = {
    list: async (body: unknown) => {
      calls.listTimes.push(body);
      return [];
    },
  };
  bookingGuard = { validation: async () => null };
  employee = { getEmployeesByServiceCategory: async () => [] };
}

mock.module("@tec.pet/tecpet-sdk", () => ({
  ...realSdk,
  TecpetSDK: FakeTecpetSDK,
}));

const { GetAvailableTimesHandler } = await import("./getAvailableTimes");

const credentials = { baseUrl: "http://api", apiKey: "key" };

const PET_ID = 1096062;

/** Data no formato da API (DD/MM/YYYY), deslocada em dias a partir de hoje. */
const bookingDate = (offsetDays: number) => {
  const date = new Date();
  date.setDate(date.getDate() + offsetDays);
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()]
    .map((part) => String(part).padStart(2, "0"))
    .join("/");
};

const booking = (status: string, offsetDays: number) => ({
  id: 10428046,
  petId: PET_ID,
  status,
  date: bookingDate(offsetDays),
  start: "10:00",
  stop: "11:00",
  segmentType: "PET_SHOP",
  services: [{ id: 5101, name: "Banho" }],
  combos: [],
});

const makeVariables = () => {
  const values: Record<string, unknown> = {};
  return {
    values,
    set: (items: { id: string; value: unknown }[]) => {
      for (const { id, value } of items) values[id] = value;
    },
  };
};

/** As opções como a "Seleção de horários" entrega, sem o serviço escolhido. */
const rescheduleOptions = (overrides: Record<string, unknown> = {}) => ({
  shopId: 1534,
  petId: PET_ID,
  bookingId: "10428046",
  combosIds: "[]",
  servicesIds: "[5101]",
  employeeIndications: "[]",
  segmentType: "PET_SHOP",
  showOtherDates: "false",
  getAdditionalDays: "0",
  shopSettings: JSON.stringify({ timeZone: "America/Sao_Paulo" }),
  selectedTimeMinAdvanceHours: "0",
  availableTimes: "varHorarios",
  noTimesAvailable: "varSemHorarios",
  noTimesAvailableForTakeAndBring: "varSemHorariosLevaTraz",
  inputAdditionalDays: "varDias",
  rescheduleUnavailable: "varIndisponivel",
  rescheduleUnavailableReason: "varMotivo",
  ...overrides,
});

beforeEach(() => {
  calls.bookingGet = [];
  calls.listTimes = [];
  bookingResponse = null;
});

describe("GetAvailableTimesHandler — remarcação de agendamento que não está mais aberto (TP-6552)", () => {
  it.each([
    ["REMOVED", 7, "CANCELED"],
    ["DONE", -1, "FINISHED"],
    ["IN_SERVICE", 0, "FINISHED"],
    ["SCHEDULED", -1, "PAST"],
  ])("agendamento %s sem serviço escolhido sai como sem horários, com motivo %s", async (status, offsetDays, reason) => {
    bookingResponse = booking(status, offsetDays as number);
    const variables = makeVariables();

    await GetAvailableTimesHandler({
      credentials,
      options: rescheduleOptions(),
      variables,
    });

    expect(calls.listTimes).toEqual([]);
    expect(variables.values.varSemHorarios).toBe(true);
    expect(variables.values.varHorarios).toEqual([]);
    expect(variables.values.varSemHorariosLevaTraz).toBe(false);
    expect(variables.values.varIndisponivel).toBe(true);
    expect(variables.values.varMotivo).toBe(reason);
  });

  it("sem agendamento candidato e sem serviço escolhido não barra a remarcação", async () => {
    const variables = makeVariables();

    await GetAvailableTimesHandler({
      credentials,
      options: rescheduleOptions({ bookingId: "" }),
      variables,
    });

    expect(calls.bookingGet).toEqual([]);
    expect(variables.values.varSemHorarios).toBe(true);
    expect(variables.values.varIndisponivel).toBe(false);
    expect(variables.values.varMotivo).toBe("");
  });

  it("agendamento novo com agendamento antigo na variável busca o serviço escolhido", async () => {
    bookingResponse = booking("REMOVED", 7);
    const variables = makeVariables();

    await GetAvailableTimesHandler({
      credentials,
      options: rescheduleOptions({
        selectedService: JSON.stringify({ id: 777, type: "SERVICE" }),
      }),
      variables,
    });

    expect(calls.listTimes.length).toBeGreaterThan(0);
    expect(calls.listTimes[0]).toMatchObject({ services: [777], combos: [] });
    expect(variables.values.varIndisponivel).toBe(false);
    expect(variables.values.varMotivo).toBe("");
  });

  it("agendamento aberto e futuro segue como remarcação, com os serviços do agendamento", async () => {
    bookingResponse = booking("SCHEDULED", 7);
    const variables = makeVariables();

    await GetAvailableTimesHandler({
      credentials,
      options: rescheduleOptions(),
      variables,
    });

    expect(calls.listTimes.length).toBeGreaterThan(0);
    expect(calls.listTimes[0]).toMatchObject({
      services: [5101],
      bookingId: 10428046,
    });
    expect(variables.values.varIndisponivel).toBe(false);
    expect(variables.values.varMotivo).toBe("");
  });
});
