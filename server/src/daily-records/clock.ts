import { getBusinessDate } from '@/shared/utils/daily-record-utils'
import { env } from '../env.js'

/**
 * 日次の作業記録の「今日」（業務タイムゾーンの日付）。
 *
 * 計上日が今日より前の枠が実績になる（D15）。判定の基準日を1か所から取ることで、
 * 書込み・読込・スケジューラが同じ日付を使う。`clock.now` はテストで差し替える
 * （アクセストークンの期限など、他の時刻の扱いを巻き込まないため、Date全体は偽装しない）
 */
export const clock = {
  now: (): Date => new Date(),
}

/** 業務タイムゾーン（環境変数 `APP_TIME_ZONE`） */
export function getTimeZone(): string {
  return env.APP_TIME_ZONE
}

/** 基準日（"YYYY-MM-DD"）。この日付より前の計上日が実績 */
export function getAsOf(): string {
  return getBusinessDate(clock.now(), getTimeZone())
}
