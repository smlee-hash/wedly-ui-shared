import { describe, expect, it } from "vitest";
import { isCheckedValue } from "./checkbox-value";

// 체크 칸의 저장값은 true/false 와 글자 "true"/"false" 가 섞여 있다(노션 43d7b6a9).
// 표와 상세창이 이 함수 하나로 판정해야 같은 값이 같은 모양으로 보인다.
describe("isCheckedValue — 체크 칸 저장값 판정", () => {
  it("true 와 글자 \"true\" 만 체크다", () => {
    expect(isCheckedValue(true)).toBe(true);
    expect(isCheckedValue("true")).toBe(true);
  });

  it("글자 \"false\"·빈칸·그 밖의 값은 모두 해제다", () => {
    for (const v of [false, "false", "", null, undefined, 0, 1, "완료", "O"]) {
      expect(isCheckedValue(v)).toBe(false);
    }
  });
});
