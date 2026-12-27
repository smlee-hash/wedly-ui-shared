import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createFrozenBaseline, designRulesForFile, englishCopySuggestion, evaluateFrozenGate, inspectDesignSource, suggestReplacementToken,
} from "./static-checks.mjs";
import { checkKitSources } from "./kit-source-gate.mjs";
import { assertDesignGate, runDesignGate } from "./static-gate.mjs";

const rulesOf = (source: string, options = {}) => inspectDesignSource(source, { file: "src/a.tsx", ...options }).map((finding) => finding.rule);

describe("화면 정적 검사", () => {
  it("원색·색 번호·원색 변수를 잡고 대체 값을 알려 준다", () => {
    expect(rulesOf('<div className="bg-red-500 hover:text-gray-700" />')).toEqual(["raw-tailwind-color", "raw-tailwind-color"]);
    for (const name of ["bg-red-500/[0.5]", "bg-red-500!", "shadow-red-500/20", "ring-offset-gray-100", "placeholder-gray-400"]) {
      expect(rulesOf(`<div className="${name}" />`), name).toEqual(["raw-tailwind-color"]);
    }
    expect(rulesOf('<div className="bg-[#ff0000]" />')).toEqual(["raw-hex-color"]);
    expect(rulesOf('<div style={{ color: "#123456" }} />')).toEqual(["raw-hex-color"]);
    expect(rulesOf('<div style={{ color: "var(--color-w-blue-500)" }} />')).toEqual(["primitive-color-direct-use"]);
    expect(rulesOf('<div className="bg-status-negative text-text-primary" />')).toEqual([]);
    expect(suggestReplacementToken("bg-red-500")).toContain("status-negative");
  });

  it("영어 기본 문구는 잡고 제품 이름·코드 글자·한국어는 넘긴다", () => {
    expect(rulesOf("<span>Last week</span>")).toEqual(["english-default-copy"]);
    expect(rulesOf('<input placeholder="Search for a customer" />')).toEqual(["english-default-copy"]);
    expect(rulesOf('<p>{open ? "No results found" : "결과"}</p>')).toEqual(["english-default-copy"]);
    expect(rulesOf("<span>Google Drive</span>")).toEqual([]);
    expect(rulesOf("<code>npm run build now</code>")).toEqual([]);
    expect(englishCopySuggestion("지난주")).toBeNull();
  });

  it("전화번호 전체는 잡고 입력 예시는 넘긴다", () => {
    expect(rulesOf("<span>010-1234-5678</span>")).toEqual(["unmasked-phone-number"]);
    expect(rulesOf('<input aria-label="전화" placeholder="010-0000-0000" />')).toEqual([]);
  });

  it("화살표 함수가 든 이름 없는 버튼도 잡는다", () => {
    expect(rulesOf('<button onClick={() => close()} className="p-2"><svg /></button>')).toEqual(["nameless-button"]);
    expect(rulesOf('import { X } from "lucide-react"; const a = <button onClick={() => 1}><X /></button>;')).toEqual(["nameless-button"]);
    expect(rulesOf('<button onClick={() => close()} aria-label="닫기"><svg /></button>')).toEqual([]);
    expect(rulesOf("<button onClick={() => close()}>닫기</button>")).toEqual([]);
    expect(rulesOf('<button aria-label=""><svg /></button>')).toEqual(["nameless-button"]);
  });

  it("브라우저 기본 선택 상자·알림창을 잡고, 앱이 만든 같은 이름 함수는 넘긴다", () => {
    expect(rulesOf('<select aria-label="고르기" />')).toEqual(["native-select"]);
    expect(rulesOf('const a = () => { window.alert("저장"); confirm("지울까요?"); };')).toEqual(["native-dialog", "native-dialog"]);
    expect(rulesOf('const { confirm } = useWedlyDialog(); const a = () => confirm("지울까요?");')).toEqual([]);
  });

  it("외부 키트 경로는 키트 이름을 몰라도 잡고 고정 입구는 넘긴다", () => {
    for (const specifier of [
      "@wedly/ui-shared/boardui/components/base/buttons/button", "@wedly/ui-shared/sources/next-kit/button",
      "@/boardui-pro/example/page", "@/sources/next-kit/button", "../../boardui-pro/example",
      "./sources/next-kit/button",
    ]) {
      expect(rulesOf(`import { A } from "${specifier}";`), specifier).toEqual(["kit-direct-import"]);
      expect(rulesOf(`const A = import("${specifier}");`), specifier).toEqual(["kit-direct-import"]);
      expect(rulesOf(`export * from "${specifier}";`), specifier).toEqual(["kit-direct-import"]);
    }
    expect(rulesOf('import { Button } from "@wedly/ui-shared/design/button"; import { A } from "@/design/example";')).toEqual([]);
    expect(rulesOf('import { A } from "@/boardui-pro/x";', { allowKitImport: true })).toEqual([]);
    // 업무 코드에 있는 sources 라는 이름의 파일·폴더는 키트가 아니다.
    for (const specifier of ["./sources", "../flow/sources/clobe"]) {
      expect(rulesOf(`import { A } from "${specifier}";`, { file: "src/lib/services/flow/read.ts" }), specifier).toEqual([]);
    }
  });

  it("대체품이 있는 옛 부품만 잡고 새 입구를 알려 준다", () => {
    const replacements = { CustomSelect: "@wedly/ui-shared/design/select" };
    const legacy = (source: string) => inspectDesignSource(source, { file: "src/a.tsx", replacements });
    for (const source of [
      'import { CustomSelect } from "@/components/ui/CustomSelect";', 'import { CustomSelect as S, CopyButton } from "@/components/ui";',
      'import CustomSelect from "../../components/ui/CustomSelect";', 'export { CustomSelect } from "@wedly/ui-shared/ui";',
    ]) {
      const findings = legacy(source);
      expect(findings.map((finding) => finding.rule), source).toEqual(["legacy-ui-import"]);
      expect(findings[0].suggest).toContain("@wedly/ui-shared/design/select");
    }
    expect(legacy('import { CopyButton } from "@/components/ui";')).toEqual([]);
    expect(legacy('import type { CustomSelect } from "@/components/ui/CustomSelect";')).toEqual([]);
    expect(legacy('import { CustomSelect } from "@wedly/ui-shared/design/select";')).toEqual([]);
  });

  it("화면에 따로 둔 알림 자리를 잡는다", () => {
    expect(rulesOf("const a = <Toaster />;")).toEqual(["extra-toaster"]);
    expect(rulesOf('toast("저장했습니다");')).toEqual([]);
  });

  it(".ts 파일은 형 단언을 화면 조각으로 잘못 읽지 않고 색·키트 경로만 본다", () => {
    const source = 'const a = <string>b; const color = "bg-red-500"; const label = "Last week";';
    const findings = inspectDesignSource(source, { file: "src/a.ts", rules: designRulesForFile("src/a.ts") });
    expect(findings.map((finding) => finding.rule)).toEqual(["raw-tailwind-color"]);
  });

  it("까닭·줄 번호·대체 값을 함께 돌려준다", () => {
    const [finding] = inspectDesignSource('const a = 1;\nconst b = <div className="bg-red-500" />;', { file: "src/b.tsx" });
    expect(finding).toMatchObject({ file: "src/b.tsx", line: 2, match: "bg-red-500", critical: false });
    expect(finding.reason).toContain("WEDLY 역할 색");
    expect(finding.suggest).toContain("status-negative");
  });
});

describe("동결 목록", () => {
  const inspect = ({ file, source }: { file: string; source: string }) => inspectDesignSource(source, { file });
  const old = { file: "src/old.tsx", source: 'const a = <div className="bg-red-500" />;' };

  it("내용이 그대로인 파일만 넘기고, 고치면 남은 위반을 모두 막는다", () => {
    const baseline = createFrozenBaseline([old], inspect);
    expect(evaluateFrozenGate([old], baseline, inspect)).toMatchObject({ ok: true, frozen: 1 });
    const touched = evaluateFrozenGate([{ ...old, source: `${old.source}\n// 고침` }], baseline, inspect);
    expect(touched).toMatchObject({ ok: false, failures: [{ file: "src/old.tsx", kind: "modified" }] });
    const added = evaluateFrozenGate([old, { file: "src/new.tsx", source: old.source }], baseline, inspect);
    expect(added.failures.map((failure) => [failure.file, failure.kind])).toEqual([["src/new.tsx", "new"]]);
  });

  it("건수 동결 규칙은 늘 때만 막고, 치명 규칙은 건수로 동결할 수 없다", () => {
    const dialog = { file: "src/dialog.tsx", source: 'const a = () => alert("가");' };
    const baseline = createFrozenBaseline([dialog], inspect);
    const options = { countFrozenRules: ["native-dialog"] };
    expect(evaluateFrozenGate([{ ...dialog, source: `${dialog.source} // 고침` }], baseline, inspect, options).ok).toBe(true);
    expect(evaluateFrozenGate([{ ...dialog, source: `${dialog.source} alert("나");` }], baseline, inspect, options).ok).toBe(false);
    expect(() => evaluateFrozenGate([], baseline, inspect, { countFrozenRules: ["nameless-button"] })).toThrow("건수로 동결할 수 없는");
  });
});

describe("앱 빌드용 실행기", () => {
  const folders: string[] = [];
  afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

  const app = (files: Record<string, string>) => {
    const root = mkdtempSync(path.join(tmpdir(), "design-gate-"));
    folders.push(root);
    for (const [file, source] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), source);
    }
    return root;
  };
  const bad = 'export const A = () => <div className="bg-red-500" />;';

  it("처음 한 번만 동결하고, 새 위반은 어디를 무엇으로 바꿀지 적어 막는다", () => {
    const root = app({ "src/old.tsx": bad, "src/old.test.tsx": bad, "src/kit/skip.tsx": bad });
    const options = { root, baselineFile: "baseline.json", exclude: ["src/kit"] };
    expect(() => runDesignGate(options)).toThrow("동결 목록이 없습니다");
    expect(runDesignGate({ ...options, mode: "init" })).toMatchObject({ ok: true, checked: 1, frozen: 1 });
    expect(() => runDesignGate({ ...options, mode: "init" })).toThrow("이미 있습니다");
    expect(assertDesignGate(options)).toMatchObject({ ok: true, frozen: 1 });
    writeFileSync(path.join(root, "src/new.tsx"), "export const B = () => <button><svg /></button>;");
    expect(() => assertDesignGate(options)).toThrow(/\[치명\] src\/new\.tsx:1[\s\S]*까닭:[\s\S]*이렇게:/);
  });

  it("키트 원본에는 색·접근성만 보고, 옛 부품은 늘 때만 막는다", () => {
    const root = app({
      "src/kit/a.tsx": 'import { B } from "@/sources/next-kit/b"; export const A = () => <p>Last week</p>;',
      "src/screen.tsx": 'import { CustomSelect } from "@/components/ui"; export const S = CustomSelect;',
    });
    const options = {
      root, baselineFile: "baseline.json", kitSource: (file: string) => file.startsWith("src/kit/"),
      allowKitImport: (file: string) => file.startsWith("src/kit/"),
      replacements: { CustomSelect: "@wedly/ui-shared/design/select", ChipBadge: "@wedly/ui-shared/design/chip" },
    };
    expect(runDesignGate({ ...options, mode: "init" })).toMatchObject({ checked: 2, frozen: 1 });
    writeFileSync(path.join(root, "src/screen.tsx"), 'import { CustomSelect } from "@/components/ui"; export const S = [CustomSelect];');
    expect(runDesignGate(options).ok).toBe(true);
    writeFileSync(path.join(root, "src/screen.tsx"), 'import { CustomSelect, ChipBadge } from "@/components/ui"; export const S = [CustomSelect, ChipBadge];');
    expect(runDesignGate(options).ok).toBe(false);
    writeFileSync(path.join(root, "src/screen.tsx"), "export const S = 1;");
    writeFileSync(path.join(root, "src/kit/a.tsx"), 'export const A = () => <p className="bg-red-500">a</p>;');
    expect(runDesignGate(options).failures.map((failure) => failure.file)).toEqual(["src/kit/a.tsx"]);
  });

  it("공용 꾸러미에 받아 둔 키트 원본에 새 원색·이름 없는 버튼이 없다", () => {
    expect(checkKitSources().ok).toBe(true);
  });

  it("키트 원본 검사는 prune 으로 불러도 남은 위반을 통과로 말하지 않는다", () => {
    const root = app({ "src/boardui/a.tsx": "export const A = () => <div />;" });
    writeFileSync(path.join(root, "src/design-baseline.json"), JSON.stringify({ version: 1, files: {} }));
    const overrides = { root, baselineFile: "src/design-baseline.json" };
    expect(checkKitSources({ ...overrides, mode: "prune" }).ok).toBe(true);
    writeFileSync(path.join(root, "src/boardui/a.tsx"), bad);
    expect(() => checkKitSources({ ...overrides, mode: "prune" })).toThrow("화면 정적 검사 실패");
  });

  it("prune 은 고친 파일을 빼기만 하고 새 위반을 넣지 않는다", () => {
    const root = app({ "src/a.tsx": bad, "src/b.tsx": bad });
    const options = { root, baselineFile: "baseline.json" };
    runDesignGate({ ...options, mode: "init" });
    writeFileSync(path.join(root, "src/a.tsx"), "export const A = () => <div />;");
    runDesignGate({ ...options, mode: "prune" });
    expect(Object.keys(JSON.parse(readFileSync(path.join(root, "baseline.json"), "utf8")).files)).toEqual(["src/b.tsx"]);
    writeFileSync(path.join(root, "src/c.tsx"), bad);
    expect(runDesignGate({ ...options, mode: "prune" }).ok).toBe(false);
    expect(Object.keys(JSON.parse(readFileSync(path.join(root, "baseline.json"), "utf8")).files)).toEqual(["src/b.tsx"]);
  });
});
