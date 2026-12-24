import { accountShort, deriveShortName } from '../domain/txList';
import { accountStatus, DEFAULT_REMINDER_DAYS, reconcile, REMINDER_OPTIONS } from '../domain/balance';
import { BalanceSheet, agoText } from './BalanceSheet';
import { formatMoney } from '../domain/money';
import { todayIso } from '../domain/clock';
import { useEffect, useState } from 'preact/hooks';
import { t, tn, getLanguage } from '../i18n';
import type { Account, BalanceCheck, Transaction } from '../data/types';
import {
  accountUsageCounts, applyShareToAccount, listBalanceChecks, createAccount, deleteAccount, listTransactions, RepoError, reorderAccounts, setTransactionsAccount, undoAccountDeletion, updateAccount,
} from '../data/repository';
import { CURRENCIES } from '../domain/currencies';
import { sharePct } from '../domain/share';
import { bumpData, navigate, refreshAccounts, showToast, useApp } from './store';
import { COLORS } from './categoryDefaults';
import { EmojiPicker } from './CategoriesScreen';
import { Sheet } from './Sheet';
import { ShareInput } from './ShareInput';
import type { Account as Acc } from '../data/types';

function errorText(e: unknown): string {
  if (e instanceof RepoError) {
    if (e.code === 'EMPTY_NAME') return t('acc.err.empty');
    if (e.code === 'DUPLICATE_NAME') return t('acc.err.duplicate');
  }
  return t('cat.err.generic');
}

export function AccountForm(props: { initial?: Account; withoutAccount: number; txCount?: number; onClose: () => void; onSaved?: (a: Account) => void }) {
  const init = props.initial;
  const { accounts } = useApp();
  const [name, setName] = useState(init?.name ?? '');
  const [icon, setIcon] = useState(init?.icon ?? '🏦');
  // Cada conta nova com uma cor diferente (pode ser mudada)
  const [color, setColor] = useState(init?.color ?? COLORS[(5 + accounts.length * 3) % COLORS.length]);
  const [currency, setCurrency] = useState(init?.currency ?? 'EUR');
  const [share, setShare] = useState(init?.share ?? 1);
  const [incomingAs, setIncomingAs] = useState<Acc['incomingAs']>(init?.incomingAs ?? 'income');
  const [applyExisting, setApplyExisting] = useState(false);
  const [isInvestment, setIsInvestment] = useState(init?.isInvestment ?? false);
  // Nome curto da lista de transações: ao editar, vem preenchido com o atual (ou o derivado do nome).
  const [shortName, setShortName] = useState(init ? accountShort(init) : '');
  const [reminderDays, setReminderDays] = useState(init?.balanceReminderDays ?? DEFAULT_REMINDER_DAYS);
  // Ao criar uma conta, oferece-se para pôr nela as transações que ainda não têm conta.
  const [adopt, setAdopt] = useState(true);
  const [error, setError] = useState('');

  const save = async (e: Event) => {
    e.preventDefault();
    try {
      // Igual ao derivado do nome = guarda vazio (acompanha o nome se este mudar).
      const short = shortName.trim() === deriveShortName(name) ? '' : shortName.trim();
      const data = { name, icon, color, currency, share, incomingAs, isInvestment, shortName: short, balanceReminderDays: reminderDays };
      const saved = init ? await updateAccount(init.id, data) : await createAccount(data);
      // Mudar a percentagem só altera as transações antigas se o utilizador pedir.
      if (init && applyExisting && share !== init.share) {
        await applyShareToAccount(init.id, share);
        bumpData();
      }
      if (!init && adopt && props.withoutAccount > 0) {
        const ids = (await listTransactions({ accountIds: [null] })).map((tx) => tx.id);
        await setTransactionsAccount(ids, saved.id);
        bumpData();
      }
      await refreshAccounts();
      props.onSaved?.(saved);
      props.onClose();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Sheet title={init ? t('acc.edit') : t('acc.new')} onClose={props.onClose}>
      <form class="form" onSubmit={save}>
        <label>
          {t('acc.name')}
          <input type="text" value={name} autoFocus maxLength={40} placeholder={t('acc.namePlaceholder')} onInput={(e) => setName(e.currentTarget.value)} />
        </label>
        <label>
          {t('acc.shortName')}
          <input type="text" value={shortName} maxLength={20} placeholder={deriveShortName(name) || undefined} onInput={(e) => setShortName(e.currentTarget.value)} />
          <span class="muted small-text block">{t('acc.shortNameHint')}</span>
        </label>
        <EmojiPicker value={icon} color={color} auto={false} onPick={setIcon} />
        <div>
          <div class="label">{t('cat.color')}</div>
          <div class="swatches">
            {COLORS.map((c) => (
              <button type="button" key={c} class={'swatch' + (c === color ? ' selected' : '')} style={{ background: c }} aria-label={c} aria-pressed={c === color} onClick={() => setColor(c)} />
            ))}
          </div>
        </div>
        <label>
          {t('acc.currency')}
          <select value={currency} onChange={(e) => setCurrency(e.currentTarget.value)}>
            {CURRENCIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </label>
        <div>
          <ShareInput value={share} onChange={setShare} label={t('share.accountLabel')} />
          <p class="muted small-text">{t('share.accountHint')}</p>
          {init && share !== init.share && (props.txCount ?? 0) > 0 && (
            <label class="switch">
              <input type="checkbox" checked={applyExisting} onChange={(e) => setApplyExisting(e.currentTarget.checked)} />
              <span>{tn('share.applyExisting', props.txCount ?? 0)}</span>
            </label>
          )}
        </div>
        <label>
          {t('incoming.label')}
          <select value={incomingAs} onChange={(e) => setIncomingAs(e.currentTarget.value as Acc['incomingAs'])}>
            <option value="income">{t('incoming.income')}</option>
            <option value="transfer">{t('incoming.transfer')}</option>
            <option value="ask">{t('incoming.ask')}</option>
          </select>
          <span class="muted small-text block">{t('incoming.hint')}</span>
        </label>
        <label>
          {t('bal.reminder')}
          <select value={String(reminderDays)} onChange={(e) => setReminderDays(Number(e.currentTarget.value))}>
            {REMINDER_OPTIONS.map((d) => (
              <option key={d} value={String(d)}>{t(`bal.every.${d}` as const)}</option>
            ))}
          </select>
          <span class="muted small-text block">{t('bal.reminderHint')}</span>
        </label>
        <label class="switch">
          <input type="checkbox" checked={isInvestment} onChange={(e) => setIsInvestment(e.currentTarget.checked)} />
          <span>
            {t('acc.isInvestment')}
            <span class="muted small-text block">{t('acc.isInvestmentHint')}</span>
          </span>
        </label>
        {!init && props.withoutAccount > 0 && (
          <label class="switch">
            <input type="checkbox" checked={adopt} onChange={(e) => setAdopt(e.currentTarget.checked)} />
            <span>{tn('acc.adopt', props.withoutAccount)}</span>
          </label>
        )}
        {error && <p class="error" role="alert">{error}</p>}
        <div class="actions">
          <button type="submit" class="btn primary">{t('common.save')}</button>
          <button type="button" class="btn" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </form>
    </Sheet>
  );
}

function DeleteAccount(props: { account: Account; others: Account[]; count: number; onClose: () => void }) {
  const [mode, setMode] = useState<'move' | 'delete'>('move');
  const [target, setTarget] = useState('');
  const [sure, setSure] = useState(false);

  const confirm = async () => {
    const res = await deleteAccount(props.account.id, mode === 'delete' ? { deleteTransactions: true } : { moveTo: target || null });
    await refreshAccounts();
    bumpData();
    showToast(t('acc.deleted', { name: props.account.name }), { label: t('common.undo'), run: () => void undoAccountDeletion(res).then(refreshAccounts).then(bumpData) }, 8000);
    props.onClose();
  };

  return (
    <Sheet title={t('acc.deleteTitle', { name: props.account.name })} onClose={props.onClose}>
      <div class="form">
        {props.count === 0 ? (
          <p>{t('acc.deleteEmpty')}</p>
        ) : (
          <>
            <p>{tn('acc.deleteHas', props.count)}</p>
            <label class="switch">
              <input type="radio" name="acc-del" checked={mode === 'move'} onChange={() => setMode('move')} />
              <span>{t('acc.deleteMove')}</span>
            </label>
            {mode === 'move' && (
              <select value={target} onChange={(e) => setTarget(e.currentTarget.value)} aria-label={t('acc.deleteMove')}>
                <option value="">{t('acc.none')}</option>
                {props.others.map((a) => (
                  <option key={a.id} value={a.id}>{a.icon} {a.name}</option>
                ))}
              </select>
            )}
            <label class="switch">
              <input type="radio" name="acc-del" checked={mode === 'delete'} onChange={() => setMode('delete')} />
              <span>{tn('acc.deleteTx', props.count)}</span>
            </label>
            {mode === 'delete' && (
              <label class="switch">
                <input type="checkbox" checked={sure} onChange={(e) => setSure(e.currentTarget.checked)} />
                <span>{t('acc.deleteSure')}</span>
              </label>
            )}
          </>
        )}
        <div class="actions">
          <button class="btn danger" disabled={mode === 'delete' && props.count > 0 && !sure} onClick={() => void confirm()}>{t('common.delete')}</button>
          <button class="btn" onClick={props.onClose}>{t('common.cancel')}</button>
        </div>
      </div>
    </Sheet>
  );
}

export function AccountsScreen() {
  const { accounts, dataVersion } = useApp();
  const [editing, setEditing] = useState<Account | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Account | null>(null);
  const [counts, setCounts] = useState<Map<string | null, number>>(new Map());
  const [checks, setChecks] = useState<BalanceCheck[]>([]);
  const [allTx, setAllTx] = useState<Transaction[]>([]);
  const [balanceOf, setBalanceOf] = useState<{ account: Account; cause: boolean } | null>(null);

  useEffect(() => {
    void accountUsageCounts().then(setCounts);
    void listBalanceChecks().then(setChecks);
    void listTransactions().then(setAllTx);
  }, [accounts, dataVersion]);
  const lang = getLanguage();
  const today = todayIso();
  const statusOf = (a: Account) => accountStatus(reconcile(a, checks, allTx), today);

  const move = async (i: number, dir: -1 | 1) => {
    const ids = accounts.map((a) => a.id);
    const j = i + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    await reorderAccounts(ids);
    await refreshAccounts();
  };

  const without = counts.get(null) ?? 0;
  return (
    <main class="screen">
      <header class="screen-head">
        <button class="icon-btn" aria-label={t('common.back')} onClick={() => navigate('/settings')}>←</button>
        <h1>{t('acc.title')}</h1>
        <button class="btn primary small" onClick={() => setEditing('new')}>+ {t('common.add')}</button>
      </header>
      <p class="muted">{t('acc.intro')}</p>
      {accounts.length === 0 && <p class="muted">{t('acc.empty')}</p>}
      <ul class="list cat-tree">
        {accounts.map((a, i) => (
          <li key={a.id} class="row acc-row-bal">
            <span class="dot" style={{ background: a.color }}>{a.icon}</span>
            <span class="grow">
              <span class="block">{a.name}</span>
              <span class="muted small-text">{a.currency}{a.share !== 1 ? ` · ${t('share.yours', { pct: sharePct(a.share) })}` : ''} · {tn('acc.count', counts.get(a.id) ?? 0)}</span>
            </span>
            <button class="icon-btn" aria-label={t('cat.moveUp')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
            <button class="icon-btn" aria-label={t('cat.moveDown')} disabled={i === accounts.length - 1} onClick={() => move(i, 1)}>↓</button>
            <button class="icon-btn" aria-label={t('common.edit')} onClick={() => setEditing(a)}>✎</button>
            <button class="icon-btn" aria-label={t('common.delete')} onClick={() => setDeleting(a)}>🗑</button>
            {(() => {
              const st = statusOf(a);
              if (st.kind === 'never')
                return (
                  <button class="bal-status never" onClick={() => setBalanceOf({ account: a, cause: false })}>
                    {t('bal.statusNever')} · <span class="link-like">{t('bal.check')}</span>
                  </button>
                );
              if (st.kind === 'ok')
                return (
                  <button class="bal-status ok" onClick={() => setBalanceOf({ account: a, cause: false })}>
                    <span class="bal-dot" aria-hidden="true" /> {t('bal.statusOk', { when: agoText(st.days) })}
                  </button>
                );
              const diff = st.last.difference!;
              return (
                <button class="bal-status warn" onClick={() => setBalanceOf({ account: a, cause: true })}>
                  <span>{t('bal.statusDiff', { actual: formatMoney(st.last.check.balance, a.currency, lang), diff: (diff > 0 ? '+' : '') + formatMoney(diff, a.currency, lang) })}</span>
                  <span class="link-like">{t('bal.seeCause')}</span>
                </button>
              );
            })()}
          </li>
        ))}
      </ul>
      {without > 0 && accounts.length > 0 && <p class="muted small-text">{tn('acc.withoutCount', without)}</p>}

      {editing && (
        <AccountForm
          initial={editing === 'new' ? undefined : editing}
          withoutAccount={without}
          txCount={editing === 'new' ? 0 : (counts.get(editing.id) ?? 0)}
          onClose={() => setEditing(null)}
        />
      )}
      {balanceOf && <BalanceSheet account={balanceOf.account} showCause={balanceOf.cause} onClose={() => setBalanceOf(null)} />}
      {deleting && (
        <DeleteAccount account={deleting} others={accounts.filter((a) => a.id !== deleting.id)} count={counts.get(deleting.id) ?? 0} onClose={() => setDeleting(null)} />
      )}
    </main>
  );
}
