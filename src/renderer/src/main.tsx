import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts';
import './styles.css';
import { App } from './App';
import { useStore } from './lib/store';
import * as actions from './lib/actions';
import { player } from './lib/player';

// test handle for the development harness (src/main/devhook.ts)
if (import.meta.env.DEV) Object.assign(window, { __kg: { useStore, actions, player } });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
