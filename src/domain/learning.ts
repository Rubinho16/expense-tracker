/**
 * Aprendizagem: cada linha aceite cria ou atualiza a regra "comerciante → categoria".
 *  - sem regra: cria (confirmações 1, correções 0)
 *  - mesma categoria da regra: confirmações + 1
 *  - categoria diferente: correção (a regra passa para a nova categoria, confirmações volta a 1, correções + 1)
 */
import { usesCategory, type CategoryRule, type TxType } from '../data/types';

export interface LearnInput {
  merchant: string | null;
  categoryId: string | null;
  type: TxType;
  /** true se o utilizador escolheu o tipo (permite guardar uma regra só de tipo, sem categoria). */
  typeTouched?: boolean;
  typeForced?: boolean;
}

export interface LearnResult {
  /** Regras novas ou alteradas, prontas a gravar. */
  upserts: CategoryRule[];
  created: number;
}

export function learn(inputs: LearnInput[], rules: CategoryRule[], now: string, newId: () => string): LearnResult {
  const work = new Map(rules.map((r) => [r.merchant, { ...r }]));
  const touched = new Set<string>();
  let created = 0;

  for (const i of inputs) {
    if (!i.merchant) continue;
    // Sem categoria, só se aprende o tipo quando o utilizador o escolheu (transferência ou investimento).
    const eligible = !!i.categoryId || (!usesCategory(i.type) && !!i.typeTouched && !i.typeForced);
    if (!eligible) continue;
    const cur = work.get(i.merchant);
    if (!cur) {
      work.set(i.merchant, {
        id: newId(), merchant: i.merchant, categoryId: i.categoryId, type: i.type,
        confirmations: 1, corrections: 0, lastUsedAt: now, updatedAt: now,
      });
      created++;
    } else if (cur.categoryId === i.categoryId) {
      cur.confirmations += 1;
      cur.type = i.type;
      cur.lastUsedAt = now;
      cur.updatedAt = now;
    } else {
      cur.categoryId = i.categoryId;
      cur.type = i.type;
      cur.confirmations = 1;
      cur.corrections += 1;
      cur.lastUsedAt = now;
      cur.updatedAt = now;
    }
    touched.add(i.merchant);
  }
  return { upserts: [...touched].map((m) => work.get(m)!), created };
}
