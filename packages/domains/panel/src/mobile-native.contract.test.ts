/**
 * The native apps' WeldPanel clients (iOS `WeldCore`, Android `:core`)
 * against the collector's schema. Both clients are tested against
 * `apps/mobile-shared/panel/contract.json`: its cases are what their
 * validators accept and refuse, its batches what they send for a fixed
 * scenario. Here the same file is held against {@link eventBatchSchema}, so
 * a change to the wire format that the apps don't follow fails in this
 * package's tests.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  CUSTOM_EVENT_NAME,
  EVENT_PROPERTY_KEY,
  GROUP_TYPE,
  LIBS,
  MAX_BATCH_BYTES,
  MAX_EVENTS_PER_BATCH,
  MAX_GROUP_KEY,
  MAX_GROUP_OPS_PER_BATCH,
  MAX_PEOPLE_OPS_PER_BATCH,
  MAX_PROPERTIES,
  MAX_STRING,
  PROFILE_PROPERTY_KEY,
  SYSTEM_EVENTS,
  USER_ID,
  eventBatchSchema,
  parseEventBatch,
} from "./wire";

interface Cases {
  valid: string[];
  invalid: string[];
}

interface Contract {
  lib: string;
  libVersion: string;
  limits: Record<string, number>;
  systemEvents: string[];
  cases: Record<
    "eventNames" | "eventKeys" | "profileKeys" | "userIds" | "groupTypes",
    Cases
  >;
  batches: unknown[];
}

const here = path.dirname(fileURLToPath(import.meta.url));
const contract = JSON.parse(
  readFileSync(
    path.resolve(here, "../../../../apps/mobile-shared/panel/contract.json"),
    "utf8",
  ),
) as Contract;

function check(
  name: string,
  cases: Cases,
  accepts: (value: string) => boolean,
) {
  for (const value of cases.valid)
    expect(accepts(value), `${name} accepts ${JSON.stringify(value)}`).toBe(
      true,
    );
  for (const value of cases.invalid)
    expect(accepts(value), `${name} refuses ${JSON.stringify(value)}`).toBe(
      false,
    );
}

describe("native apps contract (apps/mobile-shared/panel/contract.json)", () => {
  it("has the collector limits and names", () => {
    expect(LIBS).toContain(contract.lib);
    expect(contract.libVersion.length).toBeLessThanOrEqual(32);
    expect(contract.limits).toMatchObject({
      maxEventsPerBatch: MAX_EVENTS_PER_BATCH,
      maxBatchBytes: MAX_BATCH_BYTES,
      maxProperties: MAX_PROPERTIES,
      maxString: MAX_STRING,
      maxPeopleOpsPerBatch: MAX_PEOPLE_OPS_PER_BATCH,
      maxGroupOpsPerBatch: MAX_GROUP_OPS_PER_BATCH,
      maxGroupKey: MAX_GROUP_KEY,
    });
    for (const name of contract.systemEvents)
      expect(SYSTEM_EVENTS as readonly string[]).toContain(name);
  });

  it("accepts and refuses what the apps accept and refuse", () => {
    check("event names", contract.cases.eventNames, (name) =>
      CUSTOM_EVENT_NAME.test(name),
    );
    check("event property keys", contract.cases.eventKeys, (key) =>
      EVENT_PROPERTY_KEY.test(key),
    );
    check("profile keys", contract.cases.profileKeys, (key) =>
      PROFILE_PROPERTY_KEY.test(key),
    );
    check("user ids", contract.cases.userIds, (id) => USER_ID.test(id));
    check("group types", contract.cases.groupTypes, (type) =>
      GROUP_TYPE.test(type),
    );
  });

  it("takes every batch the apps send, with nothing dropped", () => {
    expect(contract.batches.length).toBeGreaterThan(0);
    for (const batch of contract.batches) {
      eventBatchSchema.parse(batch);
      expect(parseEventBatch(batch)).toMatchObject({
        ok: true,
        dropped: 0,
        peopleDropped: 0,
        groupsDropped: 0,
      });
      expect(
        new TextEncoder().encode(JSON.stringify(batch)).length,
      ).toBeLessThanOrEqual(MAX_BATCH_BYTES);
    }
  });
});
