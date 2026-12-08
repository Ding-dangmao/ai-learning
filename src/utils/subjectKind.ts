// Subject-kind detection shared by UI and prompt builders.
// The app now covers medicine, finance, law and humanities, so computing-only
// affordances (code examples, code language) must not leak into other subjects.
//
// A denylist is used on purpose: a computing topic that misses a keyword keeps
// its code preferences, while clearly non-computing subjects lose them.

const NON_TECH_ZH_HINTS = [
  '病理', '医学', '临床', '解剖', '生理', '药理', '护理', '内科', '外科',
  '中医', '诊断', '影像学', '流行病', '卫生', '口腔', '药学',
  '法律', '法学', '民法', '刑法', '宪法', '诉讼', '合同', '判例',
  '历史学', '史料', '朝代', '哲学', '文学', '语言学', '社会学', '心理', '教育', '艺术',
  '音乐', '美术', '体育', '新闻', '传播', '考古', '宗教',
  '经济', '金融', '会计', '财务', '投资', '股票', '证券', '基金', '操盘',
  '营收', '财报', '估值', '并购', '利息', '汇率',
  '营销', '人力', '管理学', '战略', '供应链',
  '生物', '化学', '物理', '地质', '地理', '建筑', '天文', '气象',
  '农业', '园艺', '畜牧', '营养',
];

const NON_TECH_EN_RE =
  /\b(?:medicine|medical|pathology|anatomy|clinical|pharmacology|nursing|surgery|diagnosis|law|legal|jurisprudence|history|philosophy|literature|linguistics|sociology|psychology|education|art|music|archaeology|economics|finance|accounting|investment|stock|trading|marketing|biology|chemistry|physics|geology|geography)\b/i;

/** false only for clearly non-computing material (see denylist above). */
export const isTechnicalTopic = (topic?: string | null): boolean => {
  const text = (topic || '').trim();
  if (!text) return false;
  if (NON_TECH_ZH_HINTS.some((hint) => text.includes(hint))) return false;
  return !NON_TECH_EN_RE.test(text);
};
