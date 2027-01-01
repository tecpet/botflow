import { describe, expect, it } from "bun:test";
import { normalizePetBirthDate } from "./petBirthDate";

describe("normalizePetBirthDate", () => {
  it("converte a data digitada no bot (dd/MM/yyyy)", () => {
    expect(normalizePetBirthDate("10/05/2024")).toBe("2024-05-10");
    expect(normalizePetBirthDate(" 1/5/2024 ")).toBe("2024-05-01");
  });

  it("aceita a data como a API devolve (yyyy-MM-dd ou ISO)", () => {
    expect(normalizePetBirthDate("2024-05-10")).toBe("2024-05-10");
    expect(normalizePetBirthDate("2024-05-10T00:00:00.000Z")).toBe(
      "2024-05-10",
    );
  });

  it("recusa data inexistente ou fora dos formatos", () => {
    for (const raw of [
      "31/02/2024",
      "2024-13-01",
      "10/05",
      "5 meses",
      "2024",
      "",
      null,
      undefined,
      20240510,
    ]) {
      expect(normalizePetBirthDate(raw)).toBeNull();
    }
  });
});
