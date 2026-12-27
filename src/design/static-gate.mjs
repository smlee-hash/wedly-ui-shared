/**
 * 화면 정적 검사를 앱 빌드에 거는 공용 실행기(NO.1107). 세 앱이 같은 방식으로 파일을 모으고 동결 목록을 읽는다.
 *
 * - 동결 목록에 있고 내용이 그대로인 파일만 넘어간다. 새 파일·고친 파일은 위반 0건이어야 한다.
 *   옛 부품 가져오기·기본 알림창만 건수로 동결한다 — 기존 화면의 한 줄을 고칠 때 화면 전체를 바꾸지 않게 하려는 것이다.
 * - 동결 목록은 처음 한 번만 만들고(`init`), 그 뒤에는 줄이기만 한다(`prune`). 더하는 길은 두지 않는다.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { designReplacements, readSharedLedger } from "./app-gate.mjs";
import {
  createFrozenBaseline, designRulesForFile, evaluateFrozenGate, formatDesignFailures, inspectDesignSource,
} from "./static-checks.mjs";

/** 한 파일에 여러 건씩 쌓인 옛 규칙. 고친 파일에서도 동결 때 건수까지는 넘기고, 하나라도 늘면 막는다. */
export const COUNT_FROZEN_RULES = Object.freeze(["legacy-ui-import", "native-dialog"]);
/**
 * 외부에서 받은 키트 원본에 거는 규칙. 원본끼리는 서로의 경로를 직접 부르고 기본 문구가 영어다 —
 * 문구는 루트 감싸개가 화면에서 한국어로 바꾸므로, 원본 파일에서는 색·접근성·기본 알림창·전화번호만 본다.
 */
export const KIT_SOURCE_RULES = Object.freeze([
  "raw-tailwind-color", "raw-hex-color", "primitive-color-direct-use", "native-dialog", "nameless-button",
  "unmasked-phone-number",
]);
const SOURCE_RE = /\.(?:tsx|jsx|ts)$/;
const SKIP_RE = /(?:\.(?:test|spec|stories)\.[jt]sx?|\.d\.ts|\.generated\.tsx?)$/;
const SKIP_DIRS = new Set(["node_modules", ".next", ".git", "generated", "__tests__", "__mocks__", "__fixtures__"]);

/**
 * @param {string} root 앱 폴더
 * @param {{ include?: readonly string[], exclude?: readonly string[] }} [options] 앱 폴더 기준 상대 경로
 */
export function collectDesignFiles(root, { include = ["src"], exclude = [] } = {}) {
  const files = [];
  const excluded = (relative) => exclude.some((prefix) => relative === prefix || relative.startsWith(`${prefix}/`));
  const walk = (relative) => {
    if (excluded(relative)) return;
    for (const entry of readdirSync(path.join(root, relative), { withFileTypes: true })) {
      const next = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(next);
      } else if (SOURCE_RE.test(entry.name) && !SKIP_RE.test(entry.name) && !excluded(next)) {
        files.push({ file: next, source: readFileSync(path.join(root, next), "utf8") });
      }
    }
  };
  for (const relative of include) if (existsSync(path.join(root, relative))) walk(relative);
  return files.sort((a, b) => (a.file < b.file ? -1 : 1));
}

/**
 * @param {{
 *   root: string, baselineFile: string, include?: readonly string[], exclude?: readonly string[],
 *   rules?: readonly string[], countFrozenRules?: readonly string[], allowKitImport?: (file: string) => boolean,
 *   kitSource?: (file: string) => boolean, entryHint?: string, replacements?: Readonly<Record<string, string>>, mode?: "check" | "init" | "prune",
 * }} options
 */
export function runDesignGate(options) {
  const { root, baselineFile, rules, countFrozenRules = COUNT_FROZEN_RULES, allowKitImport = () => false, kitSource = () => false, entryHint, mode = "check" } = options;
  const replacements = options.replacements ?? designReplacements(readSharedLedger());
  const files = collectDesignFiles(root, options);
  if (files.length === 0) throw new Error(`화면 정적 검사가 읽을 파일이 없습니다: ${root}`);
  const inspect = ({ file, source }) => inspectDesignSource(source, {
    file, rules: designRulesForFile(file, kitSource(file) ? KIT_SOURCE_RULES : rules), allowKitImport: allowKitImport(file),
    replacements, ...(entryHint ? { entryHint } : {}),
  });
  const baselinePath = path.join(root, baselineFile);
  const save = (baseline) => writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);

  if (mode === "init") {
    if (existsSync(baselinePath)) throw new Error("동결 목록이 이미 있습니다. 새 위반은 더하지 않고 고칩니다.");
    const baseline = createFrozenBaseline(files, inspect);
    save(baseline);
    return { ok: true, checked: files.length, frozen: Object.keys(baseline.files).length, failures: [], removable: [] };
  }
  if (!existsSync(baselinePath)) throw new Error(`동결 목록이 없습니다: ${baselineFile}`);
  const baseline = JSON.parse(readFileSync(baselinePath, "utf8"));
  const result = evaluateFrozenGate(files, baseline, inspect, { countFrozenRules });
  if (mode === "prune" && result.ok) {
    const current = createFrozenBaseline(files, inspect).files;
    // 이미 동결된 파일 가운데 아직 위반이 남은 것만 남긴다. 새 이름은 들어올 수 없다.
    const kept = Object.keys(baseline.files).filter((file) => current[file]);
    save({ ...baseline, files: Object.fromEntries(kept.map((file) => [file, current[file]])) });
  }
  return result;
}

/** 앱 스크립트에서 부르는 끝맺음 — 막아야 하면 어디가·왜·무엇으로 바꿀지 적어 던진다. */
export function assertDesignGate(options) {
  const result = runDesignGate(options);
  if (!result.ok) {
    const count = result.failures.reduce((sum, failure) => sum + failure.findings.length, 0);
    throw new Error(
      `화면 정적 검사 실패 — 새로 만들거나 고친 파일 ${result.failures.length}개에서 ${count}건을 찾았습니다.\n${formatDesignFailures(result.failures)}`,
    );
  }
  return result;
}
