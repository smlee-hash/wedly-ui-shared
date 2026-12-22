import { describe, expect, it } from "vitest";
import { formatBasicLogValue } from "./basic-log-value";

describe("formatBasicLogValue — 기본정보 변경 내역 값 표시", () => {
  it("체크박스 칸은 true/false 글자 대신 체크/해제로 보인다 (노션 43d7b6a9)", () => {
    expect([true, "true"].map((v) => formatBasicLogValue(v, true))).toEqual(["체크", "체크"]);
    expect([false, "false"].map((v) => formatBasicLogValue(v, true))).toEqual(["해제", "해제"]);
    expect([null, undefined, ""].map((v) => formatBasicLogValue(v, true))).toEqual(["(빈값)", "(빈값)", "(빈값)"]);
  });

  it("그 밖의 칸은 저장값을 그대로 보인다", () => {
    expect(formatBasicLogValue("false", false)).toBe("false");
    expect(formatBasicLogValue(120, false)).toBe("120");
    expect(formatBasicLogValue({ a: 1 }, false)).toBe('{"a":1}');
  });
});
