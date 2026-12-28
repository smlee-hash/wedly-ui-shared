/**
 * 앱이 WEDLY 디자인을 제대로 물려받는지 보는 0원 검사(NO.1107). ERP·하이브·일루아 등 모든 앱이 빌드 때 함께 쓴다.
 *
 * - 막는 것(errors): `<html>` 표식·감싸개·단일 스타일 입구·자체 서빙 글꼴·부품이 쓰는 꾸러미가 빠진 경우.
 *   하나라도 빠지면 새 화면이 조용히 키트 원래 색이나 기본 글꼴로 나온다.
 * - 알리는 것(warnings): 공용 꾸러미 핀이 최신 원장보다 낡은 경우. 빌드는 막지 않는다.
 *
 * 부품과 키트의 짝은 원장 자료에만 있다. 여기 적힌 키트 폴더 이름은 앱에 남은 옛 스타일 복사본을 찾는 데만 쓴다.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PACKAGE = "@wedly/ui-shared";
export const STYLE_ENTRY = `${PACKAGE}/design/styles.css`;
export const LATEST_LEDGER_URL =
  "https://raw.githubusercontent.com/smlee-hash/wedly-ui-shared/main/src/design/design-ledger.generated.json";
/** 앱과 공용 꾸러미가 같은 한 벌을 써야 하는 꾸러미. 두 벌이면 화면이 깨진다. */
const SINGLETONS = ["react", "react-dom", "next"];

/** 이 꾸러미에 함께 실린 원장 발췌본(공용 부품만). ERP 의 design:entries 가 만든다. */
export function readSharedLedger(file = path.join(HERE, "design-ledger.generated.json")) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** 옛 부품 이름 → 새 입구 주소. */
export function designReplacements(ledger) {
  return Object.fromEntries(ledger.items.flatMap((item) => (item.replaces ?? []).map((name) => [name, item.entry])));
}

const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const withoutCodeComments = (code) => withoutComments(code).replace(/^\s*\/\/.*$/gm, "");
const importsOf = (css) => [...withoutComments(css).matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)].map((found) => found[1]);

function readRequired(root, relative, errors) {
  const file = path.join(root, relative);
  if (existsSync(file)) return readFileSync(file, "utf8");
  errors.push(`${relative} 파일이 없습니다.`);
  return "";
}

/** 루트 레이아웃 — 표식·감싸개·Server Component 유지·글꼴. */
export function checkRootLayout(rawSource, { file = "src/app/layout.tsx" } = {}) {
  const source = withoutCodeComments(rawSource);
  const errors = [];
  const html = /<html\b[^>]*>/s.exec(source)?.[0] ?? "";
  if (!/\bdata-wedly-design=(?:["']wedly["']|\{\s*["']wedly["']\s*\})/.test(html)) {
    errors.push(`${file}: <html> 에 data-wedly-design="wedly" 표식이 없습니다. 모달·펼침 메뉴·알림이 WEDLY 색을 물려받지 못합니다.`);
  }
  if (!/<WedlyDesignProvider\b/.test(source)) {
    errors.push(`${file}: WedlyDesignProvider 감싸개가 없습니다. ${PACKAGE}/design 에서 가져와 body 안을 감쌉니다.`);
  }
  if (/^\s*["']use client["']/.test(source)) {
    errors.push(`${file}: 루트 레이아웃은 서버 부품이어야 합니다. "use client" 를 빼고 감싸개만 클라이언트로 둡니다.`);
  }
  if (!source.includes("--font-inter")) {
    errors.push(`${file}: 영문·숫자 글꼴 Inter(next/font, variable: "--font-inter")가 연결되지 않았습니다.`);
  }
  if (!/pretendard/i.test(source)) {
    errors.push(`${file}: 한글 글꼴 Pretendard Variable 이 연결되지 않았습니다(/fonts/pretendard/subset.css).`);
  }
  if (/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|cdn\.jsdelivr\.net|unpkg\.com)/.test(source)) {
    errors.push(`${file}: 글꼴을 바깥 주소에서 받습니다. 보안 정책(font-src 'self')에 막히므로 앱이 직접 내보냅니다.`);
  }
  return errors;
}

/** 앱 스타일 파일 — 입구는 한 줄뿐이어야 한다. */
export function checkAppStylesheet(source, { file = "src/app/globals.css" } = {}) {
  const errors = [];
  const imports = importsOf(source);
  const entries = imports.filter((item) => item === STYLE_ENTRY).length;
  if (entries !== 1) errors.push(`${file}: @import "${STYLE_ENTRY}"; 가 정확히 한 줄 있어야 합니다(지금 ${entries}줄).`);
  for (const item of imports) {
    if (item === "tailwindcss" || item === `${PACKAGE}/styles.css`) {
      errors.push(`${file}: @import "${item}" 를 지웁니다. 단일 스타일 입구가 이미 가져옵니다.`);
    } else if (/(?:^|\/)(?:boardui|sources)\//.test(item) || /(?:^|\/)wedly-[a-z0-9-]*-theme\.css$/.test(item)) {
      errors.push(`${file}: 키트 스타일(${item})을 따로 가져옵니다. 복사본을 지우고 단일 스타일 입구만 씁니다.`);
    }
  }
  if (entries === 1 && imports[0] !== STYLE_ENTRY) errors.push(`${file}: 단일 스타일 입구를 맨 위에 둡니다. 앱 색·크기 값은 그 아래에서 덮습니다.`);
  return errors;
}

/** 부품이 실제로 불러 쓰는 꾸러미가 설치돼 있는지, React 가 두 벌이 아닌지. */
export function checkRuntimeDependencies({ root, packageRoot, ledger }) {
  const errors = [];
  const installed = (name) => {
    for (let directory = packageRoot; ; directory = path.dirname(directory)) {
      if (existsSync(path.join(directory, "node_modules", name, "package.json"))) return true;
      if (directory === root || path.dirname(directory) === directory) return false;
    }
  };
  for (const name of ledger.runtimeDependencies ?? []) {
    if (!installed(name)) errors.push(`꾸러미 ${name} 이 설치돼 있지 않습니다. 부품을 쓰는 화면이 열리지 않습니다 — npm install 을 다시 합니다.`);
  }
  for (const name of SINGLETONS) {
    if (existsSync(path.join(packageRoot, "node_modules", name))) errors.push(`${name} 이 두 벌 설치됐습니다(${PACKAGE} 안에 한 벌 더). 버전을 앱과 맞춥니다.`);
  }
  return errors;
}

/** package.json 핀 · 잠금 파일 · 실제 설치본이 같은 커밋인지. */
export function checkInstalledPin(root) {
  const read = (relative) => (existsSync(path.join(root, relative)) ? JSON.parse(readFileSync(path.join(root, relative), "utf8")) : null);
  const commit = (value) => /#([0-9a-f]{40})$/.exec(value ?? "")?.[1] ?? null;
  const pkg = read("package.json") ?? {};
  const pin = commit((pkg.dependencies ?? {})[PACKAGE]);
  const lock = commit(read("package-lock.json")?.packages?.[`node_modules/${PACKAGE}`]?.resolved);
  const actual = commit(read("node_modules/.package-lock.json")?.packages?.[`node_modules/${PACKAGE}`]?.resolved);
  const warnings = [];
  if (pin && lock && pin !== lock) warnings.push(`${PACKAGE} 핀이 package.json(${pin.slice(0, 7)})과 잠금 파일(${lock.slice(0, 7)})에서 다릅니다.`);
  if (pin && actual && pin !== actual) warnings.push(`${PACKAGE} 설치본(${actual.slice(0, 7)})이 핀(${pin.slice(0, 7)})과 다릅니다. npm install 을 다시 합니다.`);
  return { pin, warnings };
}

/** 최신 원장과 견준다. 통신이 안 되면 「확인하지 못함」으로 알리고 넘어간다. */
export async function checkLatestLedger(ledger, { url = LATEST_LEDGER_URL, fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  if (process.env.WEDLY_DESIGN_LEDGER_CHECK === "off") return [];
  try {
    const response = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: "application/json" } });
    if (!response.ok) return [`최신 디자인 원장을 확인하지 못했습니다(응답 ${response.status}). 빌드는 계속합니다.`];
    const latest = await response.json();
    if (latest.revision === ledger.revision) return [];
    return [`디자인 원장이 최신이 아닙니다 — 이 앱 ${ledger.revision}, 최신 ${latest.revision}. ${PACKAGE} 핀을 올립니다.`];
  } catch (error) {
    return [`최신 디자인 원장을 확인하지 못했습니다(${error instanceof Error ? error.name : "오류"}). 빌드는 계속합니다.`];
  }
}

/** 앱에 남은 키트 스타일 복사본. */
function localKitCopies(root) {
  const directory = path.join(root, "src/styles");
  if (!existsSync(directory)) return [];
  return readdirSync(directory).filter((name) => name === "boardui" || name === "sources" || /^wedly-[a-z0-9-]*-theme\.css$/.test(name))
    .map((name) => `src/styles/${name}: 키트 스타일 복사본이 남아 있습니다. 지우고 단일 스타일 입구만 씁니다.`);
}

/**
 * Storybook 규약 — `.storybook` 폴더를 만든 앱만 본다. 미리보기 틀이 앱 루트와 같은 감싸개·표식·스타일 입구를 써야
 * 부품이 실제 화면과 같은 색·글꼴로 보인다. 폴더가 없으면 볼 것이 없다.
 */
export function checkStorybookPreview(root, { stylesheet = "src/app/globals.css" } = {}) {
  const directory = path.join(root, ".storybook");
  if (!existsSync(directory)) return [];
  const name = ["preview.tsx", "preview.ts", "preview.jsx", "preview.js"].find((candidate) => existsSync(path.join(directory, candidate)));
  if (!name) return [".storybook/preview.tsx 가 없습니다. WedlyDesignProvider·단일 스타일 입구·표식을 여기서 한 번만 겁니다."];
  const file = `.storybook/${name}`;
  const source = withoutCodeComments(readFileSync(path.join(directory, name), "utf8"));
  const styles = [...source.matchAll(/^\s*import\s+["']([^"']+\.css)["']/gm)].map((found) => found[1]);
  const errors = [];
  if (!styles.some((item) => item === STYLE_ENTRY || item.endsWith(`/${path.basename(stylesheet)}`))) {
    errors.push(`${file}: import "${STYLE_ENTRY}"; 또는 앱 ${stylesheet} 를 가져오지 않습니다.`);
  }
  if (!/<WedlyDesignProvider\b/.test(source)) errors.push(`${file}: 부품을 WedlyDesignProvider 로 감싸지 않습니다.`);
  if (!/data-wedly-design["']?\s*[=,:]\s*\{?\s*["']wedly["']|dataset\.wedlyDesign\s*=\s*["']wedly["']/.test(source)) {
    errors.push(`${file}: <html> 에 data-wedly-design="wedly" 표식을 달지 않습니다(document.documentElement.dataset.wedlyDesign = "wedly").`);
  }
  return errors;
}

/**
 * @param {{ root: string, layoutFile?: string, stylesheet?: string, packageRoot?: string, ledger?: ReturnType<typeof readSharedLedger>,
 *   latest?: boolean, fetchImpl?: typeof fetch }} options
 */
export async function runDesignAppGate(options) {
  const { root, layoutFile = "src/app/layout.tsx", stylesheet = "src/app/globals.css", packageRoot = path.join(root, "node_modules", PACKAGE) } = options;
  const ledger = options.ledger ?? readSharedLedger();
  const errors = [];
  const layout = readRequired(root, layoutFile, errors);
  const css = readRequired(root, stylesheet, errors);
  if (layout) errors.push(...checkRootLayout(layout, { file: layoutFile }));
  if (css) errors.push(...checkAppStylesheet(css, { file: stylesheet }));
  errors.push(...localKitCopies(root), ...checkStorybookPreview(root, { stylesheet }), ...checkRuntimeDependencies({ root, packageRoot, ledger }));
  const { pin, warnings } = checkInstalledPin(root);
  if (options.latest !== false) warnings.push(...await checkLatestLedger(ledger, options));
  return { ok: errors.length === 0, errors, warnings, pin, revision: ledger.revision, items: ledger.items.length };
}

/** 앱 스크립트에서 부르는 끝맺음 — 경고는 찍고, 막아야 하면 던진다. */
export async function assertDesignAppGate(options) {
  const result = await runDesignAppGate(options);
  for (const warning of result.warnings) console.warn(`[디자인 핀 알림] ${warning}`);
  if (!result.ok) throw new Error(`WEDLY 디자인 연결 검사 실패 ${result.errors.length}건\n${result.errors.map((error) => `- ${error}`).join("\n")}`);
  return result;
}
