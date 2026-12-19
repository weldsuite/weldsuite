import { describe, expect, it } from "vitest";
import {
  counters,
  daysBetween,
  filterClients,
  nextBillingDate,
  sortClients,
  startOfMonth,
} from "./billing";
import { toClient, splitName, type Client } from "./fields";

function client(
  id: string,
  name: string,
  custom: Record<string, unknown> = {},
  extra: Partial<Client> = {},
): Client {
  return {
    ...toClient({ id, displayName: name, customFields: custom }),
    ...extra,
  };
}

describe("billing days", () => {
  it("moves to the coming 1st or 15th", () => {
    expect(nextBillingDate("2026-12-01")).toBe("2026-12-01");
    expect(nextBillingDate("2026-12-02")).toBe("2026-12-15");
    expect(nextBillingDate("2026-12-15")).toBe("2026-12-15");
    expect(nextBillingDate("2026-12-19")).toBe("2027-01-01");
  });

  it("counts days and finds the month start", () => {
    expect(daysBetween("2026-12-15", "2026-12-19")).toBe(4);
    expect(daysBetween("2026-12-19", "2026-12-15")).toBe(-4);
    expect(startOfMonth("2026-12-19")).toBe("2026-12-01");
  });
});

describe("clients", () => {
  const ana = client("1", "Ana Ruiz", {
    payment_status: "Unpaid",
    plan: "Monthly",
    limitations: ["Knee"],
    last_paid_on: "2026-11-01",
    last_paid_amount: 50,
  });
  const ben = client("2", "Ben Cole", {
    payment_status: "paid",
    plan: "Online",
    last_paid_on: "2026-12-02T00:00:00.000Z",
    last_paid_amount: "80",
  });
  const cy = client(
    "3",
    "Cy Park",
    { payment_status: "Cancelled" },
    { phone: "+1 (555) 010-2030" },
  );

  it("reads custom fields loosely", () => {
    expect(ben.paymentStatus).toBe("Paid");
    expect(ben.lastPaidOn).toBe("2026-12-02");
    expect(ben.lastPaidAmount).toBe(80);
    expect(ana.limitations).toEqual(["Knee"]);
  });

  it("counts active, unpaid and this month", () => {
    expect(counters([ana, ben, cy], "2026-12-19")).toEqual({
      active: 2,
      unpaid: 1,
      collectedThisMonth: 80,
    });
  });

  it("puts unpaid clients first by default", () => {
    expect(sortClients([ben, cy, ana], "default").map((c) => c.id)).toEqual([
      "1",
      "2",
      "3",
    ]);
    expect(sortClients([ana, ben, cy], "lastPaid").map((c) => c.id)).toEqual([
      "2",
      "1",
      "3",
    ]);
  });

  it("searches name, email and phone, and filters", () => {
    expect(
      filterClients([ana, ben, cy], { search: "ben" }).map((c) => c.id),
    ).toEqual(["2"]);
    expect(
      filterClients([ana, ben, cy], { search: "010-20" }).map((c) => c.id),
    ).toEqual(["3"]);
    expect(
      filterClients([ana, ben, cy], { limitation: "Knee" }).map((c) => c.id),
    ).toEqual(["1"]);
    expect(
      filterClients([ana, ben, cy], { status: "Unpaid", plan: "Monthly" }).map(
        (c) => c.id,
      ),
    ).toEqual(["1"]);
  });

  it("splits a typed name", () => {
    expect(splitName("Mary Ann Smith")).toEqual({
      firstName: "Mary Ann",
      lastName: "Smith",
    });
    expect(splitName("Cher")).toEqual({ firstName: "Cher", lastName: "" });
  });
});
