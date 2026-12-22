import { isCheckedValue } from "../../lib/checkbox-value";

/** 기본정보 변경 내역의 값 한 개를 글자로. 체크박스 칸은 true/false 글자 대신 체크/해제로 적는다(노션 43d7b6a9). */
export function formatBasicLogValue(value: unknown, isCheckbox: boolean): string {
  if (value == null || value === "") return "(빈값)";
  if (isCheckbox) return isCheckedValue(value) ? "체크" : "해제";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
