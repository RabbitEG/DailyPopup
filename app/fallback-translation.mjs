const fields = ['headline', 'summary'];

export function translationInputs(briefing) {
  return briefing.sections.flatMap(section => section.items.flatMap(item => fields.flatMap(field => {
    const text = item[field];
    // Names, version numbers and existing Chinese text should pass through unchanged.
    if (item.translation?.original?.[field] || /\p{Script=Han}/u.test(text) || (text.match(/[a-z]{2,}/gi)?.length ?? 0) < 2) return [];
    return [{ id: item.id, field, text }];
  })));
}

export function applyFallbackTranslations(briefing, translations, method = 'local-model') {
  const replacements = new Map();
  for (const { id, field, text, translated } of translations) {
    if (!fields.includes(field) || typeof translated !== 'string' || !/\p{Script=Han}/u.test(translated)) continue;
    if (!replacements.has(id)) replacements.set(id, new Map());
    replacements.get(id).set(field, { text, translated: translated.trim() });
  }

  let changed = 0;
  const sections = briefing.sections.map(section => ({
    ...section,
    items: section.items.map(item => {
      const replacement = replacements.get(item.id);
      if (!replacement) return item;
      const updated = { ...item };
      const original = { ...item.translation?.original };
      for (const [field, entry] of replacement) {
        if (item[field] !== entry.text || Object.hasOwn(original, field)) continue;
        original[field] = item[field];
        updated[field] = entry.translated;
        changed++;
      }
      return Object.keys(original).length ? { ...updated, translation: { language: 'zh-CN', method, original } } : item;
    })
  }));
  return changed ? { ...briefing, sections } : briefing;
}

export async function translateFallbackBriefing(briefing, translate) {
  const inputs = translationInputs(briefing);
  if (!inputs.length) return briefing;
  const translated = await translate(inputs.map(input => input.text));
  if (!Array.isArray(translated) || translated.length !== inputs.length) throw new Error('本机翻译结果与原文不匹配');
  return applyFallbackTranslations(briefing, inputs.map((input, index) => ({ ...input, translated: translated[index] })));
}
