# 공용 디자인 부품 쓰는 법 (`@wedly/ui-shared/design`)

> 이 꾸러미는 **공개 저장소**에 있다. 그래서 BoardUI **무료(Free) 90개 항목만** 담는다. 유료(Pro) 부품은 ERP 비공개 저장소에만 둔다.

화면은 키트 이름이 없는 입구 `@wedly/ui-shared/design`만 쓴다. `@wedly/ui-shared/boardui`는 키트 원본이다. 앱 화면에서 직접 가져오면 디자인 점검(`kit-direct-import`)이 빌드를 막는다.

## 1. 앱 루트에 한 번만 연결한다

1. 앱의 `globals.css` 맨 위에 스타일 입구 한 줄을 둔다. 키트 CSS를 따로 불러오거나 복사하지 않는다.

```css
@import "@wedly/ui-shared/design/styles.css";
```

2. 루트 `layout.tsx`에 표식과 감싸개를 둔다. 루트는 Server Component로 둔다.

```tsx
import { WedlyDesignProvider } from "@wedly/ui-shared/design";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko" data-wedly-design="wedly">
      <body>
        <WedlyDesignProvider>{children}</WedlyDesignProvider>
      </body>
    </html>
  );
}
```

감싸개가 한국어 문구와 알림 자리를 함께 넣는다. `<Toaster />`를 따로 두지 않는다. 따로 두면 점검(`extra-toaster`)이 막는다.

## 2. 부품은 역할 주소로 가져온다

```tsx
import { Button } from "@wedly/ui-shared/design/button";
import { DataGrid } from "@wedly/ui-shared/design/data-grid";
import { DateRangePicker } from "@wedly/ui-shared/design/date-range-picker";
import { toast } from "@wedly/ui-shared/design/toast";
```

역할 이름은 `src/design/` 폴더의 파일 이름과 같다. ERP는 같은 역할을 `@/design/<역할>`에서 가져온다.

- **표 안에서 바로 고치기 (`DataGrid`)**: `columns`(`text | number | select`), `data`, `onDataChange`를 넘긴다. 칸 고치기·범위 선택·복사와 붙여넣기·되돌리기·요약(합계·평균·개수)이 동작한다.
- **기간 선택 (`DateRangePicker`)**: 두 달 달력과 빠른 선택 단추가 있다.
- **진행 알림을 완료 알림으로 바꾸기 (`toast`)**: `const id = toast("저장 중...", { duration: Infinity });` 뒤에 `toast.update(id, { title: "저장 완료", status: "success", duration: 3200 });`를 부른다.
