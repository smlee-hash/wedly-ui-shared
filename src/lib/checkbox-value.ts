/**
 * 체크 칸 저장값이 「체크」인지 — 표·상세창·엑셀이 모두 이 함수 하나로 판정한다(노션 43d7b6a9).
 *
 * 저장값은 true/false 와 글자 "true"/"false" 가 섞여 있다. 값의 참·거짓으로 보면 글자 "false" 가 체크로 보이고,
 * 눌렀을 때 뒤집는 방향도 어긋난다. true 와 글자 "true" 만 체크, 그 밖(빈칸 포함)은 모두 해제다.
 */
export function isCheckedValue(value: unknown): boolean {
  return value === true || value === "true";
}
