/** Match the language of the topic; use the UI locale only for neutral titles such as numbers. */
export function googleTopicSearch(topic: string, locale: string): string {
  const chinese = /\p{Script=Han}/u.test(topic);
  const english = /[a-z]/i.test(topic);
  const language = chinese || (!english && locale === 'zh') ? 'zh-CN' : 'en';
  const query = new URLSearchParams({
    q: topic.trim(),
    hl: language,
    lr: language === 'en' ? 'lang_en' : 'lang_zh-CN|lang_zh-TW',
  });
  return 'https://www.google.com/search?' + query;
}
