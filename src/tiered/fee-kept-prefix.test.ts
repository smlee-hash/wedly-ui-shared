import { describe, expect, it } from "vitest";
import { parseTiers, TIER_FEE_KEPT_PREFIX, TIER_FEE_STAMP_PREFIX, type FieldDef } from "./index";

describe("parseTiers — 기존 값 유지 사유(_fsk_*) 보존", () => {
  const fields: FieldDef[] = [
    { key: "계약금", label: "계약금", type: "number" },
    { key: "수수료", label: "수수료", type: "formula" },
  ];

  it("정의가 있을 때와 없을 때 모두 비어 있지 않은 글자 _fsk_* 기록을 보존한다", () => {
    const raw = JSON.stringify([
      {
        id: "t1",
        label: "1차",
        계약금: 1_000_000,
        수수료: 200_000,
        [`${TIER_FEE_STAMP_PREFIX}수수료`]: "2026-12-03T00:00:00.000Z",
        [`${TIER_FEE_KEPT_PREFIX}수수료`]: "정산 기준 확인 필요",
        [`${TIER_FEE_KEPT_PREFIX}빈값`]: "",
        [`${TIER_FEE_KEPT_PREFIX}숫자`]: 123,
      },
    ]);

    const parsed = parseTiers(raw, fields);
    expect(parsed).toHaveLength(1);
    expect(parsed[0][`${TIER_FEE_KEPT_PREFIX}수수료`]).toBe("정산 기준 확인 필요");
    expect(parsed[0]).not.toHaveProperty(`${TIER_FEE_KEPT_PREFIX}빈값`);
    expect(parsed[0]).not.toHaveProperty(`${TIER_FEE_KEPT_PREFIX}숫자`);

    const parsedWithoutDefs = parseTiers(raw, []);
    expect(parsedWithoutDefs[0][`${TIER_FEE_KEPT_PREFIX}수수료`]).toBe("정산 기준 확인 필요");
    expect(parsedWithoutDefs[0]["수수료"]).toBe(200_000);
  });
});
