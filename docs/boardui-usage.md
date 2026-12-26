# @wedly/ui-shared BoardUI 공용 부품 사용 안내 (NO.1100 §3 · §10)

> 원칙: BoardUI 무료 90개는 공개 공용 저장소(`@wedly/ui-shared/boardui/*`)에서 제공하고, BoardUI Pro 53개는 비공개 앱 저장소(`@/boardui-pro/*`)에서 제공한다. 모든 기본 문구는 `WedlyBoardUiProvider`를 통해 한국어로 자동 번역된다.

## 1. 앱 루트 감싸기 (한국어 사전 연결)

```tsx
import { WedlyBoardUiProvider } from "@wedly/ui-shared/boardui";

export function AppProviders({ children }: { children: React.ReactNode }) {
  return <WedlyBoardUiProvider>{children}</WedlyBoardUiProvider>;
}
```

## 2. 1차 핵심 7종 + 엑셀식 표(DataGrid) 사용 예

### (1) 목록 표 + 선택 줄 합계·일괄 작업 막대 (`DataTable`)

```tsx
import { WedlyDataTable } from "@wedly/ui-shared/boardui";

<WedlyDataTable
  rows={items}
  columns={columns}
  sumField="expectedFee"
  sumLabel="선택 예상 수수료 합계"
  bulkActions={[
    { id: "assign", label: "담당자 배정", onRun: (rows) => assignOwner(rows) },
    { id: "export", label: "엑셀 내보내기", onRun: (rows) => exportRows(rows) },
  ]}
/>
```

### (2) 엑셀식 표 — 칸 바로 고치기 · 범위 복사/붙여넣기 · 되돌리기 (`WedlyEditableGrid`)

```tsx
import { WedlyEditableGrid } from "@wedly/ui-shared/boardui";

<WedlyEditableGrid
  rows={rows}
  columns={[
    { key: "companyName", label: "사업장명", editable: true },
    { key: "fee", label: "예상 수수료", type: "currency", editable: true },
    { key: "rate", label: "수수료율", type: "percent", editable: true },
  ]}
  onChangeRows={(nextRows) => setRows(nextRows)}
/>
```

- 더블클릭 또는 Enter로 칸 바로 고치기, 드래그/Shift+화살표로 범위 선택, `Cmd/Ctrl+C`·`Cmd/Ctrl+V`로 탭 구분(TSV) 범위 복사·붙여넣기, `Cmd/Ctrl+Z`로 되돌리기, `Cmd/Ctrl+Shift+Z`로 다시 실행.
- 빈 값은 자동으로 `—` 표시, 숫자는 오른쪽 정렬 + `tabular-nums`.

### (3) 기간 고르기 — 「오늘·지난주·이번 달」 바로 고르기 + 달력 2개 (`DateRangePicker`)

```tsx
import { WedlyDateRangePicker } from "@wedly/ui-shared/boardui";

<WedlyDateRangePicker
  value={range}
  onChange={(nextRange) => setRange(nextRange)}
  presets={["today", "lastWeek", "thisMonth", "lastMonth", "thisQuarter"]}
/>
```

- 「지난주」 버튼 클릭 시 즉시 지난주 월~일 범위가 반영되며 달력 2개에서 확인 후 적용/취소 가능.

### (4) 여러 개 고르기 (`Combobox`)

```tsx
import { WedlyMultiCombobox } from "@wedly/ui-shared/boardui";

<WedlyMultiCombobox
  label="담당 컨설턴트"
  options={consultants}
  value={selectedIds}
  onChange={setSelectedIds}
  placeholder="이름으로 검색..."
/>
```

### (5) 숫자 입력 — 원·% 단위 (`NumberField`)

```tsx
import { WedlyNumberField } from "@wedly/ui-shared/boardui";

<WedlyNumberField label="예상 수수료" unit="원" value={fee} onChange={setFee} min={0} step={10000} />
<WedlyNumberField label="수수료율" unit="%" value={rate} onChange={setRate} min={0} max={100} step={0.5} />
```

### (6) 진행 → 결과 전환 알림 (`Toast`)

```tsx
import { wedlyToast } from "@wedly/ui-shared/boardui";

const id = wedlyToast.loading("알림톡을 발송하는 중입니다...");
try {
  await sendAlimtalk();
  wedlyToast.success(id, "알림톡 12건을 발송했습니다.");
} catch {
  wedlyToast.error(id, "발송에 실패했습니다.", { retryLabel: "다시 시도", onRetry: sendAlimtalk });
}
```

### (7) ⌘K 명령 찾기 창 (`CommandPalette`)

```tsx
import { WedlyCommandPalette } from "@wedly/ui-shared/boardui";

<WedlyCommandPalette
  items={commands}
  placeholder="업체명·화면·할 일을 검색하세요..."
  onSelect={(item) => router.push(item.href)}
/>
```

## 3. 실패·빈 상태·키보드 계약

- 모든 부품은 7종 상태(기본·마우스 올림·초점·누름·비활성·진행 중·오류)와 긴 한글·빈 값(`—`)·좁은 화면·키보드(Tab·Enter·Esc·화살표)·ARIA 레이블을 지원한다.
- 저장/전송 실패 시 입력값을 유지하고 인접 오류 문구와 다시 시도 동작을 제공한다.
