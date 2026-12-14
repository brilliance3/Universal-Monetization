import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MonetizationProvider } from '@brilliance/monetization-react';
import { monetization } from './monetization.provider';
import { App } from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MonetizationProvider monetization={monetization}>
      <App />
    </MonetizationProvider>
  </StrictMode>,
);
