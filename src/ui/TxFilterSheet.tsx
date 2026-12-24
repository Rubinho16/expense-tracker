import { t, tn, type Key } from '../i18n';
import { TX_TYPES, type Account, type Category, type TxType } from '../data/types';
import { treeOrder } from '../domain/categories';
import { accountShort } from '../domain/txList';
import { Sheet } from './Sheet';
import { EMPTY_FILTERS, NONE, type Period, type TxFilters } from './txFilters';

const PERIODS: Period[] = ['all', 'month', 'lastMonth', 'days30', 'year', 'custom'];

const toggle = <T,>(list: T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** Folha com os filtros (categorias, tipos, contas e período). Cada grupo aceita várias opções. */
export function TxFilterSheet(props: {
  filters: TxFilters;
  onChange: (f: TxFilters) => void;
  categories: Category[];
  accounts: Account[];
  resultCount: number;
  onClose: () => void;
}) {
  const { filters: f, categories, accounts } = props;
  const set = (patch: Partial<TxFilters>) => props.onChange({ ...f, ...patch });
  const chip = (key: string, label: string, on: boolean, onClick: () => void) => (
    <button key={key} type="button" class={'fchip' + (on ? ' on' : '')} aria-pressed={on} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <Sheet title={t('tx.filters')} onClose={props.onClose}>
      <div class="form fsheet">
        <div>
          <div class="label">{t('tx.fCategories')}</div>
          <div class="fchips" data-fgroup="cats">
            {chip(NONE, t('common.noCategory'), f.cats.includes(NONE), () => set({ cats: toggle(f.cats, NONE) }))}
            {treeOrder(categories).map((c) => chip(c.id, `${c.parentId ? '↳ ' : ''}${c.icon} ${c.name}`, f.cats.includes(c.id), () => set({ cats: toggle(f.cats, c.id) })))}
          </div>
        </div>
        <div>
          <div class="label">{t('tx.fTypes')}</div>
          <div class="fchips" data-fgroup="types">
            {TX_TYPES.map((ty: TxType) => chip(ty, t(`type.${ty}` as Key), f.types.includes(ty), () => set({ types: toggle(f.types, ty) })))}
          </div>
        </div>
        {accounts.length > 0 && (
          <div>
            <div class="label">{t('tx.fAccounts')}</div>
            <div class="fchips" data-fgroup="accs">
              {accounts.map((a) => chip(a.id, accountShort(a), f.accs.includes(a.id), () => set({ accs: toggle(f.accs, a.id) })))}
              {chip(NONE, t('acc.none'), f.accs.includes(NONE), () => set({ accs: toggle(f.accs, NONE) }))}
            </div>
          </div>
        )}
        <div>
          <div class="label">{t('tx.fPeriod')}</div>
          <div class="fchips" data-fgroup="period">
            {PERIODS.map((p) => chip(p, t(`tx.period.${p}` as Key), f.period === p, () => set({ period: p })))}
          </div>
          {f.period === 'custom' && (
            <div class="fdates">
              <label>
                {t('tx.periodFrom')}
                <input type="date" value={f.from} max={f.to || undefined} onInput={(e) => set({ from: e.currentTarget.value })} />
              </label>
              <label>
                {t('tx.periodTo')}
                <input type="date" value={f.to} min={f.from || undefined} onInput={(e) => set({ to: e.currentTarget.value })} />
              </label>
            </div>
          )}
        </div>
        <div class="actions">
          <button class="btn primary" onClick={props.onClose}>{tn('tx.showResults', props.resultCount)}</button>
          <button class="btn" onClick={() => props.onChange({ ...EMPTY_FILTERS, query: f.query })}>{t('tx.clearFilters')}</button>
        </div>
      </div>
    </Sheet>
  );
}
