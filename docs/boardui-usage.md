# WEDLY BoardUI 무료 공용 부품 사용 가이드 (`@wedly/ui-shared/boardui`)

> 이 패키지는 **공개 저장소**(`smlee-hash/wedly-ui-shared`)에 있으므로 **BoardUI 무료(Free) 90개 항목만** 포함합니다.
> BoardUI Pro 53개 항목은 비공개 저장소(`wedly-erp/src/boardui-pro/`)에만 보관합니다.

## 1. 스타일 및 한국어 공급자 연결

앱의 루트 CSS(`globals.css`)에 `theme.css` · `typography.css` · `wedly-boardui-theme.css`를 불러온 뒤,
루트 레이아웃 또는 화면 영역을 `WedlyBoardUiProvider`로 감싸면 `useTemplateCopy()`를 사용하는 BoardUI 부품의 기본 영어 문구가 한국어로 자동 전환됩니다.

```tsx
import { WedlyBoardUiProvider } from "@wedly/ui-shared/boardui";

export function RootShell({ children }: { children: React.ReactNode }) {
  return <WedlyBoardUiProvider>{children}</WedlyBoardUiProvider>;
}
```

## 2. 배럴(`@wedly/ui-shared/boardui`)에서 바로 가져다 쓰는 핵심 부품

```tsx
import {
  DataGrid,
  DataTableExample,
  DatePicker,
  DateRangePicker,
  ComboBox,
  ComboBoxItem,
  NumberField,
  Toaster,
  toast,
  CommandPalette,
  CommandPaletteItem,
  StatCards,
  Button,
  Counter,
  Chip,
  StatusDot,
  ThemeToggle,
  WedlyLogoMark,
  WedlySelectionSummaryBar,
  formatWedlyCellValue,
} from "@wedly/ui-shared/boardui";
```

### 주요 사용 예시

- **엑셀형 인라인 편집 표 (`DataGrid`)**: `columns`(`text | number | select`), `data`, `onDataChange`를 넘기면 인라인 셀 편집·범위 선택·TSV 복사/붙여넣기·되돌리기(Undo/Redo)·요약(합계/평균/개수)이 동작합니다. 빈 셀 표시는 `formatWedlyCellValue(value)`(`—`)와 함께 사용합니다.
- **선택 줄 합계 + 일괄 작업 막대 (`WedlySelectionSummaryBar`)**: 표에서 선택한 줄들의 합계와 일괄 작업 버튼을 바로 붙입니다.
- **기간 선택 (`DateRangePicker`)**: 2개월 달력과 빠른 선택(`Today`, `Last week`, `This month`)을 제공합니다.
- **진행 → 완료 토스트 (`Toaster` + `toast`)**: 앱 루트에 `<Toaster />`를 한 번 두고 `const id = toast("저장 중...", { duration: Infinity }); toast.update(id, { title: "저장 완료", status: "success", duration: 3200 });`로 전환합니다.
- **깊은 경로 직접 가져오기**: 무료 90개 모든 부품은 `@wedly/ui-shared/boardui/components/...` 경로로도 직접 가져올 수 있습니다.
