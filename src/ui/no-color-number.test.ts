import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// 2026-12-28 NO.1100: 부품 20곳이 토큰의 대체값을 색 번호(#fff…)로 적어, 화면에 색 번호가 나오면 막는
// 정책 매칭 시험이 ERP 배포 빌드에서 실패할 뻔했다. 대체값은 색 이름(white)으로 적는다.
const UI_DIR = path.join(__dirname);

// 알림 상자의 어두운 판은 밝은 화면에서도 검정이라 토큰이 없다. ERP 의 어두운 화면 규칙이 이 색을 찾아 쓴다.
const ALLOWED: Record<string, string[]> = { "Toast.tsx": ["#171717"] };

function colorNumbers(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");
  return code.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
}

describe("공용 부품은 색 번호를 직접 적지 않는다", () => {
  const files = readdirSync(UI_DIR).filter((name) => name.endsWith(".tsx") && !name.includes(".test."));

  it("검사할 부품 파일을 실제로 찾는다", () => {
    expect(files.length).toBeGreaterThan(30);
    expect(files).toContain("SegmentedControl.tsx");
  });

  it.each(files)("%s", (name) => {
    const found = colorNumbers(readFileSync(path.join(UI_DIR, name), "utf8"));
    expect(found.filter((color) => !(ALLOWED[name] ?? []).includes(color))).toEqual([]);
  });

  it("색 번호로 적은 대체값은 잡고 색 이름과 설명 글은 지나간다", () => {
    expect(colorNumbers('"bg-[var(--x,#ffffff)]"')).toEqual(["#ffffff"]);
    expect(colorNumbers('"bg-[var(--x,white)]" // 옛 값 #ffffff')).toEqual([]);
    expect(colorNumbers('/* 주 파랑 #006AFF */ "bg-wedly-accent"')).toEqual([]);
  });
});
