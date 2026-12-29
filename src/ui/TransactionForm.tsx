import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import { TX_TYPES, usesCategory, type Transaction, type TxType } from '../data/types';
import {
  addTransaction,
  categoryUsageCounts,
  deleteTransaction,
  getTransaction,
  getTransferPartner,
  listTransactions,
  restoreFromTrash,
  trashTransactions,
  unlinkTransfer,
  updateTransaction,
} from '../data/repository';
import { addDays, todayIso } from '../domain/clock';
import { getQuote } from '../domain/fx';
import { learnFromEdit } from '../import/accept';
import { makeEditPatch, makeManualTransaction } from '../domain/manualTx';
import { parseAmount } from '../domain/money';
import { maxAllowedDate, validateManual, type FormError } from '../domain/validation';
import { bumpData, changeSettings, navigate, showToast, useApp } from './store';
import { AccountPicker } from './AccountPicker';
import { ShareInput } from './ShareInput';
import { formatMoney as fmt } from '../domain/money';
import { accountShort } from '../domain/txList';
import { buildDescIndex, suggestDescriptions, type DescEntry } from '../domain/descSuggest';
import { CategoryChips } from './CategoryChips';
import { CurrencyPicker } from './CurrencyPicker';
import { MicButton } from './MicButton';
import { ClearableInput } from './ClearableInput';
import { ConfirmSheet } from './ConfirmSheet';

const errorKey = {
  amount: 'form.err.amount',
  dateInvalid: 'form.err.dateInvalid',
  dateRange: 'form.err.dateRange',
  category: 'form.err.category',
} as const;

export function TransactionForm(props: { editId?: string }) {
  const { categories, accounts, settings } = useApp();
  // Conta por defeito: a última usada no registo manual (se ainda existir), senão a primeira.
  const defaultAccount = (): string | null => {
    const last = settings?.lastManualAccountId;
    if (last && accounts.some((a) => a.id === last)) return last;
    return accounts[0]?.id ?? null;
  };
  const [orig, setOrig] = useState<Transaction | null>(null);
  const [missing, setMissing] = useState(false);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  const [amountText, setAmountText] = useState('');
  const [currency, setCurrency] = useState('EUR'); // EUR por defeito, sempre
  const [date, setDate] = useState(todayIso());
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [type, setType] = useState<TxType>('expense');
  const [accountId, setAccountId] = useState<string | null>(() => (props.editId ? null : defaultAccount()));
  const shareOfAccount = (id: string | null) => (id ? (accounts.find((a) => a.id === id)?.share ?? 1) : 1);
  const [share, setShare] = useState<number>(() => (props.editId ? 1 : shareOfAccount(defaultAccount())));
  const [counterAccountId, setCounterAccountId] = useState<string | null>(null);
  const [partner, setPartner] = useState<Transaction | null>(null);
  // Mudar de conta passa a parte da conta nova.
  const pickAccount = (id: string | null) => {
    setAccountId(id);
    setShare(shareOfAccount(id));
  };
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<FormError[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  const editing = !!props.editId;

  // Descrições já usadas, para sugerir enquanto se escreve.
  const [descIndex, setDescIndex] = useState<DescEntry[]>([]);
  useEffect(() => {
    categoryUsageCounts().then(setCounts);
    void listTransactions().then((txs) => setDescIndex(buildDescIndex(txs)));
  }, []);
  const descSuggestions = useMemo(() => suggestDescriptions(descIndex, description), [descIndex, description]);

  useEffect(() => {
    if (!props.editId) return;
    getTransaction(props.editId).then((tx) => {
      if (!tx) return setMissing(true);
      setOrig(tx);
      const abs = Math.abs(tx.amount);
      setAmountText(getLanguage() === 'en' ? String(abs) : String(abs).replace('.', ','));
      setCurrency(tx.currency);
      setDate(tx.date);
      setCategoryId(tx.categoryId);
      setType(tx.type);
      setAccountId(tx.accountId ?? null);
      setShare(tx.share ?? 1);
      setCounterAccountId(tx.counterAccountId ?? null);
      void getTransferPartner(tx).then((p) => setPartner(p ?? null));
      setDescription(tx.description);
    });
  }, [props.editId]);

  useEffect(() => {
    amountRef.current?.focus();
  }, []);

  const build = async () => {
    const amount = parseAmount(amountText);
    const errs = validateManual({
      amount,
      date,
      categoryId,
      today: todayIso(),
      categoryRequired: usesCategory(type),
    });
    setErrors(errs);
    if (errs.length) return null;
    const quote = await getQuote(currency, date);
    return { input: { amountAbs: amount!, currency, date, categoryId: usesCategory(type) ? categoryId : null, description, type, accountId, share, counterAccountId: usesCategory(type) ? null : counterAccountId }, quote };
  };

  const save = async (another: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      const built = await build();
      if (!built) return;
      if (orig) {
        await updateTransaction(orig.id, makeEditPatch(orig, built.input, built.quote));
        // Corrigir a categoria de uma transação importada ensina a regra do comerciante.
        if (orig.source === 'csv' && (categoryId !== orig.categoryId || type !== orig.type)) await learnFromEdit(orig.merchant, usesCategory(type) ? categoryId : null, type);
        bumpData();
        showToast(t('tx.updated'));
        navigate('/');
        return;
      }
      const tx = await addTransaction(makeManualTransaction(built.input, built.quote));
      if (accountId !== (settings?.lastManualAccountId ?? null)) void changeSettings({ lastManualAccountId: accountId });
      bumpData();
      showToast(t('tx.saved'), {
        label: t('common.undo'),
        run: () => void deleteTransaction(tx.id).then(bumpData),
      });
      if (another) {
        setAmountText('');
        setCurrency('EUR');
        setDate(todayIso());
        setCategoryId(null);
        setType('expense');
        setDescription('');
        setErrors([]);
        categoryUsageCounts().then(setCounts);
        amountRef.current?.focus();
      } else {
        navigate('/');
      }
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!orig) return;
    const copy = orig;
    await trashTransactions([copy.id]);
    bumpData();
    showToast(t('tx.deleted'), { label: t('common.undo'), run: () => void restoreFromTrash([copy.id]).then(bumpData) });
    navigate('/');
  };

  const today = todayIso();
  const yesterday = addDays(today, -1);

  if (missing) {
    return (
      <main class="screen">
        <header class="screen-head">
          <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
          <h1>{t('form.editTitle')}</h1>
        </header>
        <p class="muted">{t('tx.notFound')}</p>
      </main>
    );
  }

  // Em edição, o formulário só aparece com a transação carregada (evita guardar um formulário vazio).
  if (editing && !orig) return <div class="splash">{t('common.loading')}</div>;

  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/')}>←</button>
        <h1>{editing ? t('form.editTitle') : t('form.newTitle')}</h1>
      </header>

      <form
        class="form"
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <div>
          <div class="label">{t('form.amount')}</div>
          <div class="amount-row">
            <input
              ref={amountRef}
              class="amount-input"
              type="text"
              inputMode="decimal"
              enterKeyHint="done"
              autoComplete="off"
              placeholder="0,00"
              aria-label={t('form.amount')}
              value={amountText}
              onInput={(e) => setAmountText(e.currentTarget.value)}
            />
            <CurrencyPicker value={currency} onChange={setCurrency} />
          </div>
          {accounts.length > 0 && (
            <div class="acc-row">
              <AccountPicker accounts={accounts} value={accountId} onChange={pickAccount} />
            </div>
          )}
        </div>

        {usesCategory(type) && (editing || share !== 1 || shareOfAccount(accountId) !== 1) && (
        <div class="share-box">
          <ShareInput value={share} onChange={setShare} />
          {share !== 1 && parseAmount(amountText) !== null && (
            <p class="muted small-text">{t('share.forYou', { amount: fmt(Math.round((parseAmount(amountText) ?? 0) * share * 100) / 100, currency, getLanguage()) })}</p>
          )}
        </div>
        )}

        <div>
          <div class="label">{t('form.type')}</div>
          <div class="seg type-seg" role="radiogroup" aria-label={t('form.type')}>
            {TX_TYPES.map((ty) => (
              <button
                type="button"
                key={ty}
                role="radio"
                aria-checked={type === ty}
                class={'btn small' + (type === ty ? ' on' : '')}
                onClick={() => setType(ty)}
              >
                {orig && ty === 'expense' && orig.type === 'expense' && orig.amount > 0 ? t('tx.refund') : t(`type.${ty}` as const)}
              </button>
            ))}
          </div>
        </div>

        {!usesCategory(type) && accounts.length > 0 && (
          <div class="counter-box">
            <div class="label">{type === 'investment' ? t('counter.broker') : t('counter.other')}</div>
            <AccountPicker
              accounts={[...accounts].filter((a) => a.id !== accountId).sort((a, b) => Number(b.isInvestment && type === 'investment') - Number(a.isInvestment && type === 'investment'))}
              value={counterAccountId}
              onChange={setCounterAccountId}
            />
            {partner && (
              <p class="muted small-text pair-info">
                🔗 {(() => {
                  // As duas pontas: saída → entrada, cada uma com a sua conta e montante.
                  const [out, inn] = orig && orig.amount < 0 ? [orig, partner] : orig && partner.amount < 0 ? [partner, orig] : [orig!, partner];
                  const acc = (x: Transaction) => { const a = accounts.find((y) => y.id === x.accountId); return a ? accountShort(a) : t('acc.none'); };
                  return t('form.pairLegs', { from: acc(out), a: fmt(out.amount, out.currency, getLanguage()), to: acc(inn), b: fmt(inn.amount, inn.currency, getLanguage()), date: out.date });
                })()}{' '}
                <button
                  type="button"
                  class="link-btn"
                  onClick={async () => {
                    await unlinkTransfer(orig!.id);
                    setPartner(null);
                    bumpData();
                    showToast(t('counter.unlinked'));
                  }}
                >
                  {t('counter.unlink')}
                </button>
              </p>
            )}
          </div>
        )}

        <div>
          <div class="label">{t('form.date')}</div>
          <div class="date-row">
            <button type="button" class={'btn small' + (date === today ? ' on' : '')} onClick={() => setDate(today)}>
              {t('date.today')}
            </button>
            <button type="button" class={'btn small' + (date === yesterday ? ' on' : '')} onClick={() => setDate(yesterday)}>
              {t('date.yesterday')}
            </button>
            <input
              type="date"
              class="date-input"
              value={date}
              max={maxAllowedDate(today)}
              aria-label={t('form.date')}
              onInput={(e) => setDate(e.currentTarget.value)}
            />
          </div>
        </div>

        <div>
          <div class="label">{t('form.category')}{!usesCategory(type) ? ` · ${t('form.categoryOptionalTransfer')}` : ''}</div>
          <CategoryChips categories={categories} counts={counts} selected={categoryId} onSelect={setCategoryId} selectParentOnOpen />
        </div>

        <div>
          <div class="label">{t('form.description')}</div>
          <div class="desc-row">
            <ClearableInput value={description} maxLength={200} ariaLabel={t('form.description')} onValue={setDescription} suggestions={descSuggestions} />
            <MicButton onText={(txt) => setDescription((d) => (d ? `${d} ${txt}` : txt))} />
          </div>
          {orig?.originalDescription && <p class="muted small-text">{t('form.fileDescription', { text: orig.originalDescription })}</p>}
        </div>

        {errors.length > 0 && (
          <ul class="error-list" role="alert">
            {errors.map((er) => (
              <li key={er}>{t(errorKey[er])}</li>
            ))}
          </ul>
        )}

        <div class="actions">
          <button type="submit" class="btn primary" disabled={busy}>{t('common.save')}</button>
          {!editing && (
            <button type="button" class="btn" disabled={busy} onClick={() => void save(true)}>
              {t('form.saveAndAdd')}
            </button>
          )}
          {editing && (
            <button type="button" class="btn danger-outline" disabled={busy} onClick={() => setConfirmRemove(true)}>
              {t('common.delete')}
            </button>
          )}
        </div>
      </form>
      {confirmRemove && orig && (
        <ConfirmSheet
          text={t('confirm.tx', { desc: orig.description || t('common.noCategory'), amount: fmt(orig.amount, orig.currency, getLanguage()) })}
          onConfirm={() => {
            setConfirmRemove(false);
            return remove();
          }}
          onCancel={() => setConfirmRemove(false)}
        />
      )}
    </main>
  );
}
