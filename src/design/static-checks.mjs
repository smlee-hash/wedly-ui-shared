/**
 * WEDLY 화면 정적 검사 — 어떤 외부 키트를 가져와도 똑같이 거는 0원 검사(NO.1107).
 *
 * ERP·하이브·일루아의 빌드 관문이 이 파일 하나를 함께 쓴다. 브라우저·AI·외부 통신 없이 글자만 읽는다.
 * 정규식만으로 읽으면 `onClick={() => …}` 의 `>` 에서 끊겨 이름 없는 버튼을 놓치므로 TypeScript 구문 나무로 읽는다.
 *
 * 앱별로 다른 것(검사할 폴더·동결 목록 위치)은 앱 쪽 스크립트가 정하고, 규칙과 안내 문구는 여기 한 곳에 둔다.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import ts from "typescript";

/** 규칙 이름 → 치명 여부와 까닭. 치명 결함은 점수와 무관하게 막는다. */
export const DESIGN_RULES = Object.freeze({
  "raw-tailwind-color": { critical: false, reason: "Tailwind 기본 색을 바로 썼습니다. WEDLY 역할 색만 씁니다." },
  "raw-hex-color": { critical: false, reason: "색 번호(#…)를 바로 적었습니다. WEDLY 역할 색만 씁니다." },
  "primitive-color-direct-use": { critical: false, reason: "원색 변수(--color-w-*)를 바로 썼습니다. 역할 색을 거쳐 씁니다." },
  "english-default-copy": { critical: true, reason: "영어 기본 문구가 화면에 남았습니다. 쉬운 한국어로 씁니다." },
  "unmasked-phone-number": { critical: true, reason: "전화번호 전체가 보입니다. 끝 4자리만 보여 줍니다." },
  "nameless-button": { critical: true, reason: "이름 없는 버튼입니다. 화면 읽기 프로그램이 무슨 버튼인지 읽지 못합니다." },
  "native-select": { critical: false, reason: "브라우저 기본 선택 상자를 썼습니다." },
  "native-dialog": { critical: false, reason: "브라우저 기본 알림창을 썼습니다." },
  "kit-direct-import": { critical: false, reason: "외부 키트 경로를 바로 가져왔습니다. 고정 입구로만 가져옵니다." },
  "legacy-ui-import": { critical: false, reason: "위들리 적용판에 대체품이 있는 옛 부품을 가져왔습니다." },
  "extra-toaster": { critical: false, reason: "알림 자리를 화면에 따로 두었습니다. 앱 루트에 이미 하나 떠 있습니다." },
});

const HUES =
  "red|green|blue|amber|sky|indigo|violet|purple|pink|gray|slate|zinc|neutral|stone|orange|yellow|lime|emerald|teal|cyan|rose|fuchsia";
const RAW_TW_COLOR_RE = new RegExp(
  `(?:^|[\\s"'\`:!])((?:bg|text|border(?:-[trblxyse])?|from|via|to|ring(?:-offset)?|outline|decoration|accent|caret|divide|fill|stroke|shadow|placeholder)-(?:${HUES})-(?:50|[1-9]00|950)(?:\\/[\\d.%[\\]]+)?)(?=!?(?:[\\s"'\`]|$))`,
  "g",
);
const RAW_HEX_CLASS_RE = /(?:^|[\s"'`:!])([a-z-]+-\[#[0-9a-fA-F]{3,8}\])/g;
const HEX_VALUE_RE = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
const PRIMITIVE_VAR_RE = /var\(\s*--color-w-[a-z]+-\d+\s*\)/g;
const FULL_PHONE_RE = /\b01[016789][-. ]\d{3,4}[-. ]\d{4}\b/g;

const COLOR_SUGGESTIONS = {
  red: "text-status-negative-text / bg-status-negative-bg (또는 wedly-red)",
  rose: "text-status-negative-text / bg-status-negative-bg (또는 wedly-red)",
  green: "text-status-positive-text / bg-status-positive-bg (또는 wedly-green)",
  emerald: "text-status-positive-text / bg-status-positive-bg (또는 wedly-green)",
  blue: "text-wedly-accent-ink / bg-button-primary (또는 wedly-accent)",
  sky: "text-wedly-accent-ink / bg-button-primary (또는 wedly-accent)",
  amber: "text-status-warning-text / bg-status-warning-bg",
  yellow: "text-status-warning-text / bg-status-warning-bg",
  orange: "text-status-warning-text / bg-status-warning-bg",
  gray: "text-text-secondary / bg-background-secondary-default (또는 wedly-t2)",
  neutral: "text-text-secondary / bg-background-secondary-default (또는 wedly-t2)",
  zinc: "text-text-secondary / bg-background-secondary-default (또는 wedly-t2)",
  slate: "text-text-secondary / border-border-card (또는 wedly-bd)",
};

/** 원색 대신 쓸 WEDLY 역할 색을 알려 준다. */
export function suggestReplacementToken(match) {
  for (const [hue, suggestion] of Object.entries(COLOR_SUGGESTIONS)) {
    if (match.includes(`-${hue}-`)) return suggestion;
  }
  return "시맨틱 역할 토큰(--color-text-*, --color-background-*, --color-border-*) 사용";
}

/** 키트가 흔히 남기는 영어 기본 문구 → 바꿀 한국어. 소문자로 맞춰 견준다. */
const COMMON_EN_COPY = {
  add: "추가", all: "전체", apply: "적용", back: "뒤로", cancel: "취소", clear: "지우기", "clear all": "모두 지우기",
  "clear row selection": "행 선택 해제", close: "닫기", confirm: "확인", continue: "계속", copy: "복사", create: "만들기",
  delete: "삭제", done: "완료", download: "내려받기", edit: "수정", filter: "거르기", filters: "거르기", "last week": "지난주",
  loading: "불러오는 중", "log out": "로그아웃", more: "더 보기", next: "다음", "no data": "자료가 없습니다",
  "no results": "결과가 없습니다", "no results found": "결과가 없습니다", ok: "확인", open: "열기", previous: "이전",
  "redo edit": "다시 실행", remove: "빼기", reset: "초기화", retry: "다시 시도", save: "저장", "save changes": "저장",
  search: "검색", select: "선택", "select all": "전체 선택", "select date range": "기간 선택", settings: "설정",
  "sign in": "로그인", "sign out": "로그아웃", submit: "제출", today: "오늘", "undo edit": "되돌리기", upload: "올리기",
  view: "보기", "view all": "전체 보기",
};

const LABEL_ATTRIBUTES = new Set(["aria-label", "title", "placeholder", "label", "alt", "aria-description"]);
const CODE_ELEMENTS = new Set(["code", "pre", "kbd", "samp", "script", "style"]);
const ICON_MODULE_RE = /^(?:lucide-react|@remixicon\/react|react-icons(?:\/.*)?|@heroicons\/.*)$/;
const NATIVE_DIALOGS = new Set(["alert", "confirm", "prompt"]);

/**
 * 외부 키트 경로 — 키트 이름을 몰라도 걸리게 「격리 폴더」로 적는다.
 * 새 키트는 `sources/<키트>` 아래에 두므로 이 목록을 고치지 않아도 걸린다.
 */
const KIT_IMPORT_PATTERNS = Object.freeze([
  /^@wedly\/ui-shared\/(?:src\/)?(?:boardui|sources)(?:\/|$)/,
  /^@\/(?:boardui-pro|sources)(?:\/|$)/,
  /^(?:\.\.?\/)+(?:.*\/)?(?:boardui|boardui-pro)(?:\/|$)/,
  /^(?:@boardui\/|boardui(?:\/|$))/,
]);
/** 앱의 키트 폴더 `src/sources/<키트>` 를 상대 경로로 가져오는가. 업무 코드에 있는 `./sources` 파일은 키트가 아니다. */
const isRelativeKitSource = (specifier, file) =>
  specifier.startsWith(".") && path.posix.join(path.posix.dirname(file), specifier).startsWith("src/sources/");

/** 옛 부품이 있는 자리 — 앱 안의 `components/ui` 와 공용 꾸러미의 `ui`. */
const LEGACY_UI_PATH_RE = /^(?:@\/components\/ui|(?:\.\.?\/)+(?:.*\/)?components\/ui|@wedly\/ui-shared\/ui)(?:\/([A-Za-z0-9]+))?$/;

/** 가져온 옛 부품 이름들. 묶음 입구(`…/ui`)는 가져온 이름을, 낱개 입구는 파일 이름을 본다. */
function legacyNames(specifier, node) {
  const found = LEGACY_UI_PATH_RE.exec(specifier);
  if (!found) return [];
  if (found[1]) return [found[1]];
  const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
  if (!bindings || !(ts.isNamedImports(bindings) || ts.isNamedExports(bindings))) return [];
  return bindings.elements.filter((item) => !item.isTypeOnly).map((item) => (item.propertyName ?? item.name).text);
}

/** 영어 기본 문구인지 보고, 맞으면 바꿀 말을 돌려준다. 제품 이름(Google Drive 등)은 잡지 않는다. */
export function englishCopySuggestion(raw) {
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text || !/[A-Za-z]/.test(text) || /[^\x20-\x7e…’‘“”–—]/.test(text)) return null;
  const known = COMMON_EN_COPY[text.toLowerCase().replace(/(?:\.{3}|…|[.!?])$/, "").trim()];
  if (known) return known;
  if (!/^[A-Za-z][A-Za-z ,.'’!?&()…–—-]*$/.test(text)) return null;
  const words = text.split(" ").filter((word) => /[A-Za-z]/.test(word));
  const hasPlainWord = words.slice(1).some((word) => /^[a-z]{2,}/.test(word));
  return words.length >= 2 && hasPlainWord ? "같은 뜻의 쉬운 한국어 문구" : null;
}

/** 화면 조각이 없는 파일(.ts 등)에 거는 규칙. 버튼·문구 규칙은 화면 파일(.tsx)에서만 뜻이 있다. */
const PLAIN_FILE_RULES = Object.freeze([
  "raw-tailwind-color", "raw-hex-color", "primitive-color-direct-use", "native-dialog", "kit-direct-import", "legacy-ui-import",
]);

/** 파일 종류에 맞는 규칙만 고른다. */
export function designRulesForFile(file, rules = Object.keys(DESIGN_RULES)) {
  return /\.[jt]sx$/.test(file) ? [...rules] : rules.filter((rule) => PLAIN_FILE_RULES.includes(rule));
}

function parse(source, file) {
  // .ts 의 `<형>값` 꼴은 화면 조각이 아니므로 확장자대로 읽는다.
  const plain = /\.[cm]?ts$/.test(file);
  const parseAs = (text) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, plain ? ts.ScriptKind.TS : ts.ScriptKind.TSX);
  if (plain) return { tree: parseAs(source), offset: 0 };
  // HTML 조각(형제 태그 여러 개)은 하나로 감싸야 나무가 끊기지 않는다. 감싸도 줄 번호는 그대로다.
  if (/^\s*</.test(source)) return { tree: parseAs(`<>${source}</>`), offset: 2 };
  return { tree: parseAs(source), offset: 0 };
}

function literalTexts(node) {
  if (!node) return [];
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return literalTexts(node.expression);
  if (ts.isJsxExpression(node)) return literalTexts(node.expression);
  if (ts.isConditionalExpression(node)) return [...literalTexts(node.whenTrue), ...literalTexts(node.whenFalse)];
  if (ts.isBinaryExpression(node)) {
    const operator = node.operatorToken.kind;
    if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return literalTexts(node.right);
    if (operator === ts.SyntaxKind.BarBarToken || operator === ts.SyntaxKind.QuestionQuestionToken) {
      return [...literalTexts(node.left), ...literalTexts(node.right)];
    }
  }
  return [];
}

const tagText = (node) => node.tagName.getText();
const openingOf = (node) => (ts.isJsxElement(node) ? node.openingElement : node);

function findAttribute(opening, names) {
  return opening.attributes.properties.find(
    (attribute) => ts.isJsxAttribute(attribute) && names.has(attribute.name.getText()),
  );
}

/** 속성에 실제 값이 들어 있는가. 빈 글자는 이름으로 치지 않는다. */
function attributeHasValue(attribute) {
  if (!attribute) return false;
  if (!attribute.initializer) return true;
  if (ts.isStringLiteral(attribute.initializer)) return attribute.initializer.text.trim() !== "";
  const expression = attribute.initializer.expression;
  return !(expression && ts.isStringLiteralLike(expression) && expression.text.trim() === "");
}

const NAME_ATTRIBUTES = new Set(["aria-label", "aria-labelledby", "title"]);
const COMPONENT_NAME_PROPS = new Set([
  "aria-label", "aria-labelledby", "title", "label", "text", "name", "children", "value", "alt", "content",
]);

/** 이 자식이 버튼의 이름이 되는가. 알 수 없으면(변수·모르는 부품) 이름이 있다고 보고 넘긴다. */
function childGivesName(child, iconNames) {
  if (ts.isJsxText(child)) return child.text.trim() !== "";
  if (ts.isJsxExpression(child)) return child.expression ? expressionGivesName(child.expression, iconNames) : false;
  if (ts.isJsxFragment(child)) return child.children.some((nested) => childGivesName(nested, iconNames));
  if (!ts.isJsxElement(child) && !ts.isJsxSelfClosingElement(child)) return true;
  const opening = openingOf(child);
  const tag = tagText(opening);
  const children = ts.isJsxElement(child) ? child.children : [];
  if (/^[a-z]/.test(tag)) {
    if (attributeHasValue(findAttribute(opening, new Set(["aria-label", "alt"])))) return true;
    return children.some((nested) => childGivesName(nested, iconNames));
  }
  if (attributeHasValue(findAttribute(opening, COMPONENT_NAME_PROPS))) return true;
  if (children.some((nested) => childGivesName(nested, iconNames))) return true;
  return !(iconNames.has(tag) || /(?:Icon|Spinner|Chevron|Chevrons)$/.test(tag) || tag === "Spinner");
}

function expressionGivesName(expression, iconNames) {
  if (ts.isStringLiteralLike(expression)) return expression.text.trim() !== "";
  if (ts.isParenthesizedExpression(expression)) return expressionGivesName(expression.expression, iconNames);
  if (ts.isConditionalExpression(expression)) {
    return expressionGivesName(expression.whenTrue, iconNames) && expressionGivesName(expression.whenFalse, iconNames);
  }
  if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken) {
    return expressionGivesName(expression.right, iconNames);
  }
  if (ts.isJsxElement(expression) || ts.isJsxSelfClosingElement(expression) || ts.isJsxFragment(expression)) {
    return childGivesName(expression, iconNames);
  }
  return ![ts.SyntaxKind.NullKeyword, ts.SyntaxKind.FalseKeyword, ts.SyntaxKind.TrueKeyword].includes(expression.kind);
}

function collectNames(tree) {
  const icons = new Set();
  const declared = new Set();
  const addBinding = (name) => {
    if (ts.isIdentifier(name)) declared.add(name.text);
    else for (const element of name.elements) if (ts.isBindingElement(element)) addBinding(element.name);
  };
  const visit = (node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.importClause) {
      const { name, namedBindings } = node.importClause;
      const names = name ? [name.text] : [];
      if (namedBindings && ts.isNamedImports(namedBindings)) names.push(...namedBindings.elements.map((item) => item.name.text));
      for (const imported of names) {
        declared.add(imported);
        if (ICON_MODULE_RE.test(node.moduleSpecifier.text)) icons.add(imported);
      }
    }
    if ((ts.isVariableDeclaration(node) || ts.isParameter(node)) && node.name) addBinding(node.name);
    if (ts.isFunctionDeclaration(node) && node.name) declared.add(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return { icons, declared };
}

/**
 * 화면 파일 하나를 읽어 위반 목록을 돌려준다.
 *
 * @param {string} source 파일 내용
 * @param {{ file?: string, rules?: readonly string[], allowKitImport?: boolean, entryHint?: string,
 *   replacements?: Readonly<Record<string, string>> }} [options] replacements 는 옛 부품 이름 → 새 입구 주소
 */
export function inspectDesignSource(source, options = {}) {
  const {
    file = "<input>",
    rules = Object.keys(DESIGN_RULES),
    allowKitImport = false,
    entryHint = "@wedly/ui-shared/design/<부품 역할>",
    replacements = {},
  } = options;
  const active = new Set(rules);
  const { tree, offset } = parse(source, file);
  const { icons, declared } = collectNames(tree);
  const findings = [];

  const report = (rule, node, match, suggest) => {
    if (!active.has(rule)) return;
    const start = Math.max(0, node.getStart(tree) - offset);
    findings.push({
      rule,
      critical: DESIGN_RULES[rule].critical,
      file,
      line: source.slice(0, start).split("\n").length,
      match: match.replace(/\s+/g, " ").trim().slice(0, 100),
      reason: DESIGN_RULES[rule].reason,
      suggest,
    });
  };

  const checkColors = (text, node) => {
    for (const found of text.matchAll(RAW_TW_COLOR_RE)) report("raw-tailwind-color", node, found[1], suggestReplacementToken(found[1]));
    for (const found of text.matchAll(RAW_HEX_CLASS_RE)) report("raw-hex-color", node, found[1], suggestReplacementToken(found[1]));
    for (const found of text.matchAll(PRIMITIVE_VAR_RE)) report("primitive-color-direct-use", node, found[0], suggestReplacementToken(found[0]));
  };
  const checkPhone = (text, node) => {
    for (const found of text.matchAll(FULL_PHONE_RE)) report("unmasked-phone-number", node, found[0], `끝 4자리만 표시 — 예: 끝자리 ${found[0].slice(-4)}`);
  };
  const checkCopy = (text, node) => {
    const suggestion = englishCopySuggestion(text);
    if (suggestion) report("english-default-copy", node, text, suggestion);
  };
  const checkImport = (specifier, node) => {
    for (const name of legacyNames(specifier, node)) {
      if (Object.hasOwn(replacements, name)) report("legacy-ui-import", node, `${name} (${specifier})`, `${replacements[name]} 로 가져옵니다.`);
    }
    if (allowKitImport || !(KIT_IMPORT_PATTERNS.some((pattern) => pattern.test(specifier)) || isRelativeKitSource(specifier, file))) return;
    report("kit-direct-import", node, specifier, `${entryHint} 로 가져옵니다(어떤 부품이 있는지는 npm run design:context).`);
  };

  const visit = (node, context) => {
    let next = context;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.isTypeOnly : node.isTypeOnly;
      if (!typeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) checkImport(node.moduleSpecifier.text, node);
      return;
    }
    if (ts.isCallExpression(node)) {
      const [first] = node.arguments;
      const callee = node.expression;
      const isLoader = callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require");
      if (isLoader && first && ts.isStringLiteralLike(first)) checkImport(first.text, node);
      if (ts.isIdentifier(callee) && NATIVE_DIALOGS.has(callee.text) && !declared.has(callee.text)) {
        report("native-dialog", node, `${callee.text}()`, "WEDLY 확인창(useWedlyDialog 등 앱의 공용 확인창)");
      }
      if (
        ts.isPropertyAccessExpression(callee) && NATIVE_DIALOGS.has(callee.name.text) &&
        ts.isIdentifier(callee.expression) && ["window", "globalThis"].includes(callee.expression.text)
      ) {
        report("native-dialog", node, `${callee.getText(tree)}()`, "WEDLY 확인창(useWedlyDialog 등 앱의 공용 확인창)");
      }
    }
    if (ts.isJsxElement(node) || ts.isJsxSelfClosingElement(node)) {
      const opening = openingOf(node);
      const tag = tagText(opening);
      if (tag === "Toaster") report("extra-toaster", opening, "<Toaster>", "이 줄을 지우고 toast() 만 부릅니다(@wedly/ui-shared/design/toast).");
      if (tag === "select") report("native-select", opening, "<select>", "고정 입구의 select 역할(@wedly/ui-shared/design/select)");
      if (tag === "button" || tag === "Button" || tag === "IconButton") {
        const spreads = opening.attributes.properties.some((attribute) => ts.isJsxSpreadAttribute(attribute));
        const children = ts.isJsxElement(node) ? node.children : [];
        const named = spreads || attributeHasValue(findAttribute(opening, tag === "button" ? NAME_ATTRIBUTES : COMPONENT_NAME_PROPS)) ||
          children.some((child) => childGivesName(child, icons));
        if (!named) report("nameless-button", opening, opening.getText(tree), "버튼에 aria-label=\"무엇을 하는 버튼인지\" 를 적습니다.");
      }
      if (CODE_ELEMENTS.has(tag)) next = { ...next, code: true };
    }
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(tree);
      next = { ...next, attribute: name };
      if (LABEL_ATTRIBUTES.has(name) && node.initializer && !context.code) {
        for (const text of literalTexts(node.initializer)) checkCopy(text, node);
      }
    }
    if (ts.isJsxText(node)) {
      if (!context.code) checkCopy(node.text, node);
      checkPhone(node.text, node);
    }
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent) && !context.code) {
      for (const text of literalTexts(node.expression)) checkCopy(text, node);
    }
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
      checkColors(node.text, node);
      if (context.attribute === "style") {
        for (const found of node.text.matchAll(HEX_VALUE_RE)) report("raw-hex-color", node, found[0], suggestReplacementToken(found[0]));
      }
      // 입력 예시(placeholder)의 번호 모양은 실제 고객 번호가 아니다.
      if (context.attribute !== "placeholder") checkPhone(node.text, node);
    }
    ts.forEachChild(node, (child) => visit(child, next));
  };
  visit(tree, { attribute: null, code: false });
  return findings;
}

const normalized = (source) => source.replace(/\r\n/g, "\n");

/** 파일 내용 지문. 줄바꿈 방식만 다른 것은 같은 파일로 본다. */
export function designFingerprint(source) {
  return createHash("sha256").update(normalized(source)).digest("hex");
}

const countByRule = (findings) => {
  const counts = {};
  for (const finding of findings) counts[finding.rule] = (counts[finding.rule] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
};

/**
 * 지금 있는 위반을 동결 목록으로 만든다. 위반이 없는 파일은 적지 않는다.
 *
 * @param {{ file: string, source: string }[]} files
 * @param {(entry: { file: string, source: string }) => ReturnType<typeof inspectDesignSource>} inspect
 */
export function createFrozenBaseline(files, inspect) {
  const frozen = {};
  for (const entry of [...files].sort((a, b) => (a.file < b.file ? -1 : 1))) {
    const findings = inspect(entry);
    if (findings.length > 0) frozen[entry.file] = { sha256: designFingerprint(entry.source), rules: countByRule(findings) };
  }
  return {
    schemaVersion: 1,
    note: "NO.1107 이전부터 있던 위반의 동결 목록입니다. 내용이 그대로인 파일만 넘어갑니다. 파일을 고치면 그 파일의 위반을 모두 없애야 합니다. 손으로 더하지 않습니다.",
    files: frozen,
  };
}

/**
 * 새 파일·고친 파일에 위반이 1건이라도 있으면 막는다. 내용이 동결 때와 같은 파일만 넘긴다.
 *
 * `countFrozenRules` 는 한 파일에 수십 건씩 쌓인 옛 규칙용이다. 고친 파일에서도 동결 때 건수까지는 넘기고, 늘면 막는다.
 * 치명 규칙은 넣을 수 없다.
 *
 * @param {{ file: string, source: string }[]} files
 * @param {{ files?: Record<string, { sha256: string, rules: Record<string, number> }> } | null} baseline
 * @param {(entry: { file: string, source: string }) => ReturnType<typeof inspectDesignSource>} inspect
 * @param {{ countFrozenRules?: readonly string[] }} [options]
 */
export function evaluateFrozenGate(files, baseline, inspect, { countFrozenRules = [] } = {}) {
  const invalid = countFrozenRules.filter((rule) => DESIGN_RULES[rule]?.critical !== false);
  if (invalid.length > 0) throw new Error(`건수로 동결할 수 없는 규칙입니다: ${invalid.join(", ")}`);
  const frozen = baseline?.files ?? {};
  const seen = new Set();
  const failures = [];
  let frozenCount = 0;
  for (const entry of files) {
    seen.add(entry.file);
    const known = frozen[entry.file];
    if (known && known.sha256 === designFingerprint(entry.source)) {
      frozenCount += 1;
      continue;
    }
    const all = inspect(entry);
    const counts = countByRule(all);
    const findings = all.filter((finding) =>
      !countFrozenRules.includes(finding.rule) || counts[finding.rule] > (known?.rules?.[finding.rule] ?? 0));
    if (findings.length > 0) failures.push({ file: entry.file, kind: known ? "modified" : "new", findings });
  }
  return {
    ok: failures.length === 0,
    checked: files.length,
    frozen: frozenCount,
    failures,
    removable: Object.keys(frozen).filter((file) => !seen.has(file)),
  };
}

/** 빌드 기록에 찍을 안내 — 어디가, 왜, 무엇으로 바꿔야 하는지. */
export function formatDesignFailures(failures, { limit = 40 } = {}) {
  const lines = [];
  for (const failure of failures) {
    for (const finding of failure.findings) {
      lines.push(
        `- ${finding.critical ? "[치명] " : ""}${finding.file}:${finding.line} ${finding.match}\n` +
        `    까닭: ${finding.reason}\n    이렇게: ${finding.suggest}`,
      );
    }
  }
  const shown = lines.slice(0, limit);
  if (lines.length > limit) shown.push(`… 그 밖에 ${lines.length - limit}건`);
  return shown.join("\n");
}
