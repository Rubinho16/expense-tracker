import { t } from '../i18n';
import { navigate, useApp, useRoute } from './store';
import { Onboarding } from './Onboarding';
import { CategoriesScreen } from './CategoriesScreen';
import { SettingsScreen } from './SettingsScreen';

function TransactionsScreen() {
  return (
    <main class="screen">
      <header class="screen-head">
        <h1>{t('tx.title')}</h1>
        <button class="icon-btn" aria-label={t('settings.categories')} onClick={() => navigate('/categories')}>🏷️</button>
        <button class="icon-btn" aria-label={t('settings.title')} onClick={() => navigate('/settings')}>⚙️</button>
      </header>
      <div class="empty">
        <p>{t('tx.empty')}</p>
        <p class="muted">{t('tx.emptyHint')}</p>
      </div>
    </main>
  );
}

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

export function App() {
  const { ready, settings, categories } = useApp();
  const route = useRoute();

  if (!ready || !settings) return <div class="splash">{t('common.loading')}</div>;
  if (!settings.onboardingDone && categories.length === 0) return <Onboarding />;

  const inAnalysis = route === '/analysis';
  return (
    <div class="app">
      {route === '/categories' ? <CategoriesScreen /> : route === '/settings' ? <SettingsScreen /> : inAnalysis ? <AnalysisScreen /> : <TransactionsScreen />}
      <nav class="tabbar" aria-label="Principal">
        <button class={!inAnalysis ? 'active' : ''} aria-current={!inAnalysis ? 'page' : undefined} onClick={() => navigate('/')}>
          <span>✍️</span>{t('nav.register')}
        </button>
        <button class={inAnalysis ? 'active' : ''} aria-current={inAnalysis ? 'page' : undefined} onClick={() => navigate('/analysis')}>
          <span>📊</span>{t('nav.analysis')}
        </button>
      </nav>
    </div>
  );
}
