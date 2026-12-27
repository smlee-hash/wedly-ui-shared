import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { translateBoardUiToKo } from "./wedly-copy-ko-map";
import { formatWedlyCellValue } from "./wedly-format";
import { parseGridClipboard, parseGridValue, serializeGridRows } from "./components/application/data-grid/data-grid-utils";

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walkFiles(full, acc);
    else acc.push(full);
  }
  return acc;
}

function resolvePackageExport(
  exportsMap: Record<string, string | { default?: string; types?: string }>,
  subpath: string,
): string | null {
  const exact = exportsMap[subpath];
  if (exact) return typeof exact === "string" ? exact : (exact.default ?? exact.types ?? null);
  for (const [pattern, target] of Object.entries(exportsMap)) {
    if (!pattern.includes("*")) continue;
    const [prefix, suffix] = pattern.split("*");
    if (subpath.startsWith(prefix) && subpath.endsWith(suffix)) {
      const matched = subpath.slice(prefix.length, subpath.length - suffix.length);
      const raw = typeof target === "string" ? target : (target.default ?? target.types ?? "");
      return raw.replace("*", matched);
    }
  }
  return null;
}

describe("NO.1100 BoardUI 무료 공용 패키지 한국어화 · 배럴 · exports · 보안 경계", () => {
  it("핵심 UI 영어 문구와 동적 패턴을 한국어로 번역하고 Object.prototype 키에 안전하다", () => {
    expect(translateBoardUiToKo("Last week")).toBe("지난주");
    expect(translateBoardUiToKo("Today")).toBe("오늘");
    expect(translateBoardUiToKo("This month")).toBe("이번 달");
    expect(translateBoardUiToKo("Select date range")).toBe("기간 선택");
    expect(translateBoardUiToKo("Apply")).toBe("적용");
    expect(translateBoardUiToKo("Cancel")).toBe("취소");
    expect(translateBoardUiToKo("Undo edit")).toBe("수정 되돌리기");
    expect(translateBoardUiToKo("7 days selected")).toBe("7일 선택됨");
    expect(translateBoardUiToKo("3 rows selected")).toBe("3줄 선택됨");
    expect(translateBoardUiToKo("1,234 rows")).toBe("1,234줄");
    expect(translateBoardUiToKo("Page 2 of 5")).toBe("2 / 5쪽");

    // Object.prototype key safety
    expect(translateBoardUiToKo("valueOf")).toBe("valueOf");
    expect(translateBoardUiToKo("toString")).toBe("toString");
    expect(translateBoardUiToKo("hasOwnProperty")).toBe("hasOwnProperty");
    expect(translateBoardUiToKo("constructor")).toBe("constructor");
  });

  it("빈 값은 「—」로, 금액·비율은 한국어 단위로 표시한다", () => {
    expect(formatWedlyCellValue(null)).toBe("—");
    expect(formatWedlyCellValue("")).toBe("—");
    expect(formatWedlyCellValue(12000000, { type: "currency" })).toBe("12,000,000원");
    expect(formatWedlyCellValue(15.5, { type: "percent" })).toBe("15.5%");
  });

  it("src/boardui/index.ts 배럴이 가리키는 모든 파일과 export 심볼이 실제로 존재한다", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
    const boarduiRoot = path.join(repoRoot, "src/boardui");
    const indexSrc = readFileSync(path.join(boarduiRoot, "index.ts"), "utf8");
    const reExportRe = /export\s*\{([^}]+)\}\s*from\s*["'](\.[^"']+)["']/g;

    let count = 0;
    for (const match of indexSrc.matchAll(reExportRe)) {
      count += 1;
      const namesRaw = match[1];
      const rel = match[2];
      const targetTs = path.resolve(boarduiRoot, `${rel}.ts`);
      const targetTsx = path.resolve(boarduiRoot, `${rel}.tsx`);
      const targetFile = existsSync(targetTs) ? targetTs : existsSync(targetTsx) ? targetTsx : null;
      expect(Boolean(targetFile), `Barrel target missing: ${rel}`).toBe(true);

      const targetContent = readFileSync(targetFile!, "utf8");
      const names = namesRaw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => s.replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim());

      for (const name of names) {
        const exported = new RegExp(
          `export\\s+(?:function|const|class|interface|type|enum)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
        ).test(targetContent);
        expect(exported, `Export "${name}" not found in ${rel}`).toBe(true);
      }
    }
    expect(count).toBeGreaterThanOrEqual(15);
  });

  it("src/boardui 내 모든 @wedly/ui-shared/... 내부 import가 package.json exports로 실제 파일에 해석된다", () => {
    const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
    const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
    const boarduiFiles = walkFiles(path.join(repoRoot, "src/boardui")).filter(
      (f) => f.endsWith(".ts") || f.endsWith(".tsx"),
    );

    let checked = 0;
    for (const file of boarduiFiles) {
      const content = readFileSync(file, "utf8");
      for (const m of content.matchAll(/import\s+(?:type\s+)?\{([^}]+)\}\s+from\s+["'](@wedly\/ui-shared\/[^"']+)["']/g)) {
        checked += 1;
        const namesRaw = m[1];
        const spec = m[2];
        const subpath = `./${spec.slice("@wedly/ui-shared/".length)}`;
        const resolvedRel = resolvePackageExport(pkg.exports, subpath);
        expect(typeof resolvedRel, `Missing package.json export for ${spec} (from ${file})`).toBe("string");
        const fullTarget = path.resolve(repoRoot, resolvedRel!);
        expect(existsSync(fullTarget), `Resolved export target does not exist: ${resolvedRel} for ${spec}`).toBe(true);

        const targetContent = readFileSync(fullTarget, "utf8");
        const names = namesRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => s.replace(/^type\s+/, "").split(/\s+as\s+/)[0].trim());
        for (const name of names) {
          const exported = new RegExp(
            `export\\s+(?:declare\\s+)?(?:async\\s+)?(?:function|const|let|class|interface|type|enum)\\s+${name}\\b|export\\s*\\{[^}]*\\b(?:as\\s+)?${name}\\b`,
          ).test(targetContent);
          expect(exported, `Named import "${name}" is not exported by ${resolvedRel} (imported from ${file})`).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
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
    expect(() => statSync(path.join(repoRoot, "app/api/chat/route.ts"))).toThrow();
  });

  it("DataGrid 클립보드 TSV 원문 보존 · CSV 엑셀 수식 방어 · null 입력 방어가 안전하게 동작한다 (2차 보강)", () => {
    // 내부 TSV 복사-붙여넣기는 선행 아포스트로피 원문까지 100% 보존한다.
    const tsv = serializeGridRows([["'- 비고", "=SUM(A1:A2)", "가람정밀"]], "\t");
    expect(parseGridClipboard(tsv)).toEqual([["'- 비고", "=SUM(A1:A2)", "가람정밀"]]);

    // CSV 내보내기는 엑셀 수식 실행 방지를 위해 선행 '를 붙인다.
    const csv = serializeGridRows([["=SUM(A1:A2)", "+82-10-0000-0000", "가람정밀"]], ",");
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'+82-10-0000-0000");

    expect(parseGridValue(null, { type: "text" })).toBe("");
    expect(parseGridValue(undefined, { type: "text" })).toBe("");
    expect(() => parseGridValue(null, { type: "number" })).toThrow("올바른 숫자를 입력해 주세요.");
  });
});
