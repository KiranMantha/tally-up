import { buildRoutes, component, createRouter, getNotFound, html, mount, setDev, type PageModule } from 'finewire';
import { online, pending, startSync, syncError } from './store';
import './style.css';

setDev(import.meta.env.DEV);
startSync();
// production only: in development a cache would hide your edits
if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js');

const modules = import.meta.glob('./routes/**/*.ts', { eager: true }) as Record<string, PageModule>;
const router = createRouter(buildRoutes(modules), { notFound: getNotFound(modules) });

const outlet = document.createElement('main');
const status = () => {
  const waiting = pending() ? `${pending()} change${pending() > 1 ? 's' : ''} waiting to sync` : '';
  return online() ? waiting || 'Synced' : `Offline. ${waiting || 'Changes are saved on this device.'}`;
};
const Layout = component(
  () => html`
    <header><nav><a class="brand" href="/">Tally Up</a><span role="status" class=${() => (online() && !pending() ? 'pill' : 'pill warn')}>${status}</span></nav></header>
    <p class="error" role="alert">${syncError}</p>
    ${outlet}
  `,
);

mount(Layout(), document.getElementById('root')!);
router.mount(outlet);
