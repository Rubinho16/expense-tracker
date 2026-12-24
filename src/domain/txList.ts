/**
 * Apresentação da lista de transações: nome a mostrar, junção das duas pontas de uma transferência,
 * totais por dia e o texto de cada linha. Funções sem efeitos (a interface só desenha o resultado).
 */
import { t } from '../i18n';
import type { Account, Category, Transaction } from '../data/types';
import { categoryLabel } from './categories';
import { normalizeMerchant } from './merchant';
import { formatMoney, round2 } from './money';
import { myAmount, myBase } from './share';

/* ───────────── Contas ───────────── */

/** "Revolut (conta casal)" -> "Conta casal". Sem parênteses, fica o nome todo. */
export function deriveShortName(name: string): string {
  const m = /^[^(]*\(([^)]+)\)\s*$/.exec(name.trim());
  const inner = m?.[1].trim();
  if (inner) return inner.charAt(0).toLocaleUpperCase() + inner.slice(1);
  return name.trim();
}
/** Nome curto da conta: o que o utilizador escreveu ou, enquanto não escrever, o derivado do nome. */
export const accountShort = (a: Pick<Account, 'name' | 'shortName'>): string => a.shortName?.trim() || deriveShortName(a.name);

/* ───────────── Nome a mostrar ───────────── */

const isAllCaps = (s: string) => s === s.toLocaleUpperCase() && s !== s.toLocaleLowerCase();
const titleCase = (s: string) => s.toLocaleLowerCase().replace(/(^|[\s\-'’])(\p{L})/gu, (_m, p: string, c: string) => p + c.toLocaleUpperCase());
/** Comissões ("Comissão: Lidl") mantêm a descrição inteira. */
const FEE_MERCHANT = 'COMISSAO';

/** "Transfer to LAURA EVE SMITH" -> "Laura E." (só com o prefixo explícito, ou nas transferências com "To/From"). */
export function personName(tx: Pick<Transaction, 'description' | 'type'>): string | null {
  const m = /^(transfer\s+)?(to|from)\s+(.+)$/i.exec((tx.description ?? '').trim());
  if (!m || (!m[1] && tx.type !== 'transfer')) return null;
  const words = m[3].replace(/[….]+$/, '').split(/\s+/).filter(Boolean);
  if (words.length < 1 || words.length > 5 || !words.every((w) => /^[\p{L}'’-]+$/u.test(w))) return null;
  return words.length === 1 ? titleCase(words[0]) : `${titleCase(words[0])} ${words[1].charAt(0).toLocaleUpperCase()}.`;
}

/**
 * Nome na lista: o comerciante normalizado ("Lidl 4521 Budapest" -> "Lidl"), mas com a escrita original
 * (acentos, maiúsculas) tirada da descrição. Se o utilizador mudou a descrição (à mão ou por regra), vale a dele.
 */
export function displayName(tx: Transaction): string {
  const desc = (tx.description ?? '').trim();
  const person = personName(tx);
  if (person) return person;
  if (!desc || !tx.merchant || tx.source === 'manual' || tx.originalDescription || tx.merchant === FEE_MERCHANT) return desc;
  const words = desc.split(/\s+/);
  for (let k = 1; k <= Math.min(words.length, 6); k++) {
    const head = words.slice(0, k).join(' ');
    if (normalizeMerchant(head) === tx.merchant) {
      const clean = head.replace(/[\s,;:.\-]+$/, '');
      return isAllCaps(clean) ? titleCase(clean) : clean;
    }
  }
  return desc;
}

/* ───────────── Itens da lista (transferências ligadas numa só linha) ───────────── */

export interface ListItem {
  /** A transação da linha. Numa transferência junta, é a perna de saída. */
  tx: Transaction;
  /** A outra perna de uma transferência ligada (só vem preenchida quando existe). */
  partner?: Transaction;
  /** true = as duas pontas estão à vista e aparecem numa só linha. */
  merged: boolean;
}

/** Perna de saída de um par (a negativa; em empate, a de id menor, para a escolha ser estável). */
function outLeg(a: Transaction, b: Transaction): Transaction {
  if (a.amount < 0 && b.amount >= 0) return a;
  if (b.amount < 0 && a.amount >= 0) return b;
  return a.id <= b.id ? a : b;
}

/**
 * Passa as transações filtradas a linhas. As transferências ligadas juntam-se quando as duas pontas estão
 * à vista (com o filtro de uma só conta aparece só a perna dessa conta).
 */
export function buildItems(filtered: Transaction[], all: Transaction[]): ListItem[] {
  const byPair = new Map<string, Transaction[]>();
  for (const x of all) {
    if (!x.transferPairId) continue;
    const list = byPair.get(x.transferPairId);
    if (list) list.push(x);
    else byPair.set(x.transferPairId, [x]);
  }
  const inView = new Set(filtered.map((x) => x.id));
  const out: ListItem[] = [];
  for (const tx of filtered) {
    const other = tx.transferPairId ? byPair.get(tx.transferPairId)?.find((x) => x.id !== tx.id) : undefined;
    if (!other) out.push({ tx, merged: false });
    else if (!inView.has(other.id)) out.push({ tx, partner: other, merged: false });
    else if (outLeg(tx, other).id === tx.id) out.push({ tx, partner: other, merged: true });
  }
  return out;
}

/** Total gasto por dia, em EUR: só despesas (os reembolsos abatem). Dias sem despesas não entram. */
export function dayTotals(txs: Transaction[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const x of txs) if (x.type === 'expense') m.set(x.date, round2((m.get(x.date) ?? 0) + myBase(x)));
  return m;
}

/* ───────────── Texto de cada linha ───────────── */

export interface RowView {
  kind: 'expense' | 'income' | 'transfer' | 'investment';
  icon: string;
  /** Ícone sem a cor da categoria (transferências e investimentos). */
  neutral: boolean;
  title: string;
  subMain: string;
  /** A segunda linha é "Sem categoria" (itálico, cinzento). */
  subMissing: boolean;
  subAcc: string;
  amount: string;
  tone: 'normal' | 'pos' | 'muted';
}

export interface ViewCtx {
  accById: Map<string, Account>;
  catById: Map<string, Category>;
  lang: string;
  /** Há um filtro de conta com uma só conta (ou não há contas): a conta não se repete em cada linha. */
  hideAccount: boolean;
}

const signed = (n: number, cur: string, lang: string) => (n > 0 ? '+' : '') + formatMoney(n, cur, lang);

export function rowView(item: ListItem, ctx: ViewCtx): RowView {
  const { tx, partner, merged } = item;
  const accLabel = (id: string | null | undefined) => {
    const a = id ? ctx.accById.get(id) : undefined;
    return a ? accountShort(a) : t('acc.none');
  };
  const own = tx.accountId ? ctx.accById.get(tx.accountId) : undefined;
  const subAcc = !ctx.hideAccount && own ? accountShort(own) : '';
  const base = { subMissing: false, neutral: true };

  if (tx.type === 'transfer') {
    if (merged && partner) {
      return {
        ...base, kind: 'transfer', icon: '⇄', title: `${accLabel(tx.accountId)} → ${accLabel(partner.accountId)}`,
        subMain: t('tx.transferOwn'), subAcc: '', amount: formatMoney(Math.abs(tx.amount), tx.currency, ctx.lang), tone: 'muted',
      };
    }
    const otherId = partner?.accountId ?? tx.counterAccountId ?? null;
    const other = otherId ? ctx.accById.get(otherId) : undefined;
    const arrow = tx.amount < 0 ? '→' : '←';
    const typeLabel = t('type.transfer');
    return {
      ...base,
      kind: 'transfer',
      icon: '⇄',
      // Pessoal → Casal visto só de uma conta: "→ Casal" (saída) ou "← Pessoal" (entrada).
      title: partner && other ? `${arrow} ${accountShort(other)}` : displayName(tx) || (other ? `${arrow} ${accountShort(other)}` : typeLabel),
      subMain: !partner && other && displayName(tx) ? `${typeLabel} · ${t(tx.amount < 0 ? 'counter.to' : 'counter.from', { name: accountShort(other) })}` : typeLabel,
      subAcc,
      amount: signed(tx.amount, tx.currency, ctx.lang),
      tone: 'muted',
    };
  }
  if (tx.type === 'investment') {
    return { ...base, kind: 'investment', icon: '📈', title: displayName(tx) || t('type.investment'), subMain: t('type.investment'), subAcc, amount: signed(myAmount(tx), tx.currency, ctx.lang), tone: 'muted' };
  }
  const cat = tx.categoryId ? ctx.catById.get(tx.categoryId) : undefined;
  const mine = myAmount(tx);
  const positive = mine > 0;
  return {
    kind: positive ? 'income' : 'expense',
    icon: cat?.icon ?? '•',
    neutral: false,
    title: displayName(tx) || cat?.name || t('common.noCategory'),
    subMain: cat ? categoryLabel(ctx.catById, cat.id) : t('common.noCategory'),
    subMissing: !cat,
    subAcc,
    amount: signed(mine, tx.currency, ctx.lang),
    tone: positive ? 'pos' : 'normal',
  };
}
