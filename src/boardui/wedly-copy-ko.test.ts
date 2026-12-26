import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { translateBoardUiToKo } from "./wedly-copy-ko-map";
import { formatWedlyCellValue } from "./wedly-format";

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

describe("NO.1100 BoardUI 무료 공용 패키지 한국어화 및 보안 경계", () => {
  it("핵심 UI 영어 문구와 동적 패턴을 한국어로 번역한다", () => {
    expect(translateBoardUiToKo("Last week")).toBe("지난주");
    expect(translateBoardUiToKo("Today")).toBe("오늘");
    expect(translateBoardUiToKo("This month")).toBe("이번 달");
    expect(translateBoardUiToKo("Select date range")).toBe("기간 선택");
    expect(translateBoardUiToKo("Apply")).toBe("적용");
    expect(translateBoardUiToKo("Cancel")).toBe("취소");
    expect(translateBoardUiToKo("Undo edit")).toBe("수정 되돌리기");
    expect(translateBoardUiToKo("7 days selected")).toBe("7일 선택됨");
    expect(translateBoardUiToKo("3 rows selected")).toBe("3줄 선택됨");
    expect(translateBoardUiToKo("Page 2 of 5")).toBe("2 / 5쪽");
  });

  it("빈 값은 「—」로, 금액·비율은 한국어 단위로 표시한다", () => {
    expect(formatWedlyCellValue(null)).toBe("—");
    expect(formatWedlyCellValue("")).toBe("—");
    expect(formatWedlyCellValue(12000000, { type: "currency" })).toBe("12,000,000원");
    expect(formatWedlyCellValue(15.5, { type: "percent" })).toBe("15.5%");
  });

  it("공개 저장소 wedly-ui-shared 안에 BoardUI Pro 출처 파일이나 AI API 서버 라우트가 0건이다 (§7·§10)", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
    const boarduiFiles = walkFiles(path.join(repoRoot, "src/boardui"));
    expect(boarduiFiles.length).toBeGreaterThanOrEqual(150);

    const forbiddenMarker = ["BoardUI Pro", " (Commercial License"].join("");
    for (const file of boarduiFiles) {
      if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
      const content = readFileSync(file, "utf8");
      expect(content, `Pro license header must not exist in public repo: ${file}`).not.toContain(
        forbiddenMarker,
      );
    }
    // agent-runtime server API route must not exist in public shared package
    expect(() => statSync(path.join(repoRoot, "app/api/chat/route.ts"))).toThrow();
  });
});
