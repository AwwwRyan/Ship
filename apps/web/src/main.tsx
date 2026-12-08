import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Only the weights DESIGN.md section 4 lists; Fontsource sets font-display: swap.
import '@fontsource/big-shoulders-display/800';
import '@fontsource/big-shoulders-display/900';
import '@fontsource/saira-stencil-one/400';
import '@fontsource/jetbrains-mono/400';
import '@fontsource/jetbrains-mono/600';
import '@fontsource/archivo/400';
import '@fontsource/archivo/500';
import '@fontsource/archivo/600';
import './styles/base.css';
import { App } from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
