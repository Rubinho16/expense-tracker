import { useEffect, useRef, useState } from 'preact/hooks';
import { t, getLanguage } from '../i18n';
import type { Transaction } from '../data/types';
import {
  addTransaction,
  categoryUsageCounts,
  deleteTransaction,
  getTransaction,
  restoreTransaction,
  updateTransaction,
} from '../data/repository';
import { addDays, todayIso } from '../domain/clock';
import { getQuote } from '../domain/fx';
import { learnFromEdit } from '../import/accept';
import { makeEditPatch, makeManualTransaction } from '../domain/manualTx';
import { parseAmount } from '../domain/money';
import { maxAllowedDate, validateManual, type FormError } from '../domain/validation';
import { bumpData, navigate, showToast, useApp } from './store';
import { CategoryChips } from './CategoryChips';
import { CurrencyPicker } from './CurrencyPicker';
import { MicButton } from './MicButton';

const errorKey = {
  amount: 'form.err.amount',
  dateInvalid: 'form.err.dateInvalid',
  dateRange: 'form.err.dateRange',
  category: 'form.err.category',
} as const;

export function TransactionForm(props: { editId?: string }) {
  const { categories } = useApp();
  const [orig, setOrig] = useState<Transaction | null>(null);
  const [missing, setMissing] = useState(false);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());

  const [amountText, setAmountText] = useState('');
  const [currency, setCurrency] = useState('EUR'); // EUR por defeito, sempre
  const [date, setDate] = useState(todayIso());
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<FormError[]>([]);
  const [busy, setBusy] = useState(false);
  const amountRef = useRef<HTMLInputElement>(null);

  const editing = !!props.editId;

  useEffect(() => {
    categoryUsageCounts().then(setCounts);
  }, []);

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
      categoryRequired: !(orig && orig.type === 'transfer'),
    });
    setErrors(errs);
    if (errs.length) return null;
    const quote = await getQuote(currency, date);
    return { input: { amountAbs: amount!, currency, date, categoryId, description }, quote };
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
        if (orig.source === 'csv' && categoryId !== orig.categoryId) await learnFromEdit(orig.merchant, categoryId, orig.type);
        bumpData();
        showToast(t('tx.updated'));
        navigate('/');
        return;
      }
      const tx = await addTransaction(makeManualTransaction(built.input, built.quote));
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
    await deleteTransaction(copy.id);
    bumpData();
    showToast(t('tx.deleted'), { label: t('common.undo'), run: () => void restoreTransaction(copy).then(bumpData) });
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
        </div>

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
          <div class="label">{t('form.category')}</div>
          <CategoryChips categories={categories} counts={counts} selected={categoryId} onSelect={setCategoryId} />
        </div>

        <div>
          <div class="label">{t('form.description')}</div>
          <div class="desc-row">
            <input
              type="text"
              value={description}
              maxLength={200}
              aria-label={t('form.description')}
              onInput={(e) => setDescription(e.currentTarget.value)}
            />
            <MicButton onText={(txt) => setDescription((d) => (d ? `${d} ${txt}` : txt))} />
          </div>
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
            <button type="button" class="btn danger-outline" disabled={busy} onClick={() => void remove()}>
              {t('common.delete')}
            </button>
          )}
        </div>
      </form>
    </main>
  );
}
