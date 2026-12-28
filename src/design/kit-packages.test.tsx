// @vitest-environment jsdom
/*
 * 키트 부품이 바깥 꾸러미에서 가져오는 이름이, 이 공용 꾸러미가 정한 판에 실제로 있는지 본다.
 * 왜: 표 부품은 @tanstack/react-table 8판용인데 dependencies 에 9판을 적어, 부품을 여는 순간 화면이 깨질 뻔했다(NO.1107).
 * 형 검사는 키트 원본 폴더를 보지 않으므로 이런 어긋남은 여기서만 잡힌다.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act } from "react";
import { createRoot } from "react-dom/client";
import ts from "typescript";
import { expect, it, vi } from "vitest";
import { DataTableExample } from "./data-table";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OWNED = Object.keys(JSON.parse(readFileSync(path.join(SRC, "../package.json"), "utf8")).dependencies);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** 값으로 쓰는 이름만 모은다. 형으로만 쓰는 이름은 변환 때 사라진다. */
function importedNames(file: string): { from: string; name: string }[] {
  const js = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const found: { from: string; name: string }[] = [];
  for (const node of ts.createSourceFile("out.js", js, ts.ScriptTarget.ESNext).statements) {
    if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) || !node.moduleSpecifier) continue;
    const from = (node.moduleSpecifier as ts.StringLiteral).text;
    if (!OWNED.some((name) => from === name || from.startsWith(`${name}/`))) continue;
    if (ts.isImportDeclaration(node) && node.importClause?.name) found.push({ from, name: "default" });
    const named = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
    if (named && (ts.isNamedImports(named) || ts.isNamedExports(named))) {
      for (const element of named.elements) found.push({ from, name: (element.propertyName ?? element.name).text });
    }
  }
  return found;
}

it("키트 부품이 쓰는 이름이 설치된 꾸러미에 모두 있다", { timeout: 60_000 }, async () => {
  const uses = new Map<string, Map<string, string>>();
  for (const file of [...sourceFiles(path.join(SRC, "boardui")), ...sourceFiles(path.join(SRC, "design"))]) {
    for (const { from, name } of importedNames(file)) {
      const names = uses.get(from) ?? new Map<string, string>();
      uses.set(from, names.set(name, path.relative(SRC, file)));
    }
  }
  expect([...uses.keys()]).toEqual(
    expect.arrayContaining(["@remixicon/react", "@tanstack/react-table", "motion/react", "react-aria-components", "recharts"]),
  );
  const missing: string[] = [];
  for (const [from, names] of uses) {
    const loaded = await import(/* @vite-ignore */ from);
    for (const [name, file] of names) if (!(name in loaded)) missing.push(`${from} 에 ${name} 이 없음 — ${file}`);
  }
  expect(missing).toEqual([]);
});

it("표 부품이 실제로 그려지고 다음 쪽으로 넘어간다", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await act(async () => root.render(<DataTableExample />));
  const names = () => [...host.querySelectorAll("tbody tr")].map((row) => row.textContent);
  const first = names();
  expect(first).toHaveLength(8);
  expect(first[0]).toContain("John Clarkson");
  const second = [...host.querySelectorAll("button")].find((button) => button.textContent?.trim() === "2");
  await act(async () => second?.click());
  expect(names()).toHaveLength(8);
  expect(names()).not.toEqual(first);
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
