import { render } from 'preact';
import { registerSW } from 'virtual:pwa-register';
import { App } from './ui/App';
import { initApp } from './ui/store';
import './styles.css';

// Pede armazenamento persistente (protege contra limpeza automática, importante no iOS).
navigator.storage?.persist?.().catch(() => undefined);
registerSW({ immediate: true });

render(<App />, document.getElementById('app')!);
initApp();
