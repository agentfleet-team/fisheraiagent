import assert from 'node:assert/strict';

// The food vocabulary a non-food profile must never deliver (rule 57). It is
// applied to delivered output and to industry-row data only, never to the
// writer system prompt or to member-supplied text. A bare "table" is left out
// on purpose: it hits "table saw" and "table-stakes".
export const FOOD =
  /\b(hotpot|tea|restaurant|bakery|latte|pizza|burger|cuisine|food|cafe|café|menu|crumb|portion|served)\b|\bappetiz\w*|火鍋|麻辣|鍋物|口感|訂位|上桌|用餐|餐點/iu;

export const foodHit = (text: string): string | undefined => FOOD.exec(text)?.[0];

export const assertNoFood = (text: string, surface: string): void => {
  const hit = foodHit(text);
  assert.equal(hit, undefined, `${surface} holds food vocabulary ${hit}`);
};
