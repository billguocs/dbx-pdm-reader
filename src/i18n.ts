import { translations } from './locales.ts'
import { messages } from './messages.ts'

export let locale = 'zh-CN'

export function useLocale(value?: string) {
  try {
    locale = Intl.getCanonicalLocales(value?.replaceAll('_', '-') || 'zh-CN')[0]
  } catch {
    locale = 'en'
  }
}

export function t(key: string): string {
  const lang = locale.split('-')[0]
  const traditional = /^zh-(Hant|TW|HK|MO)/i.test(locale)
  if (lang === 'zh' && !traditional) return key
  const entry = Object.hasOwn(messages, key) ? messages[key] : undefined
  if (entry) return translations[lang]?.[key] ?? entry[traditional ? 1 : 0]
  const batch = /^(读取字段|读取主外键)（第 (\d+)–(\d+) 张，共 (\d+) 张表）$/.exec(key)
  if (batch) return t(batch[1]) + ' (' + batch[2] + '–' + batch[3] + ' / ' + batch[4] + ')'
  const failed = /^(读取.+|核对当前库)失败：(.+)$/.exec(key)
  if (failed) return t(failed[1]) + (traditional ? '失敗：' : ' — ') + t(failed[2])
  const xml = /^XML 无法解析，请检查文件是否完整（位置 (.+)）。$/.exec(key)
  if (xml) return (traditional ? 'XML 解析失敗，位置 ' : 'Invalid XML at position ') + xml[1]
  return key
}

export function linkLabel(code: string, inferred?: boolean) {
  return inferred ? code.replace(/^推断 · /, t('推断') + ' · ') : code
}
