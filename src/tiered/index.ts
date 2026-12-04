// @wedly/ui-shared — 차수 카드(계약·정산·환불) 공용 로직 (모듈화 단계 13)
//
// 하이브·일루아·ERP 가 공유하는 "차수별 카드" 의 타입·계산기·파서를 모은다.
// 화면(React)·서버 통신과 무관한 순수 로직만 둔다.
//
// 도메인 분리 원칙 (이 보관함의 규칙):
//   - 공용(여기)  : 타입(FieldDef/TierData/ScoreCardDef/FormulaTerm…), 계산기(evalFormulaForTier),
//                   파서(parseTiers/parseScoreCards/parseFormulaTerms), 도우미(makeEmptyTier 등)
//   - 앱별(_components) : 기본 컬럼(DEFAULT_FIELDS)·기본 카드(DEFAULT_SCORECARDS) 등 도메인 데이터
//
// ⚠️ 기존 메인 표용 FormulaSpec(types/columns.ts)과는 다른 개념이다.
//    여기 FormulaTerm/FieldDef 는 "차수 카드"용 (여러 항·컬럼끼리 계산·결과 형식 선택 지원).
import { evalDateFormulaForTier } from "./date-formula";
// 조건 비교 도우미(같음·크기 비교 등) — 첫 일치·모든 조건 보기·정확히 하나가 같은 판정을 쓰도록 cond-eval.ts 에 둔다.
import { condValuesOf, condAsText, condComparable, condMatches, condClausesOf } from "./cond-eval";
import { judgeExactlyOne, REASON_DUPLICATE, REASON_NO_MATCH, type RowJudgement } from "./exactly-one";

// "number" 는 일반 숫자, "percent" 는 같은 숫자형이지만 표시·편집 시 % 단위로 다룸
// "formula" 는 사람이 입력하지 않고 같은 차수의 다른 컬럼들로 자동 계산되는 컬럼(읽기전용)
// "select" 는 정해둔 보기 목록(options) 중 하나를 고르는 드롭다운 칸. 글자처럼 저장(빈값 "")·수식 참조 불가.
export type FieldType = "text" | "date" | "number" | "percent" | "formula" | "select";

export interface FieldDef {
  key: string;
  label: string;
  type: FieldType;
  // ── type === "formula" 일 때만 사용 (그 외 타입엔 없음) ──
  //   formula: 계산할 항(term)들. 왼쪽→오른쪽 순서로 순차 연산(괄호/우선순위 없음).
  //   formulaResult: 계산 결과 표시 형식 (number=원, percent=%). 기본 number.
  formula?: FormulaTerm[];
  formulaResult?: FormulaResultFormat;
  // ── type === "formula" && formulaResult === "date" 일 때만: 날짜 계산 정의 ──
  dateFormula?: import("./date-formula").DateFormulaSpec;
  // ── type === "formula" 조건별 식 (선택적) ──
  //   rules: 위→아래 우선. 먼저 맞는 규칙의 식 사용, 아무 것도 안 맞으면 formula(그 외/기본).
  //   각 규칙: leftKey 칸 값이, right(직접 입력 글자 / 다른 칸 값)와 "같으면" 적용.
  //   match: 없거나 "first" = 위 설명 그대로(위에서 처음 맞는 규칙). "all" = 우선순위 없이 맞는 규칙을 모두 본다 —
  //          맞는 규칙들의 결과가 다르거나 날짜 칸이 비어 결과를 못 정하면 계산하지 않고 안내(blocked)를 낸다.
  //   ⚠️ 앞호환: 옛 형식 { conditionFieldKey, rules:[{whenValue, formula}] } 도 resolve 단계에서 그대로 흡수.
  //          "exactlyOne" = 정산 기준표 방식. 규칙(줄)마다 맞음·안 맞음·모름을 가려 정확히 한 줄만 맞고 모름이 없을 때만
  //          그 줄의 식으로 계산한다. 둘 이상 맞으면 「조건 중복 - 확인 필요」, 모름(빈 날짜 등)이 남으면 그 이유,
  //          하나도 안 맞으면 「정산 기준 확인 필요」로 비운다(우선순위·"그 외" 기본식은 보지 않는다). 상세는 exactly-one.ts.
  conditional?: {
    /** @deprecated 옛 형식 전용. 새 데이터는 규칙별 leftKey 사용. */
    conditionFieldKey?: string;
    rules: Array<ConditionalRule>;
    match?: "first" | "all" | "exactlyOne";
    /** exactlyOne 전용 — 조건 칸 key → 그 칸이 비었을 때(날짜는 읽을 수 없을 때 포함) 보일 안내. 없는 칸은 비면 "안 맞음". */
    emptyReasons?: Record<string, string>;
    /** exactlyOne 전용 — 기준 칸(columnKey) 값이 values 중 하나면 계산하지 않고 reason 을 낸다(예: 계약금 1,100,000). */
    blockedValues?: Array<{ columnKey: string; values: number[]; reason: string }>;
    /** exactlyOne 전용 — conditionValues 에서 이 key 들의 글자 값이 비어 있지 않으면 그 글자를 이유로 계산하지 않는다(서버가 앞서 정함). */
    guardKeys?: string[];
  };
  // ── type === "select" 일 때만 사용 (그 외 타입엔 없음) ──
  //   options: 고를 수 있는 보기 값 목록(순서 보존). optionColors: 보기별 색칩(선택, 미지정 시 기본 회색).
  options?: string[];
  optionColors?: Record<string, { bg: string; text: string }>;
  // ── ERP 전용 — 이 차수 칸을 경정청구 등 도메인 "표"에 차수별 줄로 노출할지. 하이브·일루아는 무시. ──
  tableExposed?: boolean;
  // ── 칸 이름표에 마우스를 올리면 뜨는 설명 (선택) ──
  //   이름만으로는 알 수 없는 계산 기준을 적는다. 예: "수수료 합계에서 만원 미만을 버린 금액".
  //   이름표 자리는 좁아 글자가 잘리므로, 긴 설명은 여기에 넣고 이름은 짧게 둔다.
  //   ⚠️ 칸 종류를 바꿔 저장하는 자리에서 이 값을 함께 옮겨 담지 않으면 조용히 사라진다
  //      (detail-modal-shared 의 SettlementInfoTab — scope·tableExposed 와 같은 자리).
  description?: string;
  // ── 환불 차수카드 "계약 수식 따라가기" 전용 표시 (서버가 GET 때 붙임 — 저장하지 않는다) ──
  //   negateOnRead: 이 칸의 저장값을 수식에서 읽을 때 부호를 뒤집는다(환불 기준금액칸).
  //                 화면 표시·조건 판정은 저장값 그대로 — 계산에서만 음수.
  //   derivedFromContract: 이 칸의 계산식이 계약 카드의 어느 칸에서 왔는지(원본 칸 키).
  negateOnRead?: boolean;
  derivedFromContract?: string;
}

/** 조건 비교 대상(오른쪽): 직접 입력 글자 또는 다른 칸. */
export type ConditionCompare =
  | { kind: "text"; value: string }
  | { kind: "field"; key: string };

/** 조건 비교 방식. 미지정(옛 데이터)은 "eq"(같음)로 취급 — 앞호환.
 *  gte/lte 는 크기 비교(이후·이전) — 날짜(YYYY-MM-DD…) 또는 숫자일 때만 판정한다. */
export type ConditionOp = "eq" | "neq" | "contains" | "notContains" | "gte" | "lte";

/** 조건 절 하나(원자). leftKey 칸 값을 right 와 op 로 비교. */
export interface ConditionClause {
  leftKey: string;
  right: ConditionCompare;
  op: ConditionOp;
}

/** 여러 조건 절을 묶는 방식. and=모두 만족, or=하나라도 만족. 미지정=and. */
export type ConditionCombine = "and" | "or";

/** 조건 규칙 한 줄. (옛 형식 whenValue 도 읽기 호환 위해 optional 로 같이 둠) */
export interface ConditionalRule {
  /** 여러 조건 절(AND/OR). 비어있지 않으면 단일(leftKey/right/op) 대신 이걸 사용. */
  clauses?: ConditionClause[];
  /** clauses 묶는 방식(미지정=and). 절 2개 이상일 때만 의미. */
  combine?: ConditionCombine;
  /** 기준 칸(정산정보 칸 또는 기본정보 평면 필드) 키. 옛 형식이면 비고 conditionFieldKey 사용. */
  leftKey?: string;
  /** 비교 대상. 옛 형식이면 비고 whenValue(텍스트)로 흡수. */
  right?: ConditionCompare;
  /** 비교 방식(같음/다름/포함/미포함). 미지정이면 "eq"(같음). */
  op?: ConditionOp;
  /** @deprecated 옛 형식 전용. */
  whenValue?: string;
  /** exactlyOne 전용 — 한 줄(조건 묶음)에서 펼쳐진 규칙들은 같은 값을 가져 하나로 센다. 없으면 규칙마다 따로 센다. */
  gid?: string;
  /** exactlyOne 전용 — 정산 기준표에서 이 줄의 번호(화면의 「적용 기준: N번 행」). 첫 일치·모든 조건 보기는 읽지 않는다. */
  basisRow?: number;
  formula: FormulaTerm[];
}

// 합계 스코어카드 정의 — 어드민이 카드 제목, 색, 계산식, 추가/삭제 모두 편집 가능.
// 계산식: 카드 값 = sum(plus 컬럼들) - sum(minus 컬럼들)
export type ScoreCardColor = "gray" | "blue" | "yellow" | "green" | "purple" | "red";

// 직접 수식 항목 — 합산/차감 컬럼 외에 별도로 사용자가 입력하는 식.
// 예: { op: "*", value: 30, unit: "percent" } → 결과에 30% 곱하기
//     { op: "*", unit: "column", columnKey: "성공보수총액" } → 결과 × (모든 차수의 성공보수총액 합)
// 적용 순서: (합산 합 - 차감 합) 의 값에 custom 항목들이 순차로 적용된다.
export type CustomFormulaOp = "+" | "-" | "*" | "/";
export type CustomFormulaUnit = "number" | "percent" | "column";
export interface CustomFormulaItem {
  op: CustomFormulaOp;
  value: number;          // unit=column 이면 사용 안 됨 (0 으로 두면 됨)
  unit: CustomFormulaUnit;
  columnKey?: string;     // unit=column 일 때 참조할 차수 카드 컬럼 키
}

// ── 수식 컬럼 (type === "formula") ──
// 같은 차수 안의 다른 컬럼·숫자·퍼센트를 항(term)으로 이어 자동 계산하는 컬럼.
// 스코어카드의 직접 수식(CustomFormulaItem)과 같은 op/unit 체계를 재사용해 일관성 유지.
//   예) [{unit:"column",columnKey:"예상국세환급액"}, {op:"*",unit:"column",columnKey:"국세환급액수수료율"}]
//       → 예상국세환급액 × 국세환급액수수료율(%)  (퍼센트 컬럼은 자동으로 0~1 비율로 환산)
export type FormulaResultFormat = "number" | "percent" | "date";
// 항 사슬 전용 연산자. 스코어카드 직접 수식(CustomFormulaItem)에는 쓰지 않는다.
//   "round" = 지금까지의 누적값을 value 원 단위로 반올림 (예: value=1000 → 천원 단위)
//   "floor" = 지금까지의 누적값을 value 원 단위로 내림  (예: value=10000 → 만원 미만 버림)
export type FormulaTermOp = CustomFormulaOp | "round" | "floor";

// 반올림·내림은 '값'이 아니라 '누적값에 거는 연산'이다. 숫자 항에서만 성립하며
// 컬럼·묶음 항에 붙으면 그 항의 금액이 통째로 사라진다 — 그래서 한 군데서 판정한다.
export const isStepOp = (op: unknown): op is "round" | "floor" => op === "round" || op === "floor";
// 묶음(괄호) 단위 추가 — group 이면 terms 안의 식을 먼저(괄호처럼) 계산. (한 겹만)
export type FormulaTermUnit = CustomFormulaUnit | "group";
export interface FormulaTerm {
  op: FormulaTermOp;          // 첫 항은 무시됨 (시작값)
  unit: FormulaTermUnit;      // "column" | "number" | "percent" | "group"
  columnKey?: string;         // unit="column" 일 때 참조 컬럼 키
  value?: number;             // unit="number" | "percent" 일 때 값 (op="round" 면 반올림 단위(원))
  terms?: FormulaTerm[];      // unit="group" 일 때 묶음 안 식 (안쪽은 group 불가)
}

// 저장된 수식 항 배열을 안전하게 파싱 — 알 수 없는 값은 기본값으로 보정.
// allowGroup=false 면 묶음(group)을 일반 항으로도 안 잡아 제거(한 겹 강제).
export function parseFormulaTerms(raw: unknown, allowGroup = true): FormulaTerm[] {
  if (!Array.isArray(raw)) return [];
  const allowedOps: FormulaTermOp[] = ["+", "-", "*", "/", "round", "floor"];
  const allowedUnits: CustomFormulaUnit[] = ["number", "percent", "column"];
  const out: FormulaTerm[] = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    const rawOp = allowedOps.includes(o.op as FormulaTermOp) ? (o.op as FormulaTermOp) : "+";
    if (o.unit === "group") {
      if (!allowGroup) continue; // 안쪽의 group 은 버림(한 겹만 허용)
      const inner = parseFormulaTerms(o.terms, false);
      // 반올림·내림은 '단위(원)'를 받는 연산이라 묶음에 붙을 수 없다. 붙어 있으면 평가기가
      // 묶음 내용을 통째로 건너뛰어 그 금액이 소리 없이 사라진다 → 더하기로 되돌린다.
      if (inner.length > 0) out.push({ op: isStepOp(rawOp) ? "+" : rawOp, unit: "group", terms: inner });
      continue; // 빈 묶음은 버림
    }
    const unit = allowedUnits.includes(o.unit as CustomFormulaUnit) ? (o.unit as CustomFormulaUnit) : "number";
    // 같은 이유로 반올림·내림은 숫자 항에서만 인정한다(컬럼 항에 붙으면 그 컬럼 금액이 사라진다).
    const op: FormulaTermOp = isStepOp(rawOp) && unit !== "number" ? "+" : rawOp;
    const value = typeof o.value === "number" && Number.isFinite(o.value) ? o.value : 0;
    const term: FormulaTerm = { op, unit, value };
    if (unit === "column" && typeof o.columnKey === "string") term.columnKey = o.columnKey;
    out.push(term);
  }
  return out;
}

export interface ScoreCardDef {
  id: string;
  label: string;
  color: ScoreCardColor;
  formula: {
    plus: string[];
    minus: string[];
    // 직접 수식 3분류:
    //   plusCustom — 합산 결과에만 적용 (예: 합산 × 0.3)
    //   minusCustom — 차감 결과에만 적용 (예: 차감 × 0.1)
    //   custom — 최종 (합산-차감) 결과에 적용
    custom?: CustomFormulaItem[];
    plusCustom?: CustomFormulaItem[];
    minusCustom?: CustomFormulaItem[];
  };
}

// 카드 색상 → Tailwind 클래스 토큰 매핑 (위들리 디자인)
export const SCORECARD_COLOR_CLASSES: Record<ScoreCardColor, { bg: string; valueText: string; labelText: string }> = {
  gray:   { bg: "bg-wedly-bg-gray",   valueText: "text-wedly-navy",   labelText: "text-wedly-t2" },
  blue:   { bg: "bg-wedly-bg-blue",   valueText: "text-wedly-accent-ink", labelText: "text-wedly-accent-ink" },
  yellow: { bg: "bg-wedly-bg-yellow", valueText: "text-wedly-t1", labelText: "text-wedly-t1" },
  green:  { bg: "bg-wedly-bg-green",  valueText: "text-wedly-green-ink",  labelText: "text-wedly-green-ink" },
  purple: { bg: "bg-wedly-bg-purple", valueText: "text-wedly-purple-ink", labelText: "text-wedly-purple-ink" },
  red:    { bg: "bg-wedly-bg-red",    valueText: "text-wedly-red-ink",    labelText: "text-wedly-red-ink" },
};

export function makeScoreCardId(): string {
  return `card-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// 직접 수식 항목 배열 파싱 — 알 수 없는 값은 안전하게 필터링
function parseCustomItems(raw: unknown): CustomFormulaItem[] {
  if (!Array.isArray(raw)) return [];
  const allowedOps: CustomFormulaOp[] = ["+", "-", "*", "/"];
  const allowedUnits: CustomFormulaUnit[] = ["number", "percent", "column"];
  const out: CustomFormulaItem[] = [];
  for (const it of raw) {
    if (!it || typeof it !== "object") continue;
    const o = it as Record<string, unknown>;
    // 항 사슬 전용 연산(반올림·내림)이 섞여 들어오면 아래 기본값 "*" 때문에 금액이 단위만큼
    // 부풀어 오른다(반올림은 value 에 1000, 내림은 10000 을 담고 있어 각각 1,000배·1만배).
    // 스코어카드엔 이 연산이 없으므로 그 항목은 아예 버린다.
    // ⚠️ round 만 걸러 두면 floor 가 그대로 통과해 ×10,000 이 된다 — 반드시 함께 판정한다.
    // 그 밖의 알 수 없는 값은 기존 동작(곱하기)을 그대로 둔다.
    if (isStepOp(o.op)) continue;
    const op = allowedOps.includes(o.op as CustomFormulaOp) ? (o.op as CustomFormulaOp) : "*";
    const value = typeof o.value === "number" && Number.isFinite(o.value) ? o.value : 0;
    const unit = allowedUnits.includes(o.unit as CustomFormulaUnit) ? (o.unit as CustomFormulaUnit) : "number";
    const columnKey = typeof o.columnKey === "string" ? o.columnKey : undefined;
    const item: CustomFormulaItem = { op, value, unit };
    if (columnKey) item.columnKey = columnKey;
    out.push(item);
  }
  return out;
}

export function parseScoreCards(raw: unknown): ScoreCardDef[] | null {
  if (!Array.isArray(raw)) return null;
  const allowedColors: ScoreCardColor[] = ["gray", "blue", "yellow", "green", "purple", "red"];
  const result: ScoreCardDef[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = typeof o.id === "string" && o.id ? o.id : makeScoreCardId();
    const label = typeof o.label === "string" ? o.label : "";
    const color = (allowedColors.includes(o.color as ScoreCardColor) ? o.color : "gray") as ScoreCardColor;
    const f = (o.formula && typeof o.formula === "object") ? (o.formula as Record<string, unknown>) : {};
    const plus = Array.isArray(f.plus) ? (f.plus as unknown[]).filter((x): x is string => typeof x === "string") : [];
    const minus = Array.isArray(f.minus) ? (f.minus as unknown[]).filter((x): x is string => typeof x === "string") : [];
    // 직접 수식 3 슬롯 — 미정의면 빈 배열로 두고, 비어 있으면 결과 객체에서 제외 (불필요한 키 차단)
    const custom = parseCustomItems(f.custom);
    const plusCustom = parseCustomItems(f.plusCustom);
    const minusCustom = parseCustomItems(f.minusCustom);
    const formula: ScoreCardDef["formula"] = { plus, minus };
    if (custom.length > 0) formula.custom = custom;
    if (plusCustom.length > 0) formula.plusCustom = plusCustom;
    if (minusCustom.length > 0) formula.minusCustom = minusCustom;
    result.push({ id, label, color, formula });
  }
  return result;
}

export type TierData = {
  id: string;
  label: string;
  /** 차수 카드가 속한 세부 섹션 식별값. 없으면 첫 번째 세부 섹션 자동 배정 (호환). */
  _subSectionId?: string;
} & Record<string, string | number | null | undefined>;

// ── 수식 칸 수동 수정(관리자 override) ──────────────────────────────────
// 관리자가 수식 계산값 대신 손으로 넣은 값은 차수 객체 안 "_ovr_<칸키>" 로 저장된다.
// 이 키가 있으면 evalFormulaForTier 가 수식을 계산하지 않고 이 값을 그대로 돌려주므로
// 카드 화면·정산 파이프라인·표 연동이 전부 같은 값을 본다. 복원 = 키 삭제.
export const TIER_OVERRIDE_PREFIX = "_ovr_";
// ERP's approved formula revision. Values stay in their ordinary field so partner
// projections can remove hidden amounts without leaking them through metadata.
export const TIER_MANAGED_PREFIX = "_cf_";
const managedFieldKey = (key: string) => !!key && !key.startsWith("_") && !["id", "label", "constructor", "prototype"].includes(key);
const managedNumber = (value: unknown): number | null => {
  if (typeof value !== "number" && typeof value !== "string") return null;
  if (typeof value === "string" && !value.trim()) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

export function getManagedTierValue(tier: TierData, fieldKey: string): number | null | undefined {
  if (!managedFieldKey(fieldKey)) return undefined;
  const revision = tier[TIER_MANAGED_PREFIX + fieldKey];
  if (typeof revision !== "string" || !revision) return undefined;
  const value = tier[fieldKey];
  return managedNumber(value);
}

// ── 정산 기준표 계산 기록(정확히 하나 방식) ──
// 서버가 저장 때 칸마다 남기는 결과 기록. 목록·카드가 다시 계산하지 않고 그대로 읽는다. 계산 입력이 아니다(엔진은 읽지 않음).
//   _fs_<칸키>  = 계산한 때(글자)   _fsr_<칸키> = 비운 이유(글자)   _fsb_<칸키> = 적용한 기준표 줄(글자, 예: "정부지원금 13번 행")   _fsk_<칸키> = 기존 값 유지 사유(글자)
export const TIER_FEE_STAMP_PREFIX = "_fs_";
export const TIER_FEE_REASON_PREFIX = "_fsr_";
export const TIER_FEE_BASIS_PREFIX = "_fsb_";
export const TIER_FEE_KEPT_PREFIX = "_fsk_";

/** conditionValues 에 이 키를 true 로 넣으면 정확히 하나 방식이 저장된 계산 기록을 무시하고 다시 계산한다(서버 전용). */
export const FEE_LIVE_KEY = "__fsLive";

export interface StoredFeeResult { computedAt?: string; reason?: string; basis?: string }

/** 차수에 저장된 계산 기록. 없으면 빈 객체. */
export function readStoredFeeResult(tier: TierData, fieldKey: string): StoredFeeResult {
  const pick = (prefix: string): string | undefined => {
    const v = tier[prefix + fieldKey];
    return typeof v === "string" && v ? v : undefined;
  };
  const out: StoredFeeResult = {};
  const computedAt = pick(TIER_FEE_STAMP_PREFIX), reason = pick(TIER_FEE_REASON_PREFIX), basis = pick(TIER_FEE_BASIS_PREFIX);
  if (computedAt) out.computedAt = computedAt;
  if (reason) out.reason = reason;
  if (basis) out.basis = basis;
  return out;
}

export function overrideKeyOf(fieldKey: string): string {
  return TIER_OVERRIDE_PREFIX + fieldKey;
}

/** 차수에 저장된 수동 수정값. 없거나 숫자로 못 읽으면 null. */
export function getTierOverride(tier: TierData, fieldKey: string): number | null {
  const raw = tier[overrideKeyOf(fieldKey)];
  const num = typeof raw === "number" ? raw : typeof raw === "string" && raw !== "" ? Number(raw) : NaN;
  return Number.isFinite(num) ? num : null;
}

export const ORDINAL_KO = ["1차", "2차", "3차", "4차", "5차", "6차", "7차", "8차", "9차", "10차", "11차", "12차"];

export function makeEmptyTier(idx: number, fields: FieldDef[]): TierData {
  const ord = ORDINAL_KO[idx] || `${idx + 1}차`;
  const tier: TierData = {
    id: `tier-${idx + 1}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    label: `${ord} 정산`,
  };
  for (const f of fields) {
    // 수식 컬럼은 사람이 입력하지 않고 자동 계산되므로 저장값은 비워둠(null).
    tier[f.key] = (f.type === "number" || f.type === "percent" || f.type === "formula") ? null : "";
  }
  return tier;
}

export function makeDefaultTiers(fields: FieldDef[]): TierData[] {
  // 기본 차수 1개만. 필요 시 + 차수 추가 버튼으로 확장
  return [makeEmptyTier(0, fields)];
}

export function parseTiers(raw: unknown, fields: FieldDef[]): TierData[] {
  if (!raw) return makeDefaultTiers(fields);
  let arr: unknown;
  if (typeof raw === "string") {
    try { arr = JSON.parse(raw); } catch { return makeDefaultTiers(fields); }
  } else { arr = raw; }
  if (!Array.isArray(arr) || arr.length === 0) return makeDefaultTiers(fields);

  return arr.map((t, i): TierData => {
    const ord = ORDINAL_KO[i] || `${i + 1}차`;
    const item = (t || {}) as Record<string, unknown>;
    const tier: TierData = {
      id: typeof item.id === "string" ? item.id : `tier-${i + 1}-${i}`,
      label: typeof item.label === "string" ? item.label : `${ord} 정산`,
    };
    for (const f of fields) {
      const v = item[f.key];
      // 수식 컬럼은 화면에서 매번 다시 계산 — 저장값은 신뢰하지 않고 null 로 둠.
      if (f.type === "number" || f.type === "percent" || f.type === "formula") {
        tier[f.key] = typeof v === "number" ? v : (v === null || v === undefined || v === "" ? null : Number(v) || null);
      } else {
        tier[f.key] = typeof v === "string" ? v : "";
      }
    }
      // 수동 수정값(_ovr_*) 보존 — 카드가 읽고 다시 저장할 때 증발하지 않게.
      // ⚠️ 칸 정의(fields)에 걸지 않고 접두사로 보존한다: 카드 첫 렌더는 정의가 아직
      // 안 와서 parseTiers(raw, []) 로 도는데, 그 사이 차수 추가·삭제 조작이 저장되면
      // 정의 기준 보존은 수동값을 통째로 증발시킨다(적대적 리뷰 심각2, 2026-08-19).
      // 정의가 지워진 잔재 키는 계산에서 안 읽히므로 남아 있어도 무해하다.
      for (const k of Object.keys(item)) {
        if (!k.startsWith(TIER_OVERRIDE_PREFIX)) continue;
        const ov = item[k];
        const num = typeof ov === "number" ? ov : typeof ov === "string" && ov !== "" ? Number(ov) : NaN;
        if (Number.isFinite(num)) tier[k] = num;
      }
    // 정산 기준표 계산 기록(_fs_*·_fsr_*·_fsb_*·_fsk_*) 보존 — 글자 값만. 정의가 아직 안 와도 접두사로 지킨다(_ovr_ 와 같은 이유).
    for (const key of Object.keys(item)) {
      if (
        !key.startsWith(TIER_FEE_STAMP_PREFIX) &&
        !key.startsWith(TIER_FEE_REASON_PREFIX) &&
        !key.startsWith(TIER_FEE_BASIS_PREFIX) &&
        !key.startsWith(TIER_FEE_KEPT_PREFIX)
      ) continue;
      const v = item[key];
      if (typeof v !== "string" || !v) continue;
      tier[key] = v;
      // 계산한 때(_fs_) 기록이 있는 칸은 정의가 아직 없어도 금액을 함께 지킨다 — 기록만 남고 금액이 빠진 채 저장되면
      // 그 칸은 서버가 다시 계산할 때까지 빈칸으로 읽힌다(_cf_ 와 같은 이유). 정의가 있는 칸은 위 칸 루프가 이미 옮겼다.
      if (!key.startsWith(TIER_FEE_STAMP_PREFIX)) continue;
      const fieldKey = key.slice(TIER_FEE_STAMP_PREFIX.length);
      if (!managedFieldKey(fieldKey) || fields.some(f => f.key === fieldKey)) continue;
      tier[fieldKey] = managedNumber(item[fieldKey]);
    }
    // Also preserve values while definitions are loading. A missing projected
    // partner amount remains null; it must never fall back to the legacy formula.
    for (const key of Object.keys(item)) {
      if (!key.startsWith(TIER_MANAGED_PREFIX) || typeof item[key] !== "string" || !item[key]) continue;
      const fieldKey = key.slice(TIER_MANAGED_PREFIX.length);
      if (!managedFieldKey(fieldKey)) continue;
      const field = fields.find(f => f.key === fieldKey);
      if (field && field.type !== "number" && !(field.type === "formula" && (!field.formulaResult || field.formulaResult === "number"))) continue;
      tier[key] = item[key] as string;
      const raw = item[fieldKey];
      tier[fieldKey] = managedNumber(raw);
    }
    return tier;
  });
}

export function relabelTiers(tiers: TierData[]): TierData[] {
  return tiers.map((t, i) => ({ ...t, label: `${ORDINAL_KO[i] || `${i + 1}차`} 정산` }));
}

export function generateFieldKey(label: string, existing: FieldDef[]): string {
  const base = label.trim().replace(/\s+/g, "_") || "field";
  let key = base;
  let n = 1;
  const used = new Set(existing.map((f) => f.key));
  while (used.has(key)) {
    n += 1;
    key = `${base}_${n}`;
  }
  return key;
}

// ── 수식 컬럼 계산 (순수 함수 — 화면/앱과 무관) ──
// 수식 컬럼이 참조로 쓸 수 있는 컬럼 타입인지 (글자·날짜 컬럼은 계산에 못 씀).
export function isNumericFieldType(type: FieldType): boolean {
  return type === "number" || type === "percent" || type === "formula";
}

// 위에서부터 처음 맞는 규칙 고르기 — 식과 함께 그 규칙의 cond.rules 안 원래 번호를 돌려준다(기본식이면 []).
// resolveConditionalFormula 와 evalFormulaForTierDetailed(첫 일치 모드)가 이 한 곳을 같이 쓴다.
function pickFirstConditional(
  field: FieldDef,
  test: (c: ConditionClause) => { r: CondTri; blocked?: FormulaBlock },
): { terms: FormulaTerm[] | undefined; ruleIdx: number[]; blocked?: FormulaBlock } {
  const cond = field.conditional;
  if (!cond || !Array.isArray(cond.rules) || cond.rules.length === 0) return { terms: field.formula, ruleIdx: [] };
  for (let i = 0; i < cond.rules.length; i++) {
    const rule = cond.rules[i];
    if (!rule || !Array.isArray(rule.formula)) continue;
    const clauses = condClausesOf(cond, rule);
    if (clauses.length === 0) continue;
    const isOr = rule.combine === "or";
    let decisive = false;
    let blocked: FormulaBlock | undefined;
    for (const clause of clauses) {
      const result = test(clause);
      // OR의 참·AND의 거짓이 나오면 다른 절의 막힘은 선택에 영향을 주지 않는다.
      if (result.r === (isOr ? "T" : "F")) { decisive = true; break; }
      if (!blocked && result.r === "U") blocked = result.blocked;
    }
    if (decisive) {
      if (isOr) return { terms: rule.formula, ruleIdx: [i] };
      continue;
    }
    if (blocked) return { terms: undefined, ruleIdx: [i], blocked };
    if (!isOr) return { terms: rule.formula, ruleIdx: [i] };
  }
  return { terms: field.formula, ruleIdx: [] };
}

// 조건별 식 고르기 — 규칙마다 leftKey 칸 값과 right(글자/다른 칸) 를 "같음" 비교. 먼저 맞는 규칙의 식.
//   getValue(key): 그 키의 값을 돌려줌(정산정보 칸 우선, 없으면 기본정보 평면 — 호출부가 구성).
//   매칭: 양쪽을 글자로 보고, 다중값(배열/콤마·줄바꿈)은 공통 값 하나라도 있으면 일치. 빈 값은 매칭 안 함.
//   옛 형식(conditionFieldKey + whenValue)도 흡수.
//   ⚠️ conditional.match 는 여기서 보지 않는다 — 이 함수는 "첫 일치" 전용이다.
//      match="all"(맞는 조건을 모두 봄)은 evalFormulaForTierDetailed 가 처리한다.
export function resolveConditionalFormula(
  field: FieldDef,
  getValue: (key: string) => unknown,
): FormulaTerm[] | undefined {
  return pickFirstConditional(field, (c) => {
    if (c.right.kind === "text" && condValuesOf(c.right.value).length === 0) return { r: "F" };
    const left = getValue(c.leftKey);
    const rv = c.right.kind === "field" ? getValue(c.right.key) : c.right.value;
    return { r: condMatches(c.op ?? "eq", left, rv) ? "T" : "F" };
  }).terms;
}

// 이 formula 칸의 계산 결과가 (차수 밖 평면 기본정보에서) 달라질 수 있는 "의존 평면 칸 키"들.
//  - 조건부 수식: 각 규칙 조건 칸(leftKey·clauses[].leftKey·field-kind 오른쪽 key)·옛 conditionFieldKey
//  - 날짜 수식: dateFormula.baseKey
//  - leftKey/baseKey 가 또 다른 (차수) 수식 칸을 가리키면 그 칸 의존까지 재귀 수집(seen 순환 차단).
// 수식 항(term)의 columnKey 는 차수 안 값이라 평면 의존 아님 → 제외.
// (저장 경로가 "조건/기준 칸 단독 저장"을 감지해 연결 표값을 재계산할 때 쓴다.)
export function formulaDependencyKeys(
  field: FieldDef,
  fields: FieldDef[] = [],
  seen: ReadonlySet<string> = new Set<string>(),
): string[] {
  if (seen.has(field.key)) return [];
  const nextSeen = new Set(seen);
  nextSeen.add(field.key);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const out = new Set<string>();
  const addDep = (k: string | undefined | null) => {
    if (!k || typeof k !== "string") return;
    out.add(k);
    const ref = byKey.get(k);
    if (ref && ref.type === "formula" && ref.key !== field.key) {
      for (const d of formulaDependencyKeys(ref, fields, nextSeen)) out.add(d);
    }
  };
  const cond = field.conditional;
  if (cond && Array.isArray(cond.rules)) {
    if (cond.conditionFieldKey) addDep(cond.conditionFieldKey);
    for (const rule of cond.rules) {
      if (!rule) continue;
      const clauses: ConditionClause[] =
        Array.isArray(rule.clauses) && rule.clauses.length > 0
          ? rule.clauses
          : rule.leftKey || cond.conditionFieldKey
            ? [{
                leftKey: (rule.leftKey ?? cond.conditionFieldKey) as string,
                right: rule.right ?? { kind: "text", value: rule.whenValue ?? "" },
                op: rule.op ?? "eq",
              }]
            : [];
      for (const c of clauses) {
        if (!c) continue;
        addDep(c.leftKey);
        if (c.right && c.right.kind === "field") addDep(c.right.key);
      }
    }
  }
  const df = field.dateFormula as { baseKey?: unknown } | undefined;
  if (df && typeof df.baseKey === "string" && df.baseKey) addDep(df.baseKey);
  return [...out];
}

// 부호 대칭 반올림 — JS 의 Math.round(-1500/1000) 은 -1 이라 음수에서 어긋난다.
function roundToStep(v: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return v;   // 0·음수·NaN 이면 손대지 않는다
  const sign = v < 0 ? -1 : 1;
  return sign * Math.round(Math.abs(v) / step) * step;
}

// 부호 대칭 내림(절사) — 절댓값을 내린 뒤 부호를 되돌린다. 즉 0 쪽으로 버린다.
// "만원 미만 절사"의 통상 의미가 이것이다. Math.floor 를 그대로 쓰면 음수가 -∞ 쪽으로
// 내려가(-1,000원이 -10,000원이 된다) '절사'와 어긋난다.
function floorToStep(v: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return v;   // 0·음수·NaN 이면 손대지 않는다
  const sign = v < 0 ? -1 : 1;
  // ⚠️ 몫을 0.005원 어림으로 정리한 뒤 내린다 — 이 줄이 없으면 돈이 깎인다.
  // 컴퓨터의 소수 계산은 딱 떨어지는 금액도 아주 조금 모자라게 만든다:
  // 700,000 × 70% 는 490,000 이 아니라 489,999.99999999994 로 나온다.
  // 그대로 내리면 만원이 통째로 사라진다(금액×비율 28,000개 조합 중 714개에서 재현).
  // 반올림(roundToStep)은 이 오차를 스스로 삼키지만, 내림은 경계에서 그대로 떨어진다.
  // 진짜로 1원이라도 모자란 금액은 이 정리에 안 걸리므로 의도대로 내려간다.
  const q = Math.round((Math.abs(v) / step) * 1e6) / 1e6;
  return sign * Math.floor(q) * step;
}

// 항 사슬을 순차 계산(왼→오, 우선순위 없음). 묶음(group) 안에서도 재사용한다.
// operand: 한 항의 값과 "실제 입력이 있었는지". (group 항은 호출부 operand 가 재귀 처리)
function evalTermChain(
  terms: FormulaTerm[],
  operand: (t: FormulaTerm) => { v: number; has: boolean },
): { v: number; has: boolean } {
  // 곱셈·나눗셈에 빈칸이 끼면 그 구간은 '계산 불가'. NO.132: 옛 경정청구 업체는 수수료율 칸
  // 자체가 없어(옛 노션 DB에 없던 항목) 환급액 × 빈칸 = 0 이 되어 "수수료 0원"이라는 틀린
  // 사실이 보였다. 빈칸은 '아직 안 정해짐'이지 '0'이 아니므로 null(화면 '-')이 맞다.
  //
  // ★계산 불가는 '사슬 전체'가 아니라 '그 구간'까지만이다(코드리뷰 F1·F2).
  //   `금액×빈비율 + 7` 처럼 뒤에 실제 값이 오면 더하기 앞의 죽은 구간만 버리고 7 을 살린다 —
  //   "합계는 있는 것만 더한다"는 기존 원칙과 맞추기 위함. 그래야 묶음으로 쓴 `(금액×빈칸)+7`
  //   과 평면으로 쓴 `금액×빈칸+7` 이 같은 값을 낸다(종전엔 7 vs '-' 로 갈렸다).
  let cur = 0;
  let curHas = false;  // 지금 살아있는 누적값이 '실제 입력'에 근거하는가
  let dead = false;    // 지금 구간이 계산 불가인가 (다음 더하기·빼기에서 버려진다)
  for (let i = 0; i < terms.length; i++) {
    if (isStepOp(terms[i].op)) {
      // 반올림·내림은 '입력'이 아니라 '연산'이다. operand 를 부르지 않으므로
      // curHas·dead 가 그대로 유지된다 → 빈 차수는 계속 '-', 죽은 구간은 계속 죽은 채.
      //
      // 첫 항이면 시작값이 없으니 아무것도 안 한다(손으로 쓴 데이터 대비).
      // ⚠️ 이때 '다음 항이 시작값으로 승격되지는 않는다' — 그 항의 op 가 그대로 쓰인다.
      //    편집 화면은 첫 항 op 를 늘 "+" 로 저장하므로 화면으로는 만들 수 없는 모양이다.
      if (i > 0) {
        const step = typeof terms[i].value === "number" ? terms[i].value! : 0;
        cur = terms[i].op === "floor" ? floorToStep(cur, step) : roundToStep(cur, step);
      }
      continue;
    }
    const { v, has } = operand(terms[i]);
    if (i === 0) { cur = v; curHas = has; continue; }
    const op = terms[i].op;
    if (op === "+" || op === "-") {
      const signed = op === "+" ? v : -v;
      if (dead) { cur = signed; curHas = has; dead = false; } // 죽은 구간 버리고 새로 시작
      else { cur += signed; curHas = curHas || has; }
    } else if (op === "*") {
      if (!has || !curHas) dead = true;
      cur *= v; curHas = true;
    } else if (op === "/") {
      if (!has || !curHas) dead = true;
      cur = v === 0 ? cur : cur / v; // 0 으로 나누기 안전 처리
      curHas = true;
    }
  }
  return { v: cur, has: curHas && !dead };
}

// ── 계산 막힘 (모든 조건의 결과 충돌·누락과 수식 참조의 막힘) ──
// 맞는 조건이 둘 이상인데 결과가 다르거나, 날짜 칸이 비어 어느 조건이 맞는지 몰라 결과를 못 정하면
// 그 칸을 자동 계산하지 않는다(value=null + blocked). 수식 칸을 참조하는 다른 칸도 같은 이유로 막힌다
// (막힌 칸을 0 으로 읽어 틀린 금액을 만들지 않기 위해). 참조로 번질 때 객체는 그대로 넘겨 from 을 유지한다.
export type FormulaBlock =
  | { kind: "conflict"; from: string; ruleIdx: number[] }   // 맞는 조건 둘 이상·결과 다름
  | { kind: "missing"; from: string; keys: string[] }       // 비어 있는 칸 때문에 결과를 못 정함
  | { kind: "basis"; from: string; reason: string };        // 정산 기준표 판정(정확히 하나)이 정한 이유 — 문구 그대로 보인다
// from = 그 막힘을 정한 수식 칸의 key.

export interface FormulaEvalDetail {
  value: number | null;
  /** 있으면 value 는 null. */
  blocked?: FormulaBlock;
  /** 계산에 쓴 규칙의 cond.rules 안 원래 번호(0부터). 기본식이면 []. 직접 입력·관리 값·순환이면 없음. */
  ruleIdx?: number[];
  /** 정확히 하나 방식에서 맞은 줄의 정산 기준표 번호(rule.basisRow). 막혀도 맞은 줄이 하나로 정해졌으면 담는다. */
  basisRow?: number;
}

/** 막힌 칸에 값 대신 보여 줄 짧은 표시. 자세한 사유는 formulaBlockMessage. */
export const FORMULA_BLOCK_TAG = "계산 안 함";

// 받침 있으면 "이", 없으면 "가", 한글이 아니면 "이(가)".
function josaIGa(text: string): string {
  const code = text ? text.charCodeAt(text.length - 1) : 0;
  if (code < 0xac00 || code > 0xd7a3) return "이(가)";
  return (code - 0xac00) % 28 !== 0 ? "이" : "가";
}

/** 막힘 사유를 화면 문구로. labelOf: 칸 key → 이름표(없으면 key 를 그대로 씀). selfKey: 문구를 보이는 칸의 key. */
export function formulaBlockMessage(
  block: FormulaBlock,
  labelOf: (key: string) => string | null | undefined,
  selfKey?: string,
): string {
  if (block.kind === "basis") return block.reason;
  if (block.kind === "missing") {
    const names = block.keys.map((k) => labelOf(k)?.trim() || k).join("·");
    return `${names}${josaIGa(names)} 입력되지 않아 수수료 계산이 불가능합니다`;
  }
  // 다른 칸에서 번진 막힘이면 원래 칸 이름을 알린다.
  if (selfKey && block.from !== selfKey) {
    return `${labelOf(block.from)?.trim() || block.from}의 조건 결과가 달라 함께 계산하지 않았습니다`;
  }
  return "맞는 조건이 둘 이상인데 결과가 달라 수수료를 자동 계산하지 않았습니다";
}

// 두 계산 결과가 같은가 — 소수 계산 오차(700,000 × 70% = 489,999.99999999994)는 같은 금액으로 본다.
function sameFormulaResult(a: number, b: number): boolean {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false;
  if (a === b) return true;
  if (Number.isSafeInteger(a) && Number.isSafeInteger(b)) return false;
  return Math.abs(a - b) <= Math.min(1e-7, 8 * Number.EPSILON * Math.max(1, Math.abs(a), Math.abs(b)));
}

function sameFormulaValue(a: number | null, b: number | null): boolean {
  return a === null || b === null ? a === b : sameFormulaResult(a, b);
}

// 조건 절 하나의 판정 — 참(T)·거짓(F)·모름(U). 모름이면 빠진 칸(missing)과 막힌 칸의 막힘(causes)을 함께 가진다.
type CondTri = "T" | "F" | "U";
interface CondTriClause { r: CondTri; missing: string[]; causes: FormulaBlock[] }

// 한 차수(tier)에서 수식 컬럼(field)의 값을 계산한다.
//   - 숫자 컬럼: 저장값 그대로
//   - 퍼센트 컬럼/퍼센트 값: 0~1 비율로 환산 (10% → 0.1) — 곱셈이 자연스럽게 맞도록
//   - 수식 컬럼 참조: 재귀 계산 (순환 참조는 0 으로 차단)
// 반환: 계산된 "자연값". 입력이 하나도 없으면 null (화면에 "-" 표시).
// readBlock: 화면에서 읽을 수 없는 칸의 막힘을 실제 조회 때 전달한다. 생략하면 기존 동작 그대로다.
export function evalFormulaForTier(
  field: FieldDef,
  tier: TierData,
  fields: FieldDef[],
  seen: ReadonlySet<string> = new Set<string>(),
  conditionValues?: Record<string, unknown>,
  readBlock?: (field: FieldDef) => FormulaBlock | undefined,
): number | null {
  return evalFormulaForTierDetailed(field, tier, fields, seen, conditionValues, readBlock).value;
}

// evalFormulaForTier 의 상세판 — 값과 함께 막힘(blocked)·쓴 규칙 번호(ruleIdx)를 돌려준다.
//   - conditional.match 가 없거나 "first": 위에서 처음 맞는 조건의 식(옛 동작 그대로). 선택에 영향을 주는 참조 막힘은 보존한다.
//   - conditional.match === "all" (규칙이 하나 이상): 우선순위 없이 맞는 조건을 모두 본다.
//       맞는 조건(T)들의 결과가 다르면 conflict, 맞는지 모르는 조건(U — 날짜 칸이 빔 등)이 결과를
//       바꿀 수 있으면 missing 으로 막는다. 안 바뀌면(U 의 식 결과가 정한 값과 같으면) 막지 않는다.
// readBlock은 저장하지 않는 표시용 정보다. 명시적으로 막힌 자기 칸은 수동 수정값보다 먼저 확인한다.
export function evalFormulaForTierDetailed(
  field: FieldDef,
  tier: TierData,
  fields: FieldDef[],
  seen: ReadonlySet<string> = new Set<string>(),
  conditionValues?: Record<string, unknown>,
  readBlock?: (field: FieldDef) => FormulaBlock | undefined,
): FormulaEvalDetail {
  const blocked = readBlock?.(field);
  if (blocked) return { value: null, blocked };
  // 관리자 수동 수정값이 있으면 수식을 계산하지 않고 그 값을 쓴다.
  // 다른 수식 칸이 이 칸을 참조(재귀)할 때도 여기로 들어오므로 연쇄 반영이 자동이다.
  const manual = getTierOverride(tier, field.key);
  if (manual !== null) return { value: manual };
  const managed = getManagedTierValue(tier, field.key);
  if (managed !== undefined) return { value: managed };
  // 서버가 저장 때 남긴 계산 기록(_fs_<칸>)이 있으면 앱은 그대로 읽는다 — 집계·화면이 같은 값을 보게(수동값 다음 순위).
  // 정확히 하나 방식 칸과 그 칸을 이어 받는 나머지(위들리) 칸이 같은 기록을 쓴다. 옛 정의 차수에는 이 기록이 없어 동작이 그대로다.
  // 서버만 conditionValues[FEE_LIVE_KEY]=true 로 기록을 무시하고 다시 계산한다.
  if (conditionValues?.[FEE_LIVE_KEY] !== true) {
    const stored = readStoredFeeResult(tier, field.key);
    if (stored.computedAt) {
      if (stored.reason) return { value: null, blocked: { kind: "basis", from: field.key, reason: stored.reason }, ruleIdx: [] };
      return { value: managedNumber(tier[field.key]) }; // 공백 글자는 0원이 아니라 빈칸
    }
  }
  if (seen.has(field.key)) return { value: null }; // 순환 참조 차단 (조건 평가에서 자기 칸 참조 대비 먼저)
  const nextSeen = new Set(seen);
  nextSeen.add(field.key);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  // 조건 비교용 값 조회: 정산정보 칸(수식 칸이면 계산값, 그 외 저장값) 우선 → 없으면 기본정보 평면 값.
  // 수식 칸이 막혔으면 값은 null 이고 막힘을 함께 돌려준다.
  const readCond = (key: string): { value: unknown; blocked?: FormulaBlock } => {
    const ref = byKey.get(key);
    const blocked = ref ? readBlock?.(ref) : undefined;
    if (blocked) return { value: null, blocked };
    if (ref && ref.type === "formula") {
      if (ref.formulaResult === "date") {
        return { value: evalDateFormulaForTier(ref, tier, fields, nextSeen, conditionValues) };
      }
      const d = evalFormulaForTierDetailed(ref, tier, fields, nextSeen, conditionValues, readBlock);
      return d.blocked ? { value: d.value, blocked: d.blocked } : { value: d.value };
    }
    const tv = ref ? tier[key] : undefined;
    if (tv !== undefined && tv !== null && tv !== "") return { value: tv };
    return { value: conditionValues?.[key] };
  };

  // 식 하나를 계산 — 규칙 식마다 따로 막힘을 추적한다. 수식 칸을 참조하는 항(묶음 안 포함)이 막혀 있으면
  // 그 식 전체가 막힌다(처음 막힘만 기록). 값이 없는(막히지 않은) 참조는 지금처럼 { v: 0, has: false }.
  //   strict(정확히 하나 방식): 식에 쓰는 칸이 하나라도 비어 있으면 있는 것만으로 부분 계산하지 않고 missing 으로 막는다.
  const evalTerms = (terms: FormulaTerm[] | undefined, strict = false): { value: number | null; blocked?: FormulaBlock } => {
    if (!Array.isArray(terms) || terms.length === 0) return { value: null };
    const track: { blocked?: FormulaBlock; missing: string[] } = { missing: [] };
    const miss = (key: string | undefined) => {
      if (strict && key && !track.missing.includes(key)) track.missing.push(key);
    };
    // 한 항의 값 + "실제 입력이 있었는지" 반환
    const operand = (t: FormulaTerm): { v: number; has: boolean } => {
      if (t.unit === "group") {
        const inner = Array.isArray(t.terms) ? t.terms : [];
        if (inner.length === 0) return { v: 0, has: false };
        const r = evalTermChain(inner, operand); // 묶음 안 먼저 계산
        return r.has ? { v: r.v, has: true } : { v: 0, has: false };
      }
      if (t.unit === "number") {
        const v = typeof t.value === "number" && Number.isFinite(t.value) ? t.value : 0;
        return { v, has: true };
      }
      if (t.unit === "percent") {
        const v = typeof t.value === "number" && Number.isFinite(t.value) ? t.value : 0;
        return { v: v / 100, has: true };
      }
      // unit === "column"
      const ref = t.columnKey ? byKey.get(t.columnKey) : undefined;
      if (!ref) { miss(t.columnKey); return { v: 0, has: false }; }
      if (ref.type === "formula") {
        const d = evalFormulaForTierDetailed(ref, tier, fields, nextSeen, conditionValues, readBlock);
        if (d.blocked) {
          if (!track.blocked) track.blocked = d.blocked;
          return { v: 0, has: false };
        }
        if (d.value === null) { miss(ref.key); return { v: 0, has: false }; }
        return { v: d.value, has: true };
      }
      const blocked = readBlock?.(ref);
      if (blocked) {
        if (!track.blocked) track.blocked = blocked;
        return { v: 0, has: false };
      }
      const raw = tier[ref.key];
      if (raw === null || raw === undefined || raw === "") { miss(ref.key); return { v: 0, has: false }; }
      const num = typeof raw === "number" ? raw : Number(raw);
      if (!Number.isFinite(num)) { miss(ref.key); return { v: 0, has: false }; }
      const scaled = ref.type === "percent" ? num / 100 : num;
      // 환불 차수카드: 기준금액칸에 negateOnRead 가 붙으면 계산할 때만 음수로 읽는다(저장값·화면은 그대로).
      // scaled !== 0 가드: 저장값이 0이면 뒤집어도 -0 이 되어 "-0원"으로 보이는 표시 버그 방지.
      return { v: ref.negateOnRead && scaled !== 0 ? -scaled : scaled, has: true };
    };
    const result = evalTermChain(terms, operand);
    if (track.blocked) return { value: null, blocked: track.blocked };
    if (track.missing.length > 0) return { value: null, blocked: { kind: "missing", from: field.key, keys: track.missing } };
    if (!result.has || !Number.isFinite(result.v)) return { value: null };
    return { value: result.v };
  };

  const cond = field.conditional;
  // 조건 절 판정. 비교 쪽 칸이 막힌 수식 칸이면 모름(원인 = 그 막힘).
  // 모든 조건 보기의 크기 비교(gte·lte)는 빈 칸이면 모름. 첫 일치는 일반 빈 칸을 옛 동작대로 거짓으로 본다.
  // 그 밖의 비교(같음·다름·포함·미포함)는 빈 값이면 지금처럼 거짓.
  const evalClause = (c: ConditionClause): CondTriClause => {
    const op = c.op ?? "eq";
    const isRange = op === "gte" || op === "lte";
    // 빈 직접 글자는 왼쪽 칸의 누락·막힘과 관계없이 거짓이다.
    if (c.right.kind === "text" && condValuesOf(c.right.value).length === 0) {
      return { r: "F", missing: [], causes: [] };
    }
    // 크기 비교가 불가능한 직접값도 왼쪽 값을 기다릴 필요 없이 거짓이다.
    if (c.right.kind === "text" && isRange && !condComparable(condAsText(c.right.value))) {
      return { r: "F", missing: [], causes: [] };
    }
    const left = readCond(c.leftKey);
    const right: { value: unknown; blocked?: FormulaBlock } =
      c.right.kind === "field" ? readCond(c.right.key) : { value: c.right.value };
    // 막힘으로 생긴 null은 일반 빈값이 아니다. 일반 빈값이 거짓을 확정하면 반대쪽 막힘은 무관하다.
    const leftEmpty = !left.blocked && condValuesOf(left.value).length === 0;
    const rightEmpty = !right.blocked && condValuesOf(right.value).length === 0;
    // 읽은 값이 비지 않고 비교 불가이면 반대쪽 빈값·막힘과 무관하게 거짓을 확정한다.
    if (isRange && (
      (!left.blocked && !leftEmpty && condComparable(condAsText(left.value)) === null) ||
      (!right.blocked && !rightEmpty && condComparable(condAsText(right.value)) === null)
    )) return { r: "F", missing: [], causes: [] };
    const missingRange = cond?.match === "all" && isRange;
    if (!missingRange && (leftEmpty || rightEmpty)) return { r: "F", missing: [], causes: [] };
    const missing: string[] = [];
    const causes: FormulaBlock[] = [];
    if (left.blocked) causes.push(left.blocked);
    if (right.blocked) causes.push(right.blocked);
    if (missingRange) {
      if (leftEmpty) missing.push(c.leftKey);
      if (c.right.kind === "field" && rightEmpty) {
        missing.push(c.right.key);
      }
    }
    if (missing.length > 0 || causes.length > 0) return { r: "U", missing, causes };
    return { r: condMatches(op, left.value, right.value) ? "T" : "F", missing, causes };
  };

  // ── 정확히 하나 (정산 기준표) ── 상세 규칙은 exactly-one.ts.
  if (cond && cond.match === "exactlyOne" && Array.isArray(cond.rules)) {
    const basis = (reason: string, ruleIdx: number[] = []): FormulaEvalDetail =>
      ({ value: null, blocked: { kind: "basis", from: field.key, reason }, ruleIdx });
    // 1) 서버가 앞서 정한 막힘(컨설턴트 확인 등)
    for (const k of cond.guardKeys ?? []) {
      const g = conditionValues?.[k];
      if (typeof g === "string" && g.trim()) return basis(g.trim());
    }
    // 2) 막을 기준 금액(계약금 1,100,000 등) — 줄 판정과 무관한 입력 오류
    for (const bv of cond.blockedValues ?? []) {
      const ref = byKey.get(bv.columnKey);
      if (!ref) continue;
      const n = ref.type === "formula"
        ? evalFormulaForTierDetailed(ref, tier, fields, nextSeen, conditionValues, readBlock).value
        : (tier[ref.key] === null || tier[ref.key] === undefined || tier[ref.key] === "" ? null : Number(tier[ref.key]));
      if (n !== null && Number.isFinite(n) && bv.values.some((v) => sameFormulaResult(v, n))) return basis(bv.reason);
    }
    // 3) 줄마다 맞음·안 맞음·모름. 칸이 비면 emptyReasons 에 있는 칸만 모름, 나머지는 안 맞음.
    const oneClause = (c: ConditionClause): { r: CondTri; reason?: string; cause?: FormulaBlock } => {
      const op = c.op ?? "eq";
      if (c.right.kind === "text" && condValuesOf(c.right.value).length === 0) return { r: "F" };
      const left = readCond(c.leftKey);
      const right: { value: unknown; blocked?: FormulaBlock } =
        c.right.kind === "field" ? readCond(c.right.key) : { value: c.right.value };
      if (left.blocked) return { r: "U", cause: left.blocked };
      if (right.blocked) return { r: "U", cause: right.blocked };
      const emptyReason = cond.emptyReasons?.[c.leftKey];
      const unknown = (): { r: CondTri; reason?: string } => emptyReason ? { r: "U", reason: emptyReason } : { r: "F" };
      if (condValuesOf(left.value).length === 0) return unknown();
      if (condValuesOf(right.value).length === 0) return { r: "F" };
      if (op === "gte" || op === "lte") {
        const L = condComparable(condAsText(left.value));
        if (!L) return unknown();
        const R = condComparable(condAsText(right.value));
        if (!R || L.kind !== R.kind) return { r: "F" };
      }
      return { r: condMatches(op, left.value, right.value) ? "T" : "F" };
    };
    const rows: RowJudgement[] = [];
    for (let i = 0; i < cond.rules.length; i++) {
      const rule = cond.rules[i];
      if (!rule || !Array.isArray(rule.formula)) continue;
      const clauses = condClausesOf(cond, rule);
      if (clauses.length === 0) continue; // 조건이 없는 줄(옛 "그 외")은 어떤 입력에도 맞지 않는다
      const cs = clauses.map(oneClause);
      const has = (r: CondTri): boolean => cs.some((x) => x.r === r);
      const state: CondTri = rule.combine === "or"
        ? (has("T") ? "T" : has("U") ? "U" : "F")
        : (has("F") ? "F" : has("U") ? "U" : "T");
      const u = state === "U" ? cs.find((x) => x.r === "U") : undefined;
      rows.push({ idx: i, gid: rule.gid ?? `#${i}`, state, reason: u?.reason, cause: u?.cause });
    }
    const outcome = judgeExactlyOne(rows);
    if (outcome.kind === "duplicate") return basis(REASON_DUPLICATE, outcome.ruleIdx);
    if (outcome.kind === "unknown") {
      return outcome.cause
        ? { value: null, blocked: outcome.cause, ruleIdx: [] }
        : basis(outcome.reason);
    }
    if (outcome.kind === "none") return basis(REASON_NO_MATCH);
    const picked = cond.rules[outcome.idx];
    const done = evalTerms(picked.formula, true);
    // 식에 쓰는 칸이 비어 못 구하면 「○○ 확인 필요」 — 다른 값으로 대신하지 않는다.
    const blocked: FormulaBlock | undefined = done.blocked && done.blocked.kind === "missing" && done.blocked.from === field.key
      ? { kind: "basis", from: field.key, reason: `${done.blocked.keys.map((k) => byKey.get(k)?.label?.trim() || k).join("·")} 확인 필요` }
      : done.blocked;
    const detail: FormulaEvalDetail = blocked
      ? { value: null, blocked, ruleIdx: [outcome.idx] }
      : { value: done.value, ruleIdx: [outcome.idx] };
    if (typeof picked.basisRow === "number") detail.basisRow = picked.basisRow;
    return detail;
  }

  if (!cond || cond.match !== "all" || !Array.isArray(cond.rules) || cond.rules.length === 0) {
    // 첫 일치 — 일반 빈 값과 순서를 보존하고, 선택에 영향을 주는 하위 수식의 막힘만 넘긴다.
    const pick = pickFirstConditional(field, (c) => {
      const result = evalClause(c);
      return { r: result.r, blocked: result.causes[0] };
    });
    if (pick.blocked) return { value: null, blocked: pick.blocked, ruleIdx: pick.ruleIdx };
    return { ...evalTerms(pick.terms), ruleIdx: pick.ruleIdx };
  }

  // ── 모든 조건 보기 ──
  // 규칙마다 참·거짓·모름을 가린다. or: 참 하나면 참 → 모름 있으면 모름 → 거짓. and/미지정: 거짓 하나면 거짓 → 모름 → 참.
  const tRules: Array<{ idx: number; formula: FormulaTerm[] }> = [];
  const uRules: Array<{ idx: number; formula: FormulaTerm[]; missing: string[]; causes: FormulaBlock[] }> = [];
  for (let i = 0; i < cond.rules.length; i++) {
    const rule = cond.rules[i];
    if (!rule || !Array.isArray(rule.formula)) continue;
    const clauses = condClausesOf(cond, rule);
    if (clauses.length === 0) continue;
    const cs = clauses.map(evalClause);
    const has = (r: CondTri): boolean => cs.some((x) => x.r === r);
    const state: CondTri = rule.combine === "or"
      ? (has("T") ? "T" : has("U") ? "U" : "F")
      : (has("F") ? "F" : has("U") ? "U" : "T");
    if (state === "T") {
      tRules.push({ idx: i, formula: rule.formula });
    } else if (state === "U") {
      const us = cs.filter((x) => x.r === "U");
      uRules.push({
        idx: i,
        formula: rule.formula,
        missing: [...new Set(us.flatMap((x) => x.missing))],
        causes: us.flatMap((x) => x.causes),
      });
    }
  }
  const tIdx = tRules.map((r) => r.idx);

  // 1) 맞는 조건(T)마다 식 계산 — 하나라도 막히면 그 막힘(규칙 순서상 처음)으로 막는다.
  const tOut = tRules.map((r) => ({ idx: r.idx, ...evalTerms(r.formula) }));
  const tBlocked = tOut.find((o) => o.blocked);
  if (tBlocked) return { value: null, blocked: tBlocked.blocked, ruleIdx: tIdx };

  // 2) null도 결과다. 맞는 조건의 null/숫자가 다르면 우선순위로 고르지 않고 막는다.
  for (let i = 0; i < tOut.length; i++) {
    for (let j = i + 1; j < tOut.length; j++) {
      if (!sameFormulaValue(tOut[i].value, tOut[j].value)) {
        return {
          value: null,
          blocked: { kind: "conflict", from: field.key, ruleIdx: tIdx },
          ruleIdx: tIdx,
        };
      }
    }
  }

  // 3) 정한 값 — 맞는 조건이 있으면 그 결과, 하나도 없으면 기본식.
  let resolved: number | null;
  if (tRules.length > 0) {
    resolved = tOut[0].value;
  } else {
    const base = evalTerms(field.formula);
    if (base.blocked) return { value: null, blocked: base.blocked, ruleIdx: [] };
    resolved = base.value;
  }

  // 4) 맞는지 모르는 조건(U)이 결과나 충돌 여부를 바꿀 수 있는지 본다.
  //    오차 범위의 같음은 추이적이지 않으므로 U/T와 U/U의 모든 쌍을 대조한다. T가 없으면 기본식도 본다.
  //    U/U에서 같은 칸의 단일 gte/lte 조건이고 하한 > 상한인 쌍만 동시 성립 불가로 제외한다.
  //    막히지 않은 null끼리는 같다. null/숫자 차이와 후보 식의 막힘은 결과를 바꿀 수 있다.
  const exclusiveUnknownRules = (a: ConditionalRule, b: ConditionalRule): boolean => {
    const aClauses = condClausesOf(cond, a), bClauses = condClausesOf(cond, b);
    if (aClauses.length !== 1 || bClauses.length !== 1) return false;
    const A = aClauses[0], B = bClauses[0];
    if (A.leftKey !== B.leftKey || A.right.kind !== "text" || B.right.kind !== "text") return false;
    if (!((A.op === "gte" && B.op === "lte") || (A.op === "lte" && B.op === "gte"))) return false;
    const aBound = condComparable(condAsText(A.right.value)), bBound = condComparable(condAsText(B.right.value));
    if (!aBound || !bBound || aBound.kind !== bBound.kind) return false;
    const lower = A.op === "gte" ? aBound : bBound, upper = A.op === "lte" ? aBound : bBound;
    // condMatches와 같은 크기 비교로, 하한 > 상한인 단일 조건만 동시 성립 불가를 증명한다.
    return lower.kind === "date"
      ? String(lower.v).localeCompare(String(upper.v)) > 0
      : Number(lower.v) - Number(upper.v) > 0;
  };
  const uOut = uRules.map((u) => ({ u, ...evalTerms(u.formula) }));
  const changeable: Array<{ u: (typeof uRules)[number]; blocked?: FormulaBlock }> = [];
  for (const uv of uOut) {
    const { u } = uv;
    if (uv.blocked) { changeable.push({ u, blocked: uv.blocked }); continue; }
    const changesResult = tOut.length > 0
      ? tOut.some((t) => !sameFormulaValue(uv.value, t.value))
      : !sameFormulaValue(uv.value, resolved);
    const changesConflict = uOut.some((other) => !other.blocked && !sameFormulaValue(uv.value, other.value)
      && !exclusiveUnknownRules(cond.rules[u.idx], cond.rules[other.u.idx]));
    if (changesResult || changesConflict) changeable.push({ u });
  }

  // 5) 바꿀 수 있는 U 가 있으면 막는다 — 빠진 칸(규칙의 빠진 칸 → 원인 막힘의 빠진 칸 → 식 막힘의 빠진 칸, 중복 제거)을
  //    알리고, 빠진 칸이 하나도 없으면 처음 원인 막힘(conflict)을 그대로 넘긴다.
  if (changeable.length > 0) {
    const keys: string[] = [];
    const addKeys = (ks: string[]) => { for (const k of ks) if (!keys.includes(k)) keys.push(k); };
    for (const c of changeable) addKeys(c.u.missing);
    for (const c of changeable) for (const b of c.u.causes) if (b.kind === "missing") addKeys(b.keys);
    for (const c of changeable) if (c.blocked && c.blocked.kind === "missing") addKeys(c.blocked.keys);
    let block: FormulaBlock | undefined;
    if (keys.length > 0) {
      block = { kind: "missing", from: field.key, keys };
    } else {
      block = changeable.flatMap((c) => c.u.causes)[0] ?? changeable.find((c) => c.blocked)?.blocked;
    }
    if (block) return { value: null, blocked: block, ruleIdx: tIdx };
  }

  // 6) 막을 이유가 없다 — 정한 값.
  return { value: resolved !== null && Number.isFinite(resolved) ? resolved : null, ruleIdx: tIdx };
}

// 코드리뷰 Finding 3(Minor): 값을 "읽는" 자리(evalFormulaForTier operand, scaled !== 0 가드)는
// 저장값 자체가 0일 때만 -0 을 막는다. 항 사슬(evalTermChain)의 곱셈은 그 가드를 지나 -0 을 다시
// 만들 수 있다 — 예: 뒤집힌(음수) 기준금액 × 빈(0%) 요율 = -0. 발생지가 여러 곳이라 값 쪽에서
// 전부 막기보다, 화면에 찍히는 이 표시 헬퍼 한 곳에서 -0 을 0 으로 정규화해 모든 발생지를 커버한다.
function normalizeNegativeZero(n: number): number {
  return n === 0 ? 0 : n; // -0 === 0 은 true 라 이 비교로 -0 도 걸러져 +0 이 된다
}

// 수식 계산 결과를 표시 문자열로. number → "1,234,567원", percent → "12.5%".
export function formatFormulaResult(value: number | null, resultFormat?: FormulaResultFormat): string {
  if (value === null || !Number.isFinite(value)) return "";
  if (resultFormat === "percent") {
    const pct = normalizeNegativeZero(Math.round(value * 100 * 100) / 100); // 비율 → %, 소수점 최대 2자리
    return `${pct.toLocaleString("ko-KR")}%`;
  }
  const rounded = normalizeNegativeZero(Math.round(value));
  return `${rounded.toLocaleString("ko-KR")}원`;
}

// ── 날짜 수식 (결과 형식 "date") ──
export {
  parseDateFormula,
  evalDateFormulaForTier,
  parseISODate,
  toISO,
  addDays,
  addMonths,
  mondayOf,
} from "./date-formula";
export type {
  DateFormulaSpec,
  DateOffset,
  DateOffsetUnit,
  Weekday,
  YMD,
} from "./date-formula";

// ── 환불 차수카드 "계약 수식 따라가기" ──
export * from "./sign-safety";
export * from "./refund-follow";
