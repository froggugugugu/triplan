/**
 * 案件の色（枠とパレットで同じ色にする）。色そのものは `src/index.css` の
 * `--color-record-1〜6`（ライト／ダークの両方でコントラストを確かめてあるトークン）。
 * クラス名は Tailwind が拾えるよう、文字列を組み立てずに全部書いておく
 */
const RECORD_COLOR_CLASSES = [
  'bg-record-1',
  'bg-record-2',
  'bg-record-3',
  'bg-record-4',
  'bg-record-5',
  'bg-record-6',
] as const

/** 未分類の枠の色 */
export const UNCLASSIFIED_COLOR_CLASS = 'bg-muted'

/**
 * 案件id → 色クラスの対応を作る。並び（＝色）は渡された順で決まるので、
 * 呼び出し側は案件コード順など決定論的な順で渡す。7件目以降は色を繰り返す
 */
export function buildProjectColorMap(
  projectIds: readonly string[],
): Map<string, string> {
  const map = new Map<string, string>()
  for (const id of projectIds) {
    if (map.has(id)) continue
    map.set(
      id,
      RECORD_COLOR_CLASSES[map.size % RECORD_COLOR_CLASSES.length] ??
        UNCLASSIFIED_COLOR_CLASS,
    )
  }
  return map
}
