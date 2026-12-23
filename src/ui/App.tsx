import { t } from '../i18n';
import { dismissToast, navigate, useApp, useRoute } from './store';
import { Onboarding } from './Onboarding';
import { CategoriesScreen } from './CategoriesScreen';
import { SettingsScreen } from './SettingsScreen';
import { TransactionsScreen } from './TransactionsScreen';
import { TransactionForm } from './TransactionForm';
import { ImportScreen } from './ImportScreen';
import { RulesScreen } from './RulesScreen';
import { BackupScreen } from './BackupScreen';
import { DescriptionRulesScreen } from './DescriptionRulesScreen';
import { BatchesScreen } from './BatchesScreen';
import { AccountsScreen } from './AccountsScreen';
import { PairsScreen } from './PairsScreen';

function AnalysisScreen() {
  return (
    <main class="screen">
      <header class="screen-head"><h1>{t('nav.analysis')}</h1></header>
      <div class="empty">
        <p class="big">📊</p>
        <p><strong>{t('analysis.soon')}</strong></p>
        <p class="muted">{t('analysis.soonText')}</p>
      </div>
    </main>
  );
}

function Toast() {
  const { toast } = useApp();
  if (!toast) return null;
  return (
    <div class="toast" role="status">
      <span>{toast.message}</span>
      {toast.onAction && (
        <button
          onClick={() => {
            toast.onAction?.();
            dismissToast();
          }}
        >
          {toast.actionLabel}
        </button>
      )}
    </div>
  );
}

export function App() {
  const { ready, settings, categories } = useApp();
  const route = useRoute();

  if (!ready || !settings) return <div class="splash">{t('common.loading')}</div>;
  if (!settings.onboardingDone && categories.length === 0) return <Onboarding />;

  const isForm = route === '/new' || route.startsWith('/edit/') || route === '/import';
  const inAnalysis = route === '/analysis';

  let screen;
  if (route === '/new') screen = <TransactionForm key="new" />;
  else if (route.startsWith('/edit/')) screen = <TransactionForm key={route} editId={route.slice('/edit/'.length)} />;
  else if (route === '/import') screen = <ImportScreen />;
  else if (route === '/rules') screen = <RulesScreen />;
  else if (route === '/backup') screen = <BackupScreen />;
  else if (route === '/desc-rules') screen = <DescriptionRulesScreen />;
  else if (route === '/batches') screen = <BatchesScreen />;
  else if (route === '/accounts') screen = <AccountsScreen />;
  else if (route === '/pairs') screen = <PairsScreen />;
  else if (route === '/categories') screen = <CategoriesScreen />;
  else if (route === '/settings') screen = <SettingsScreen />;
  else if (inAnalysis) screen = <AnalysisScreen />;
  else screen = <TransactionsScreen />;

  return (
    <div class={'app' + (isForm ? ' no-tabs' : '')}>
      {screen}
      <Toast />
      {!isForm && (
        <nav class="tabbar" aria-label="Principal">
          <button class={!inAnalysis ? 'active' : ''} aria-current={!inAnalysis ? 'page' : undefined} onClick={() => navigate('/')}>
            <span>✍️</span>{t('nav.register')}
          </button>
          <button class={inAnalysis ? 'active' : ''} aria-current={inAnalysis ? 'page' : undefined} onClick={() => navigate('/analysis')}>
            <span>📊</span>{t('nav.analysis')}
          </button>
        </nav>
      )}
    </div>
  );
}
