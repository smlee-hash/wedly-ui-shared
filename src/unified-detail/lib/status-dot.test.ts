import { describe, expect, it } from "vitest";
import { dotStatusOf, getStatusDotClass } from "./status-dot";

// 42c7 이아영 12/15 — 분야 탭 점은 그 분야 계약·정산·환불 차수에 값이 있을 때만 색. 서버가 dotStatus 로 알려 준다.
describe("dotStatusOf — 점 색 글자", () => {
  it("서버가 dotStatus: null 을 보내면 진행상태가 「계약완료」여도 회색", () => {
    const row = { status: "계약완료(정책), 환급금X", dotStatus: null };
    expect(dotStatusOf(row)).toBeNull();
    expect(getStatusDotClass(dotStatusOf(row))).toBe("bg-wedly-bd");
  });

  it("서버가 dotStatus 글자를 보내면 그 글자로 칠한다(진행상태가 비어 있어도)", () => {
    const row = { status: "", dotStatus: "계약 진행" };
    expect(dotStatusOf(row)).toBe("계약 진행");
    expect(getStatusDotClass(dotStatusOf(row))).toBe("bg-wedly-accent");
  });

  it("dotStatus 칸이 없으면(옛 서버) 지금처럼 진행상태로 칠한다", () => {
    const row = { status: "계약완료" };
    expect(dotStatusOf(row)).toBe("계약완료");
    expect(getStatusDotClass(dotStatusOf(row))).toBe("bg-wedly-green");
  });
});
