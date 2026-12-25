import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../index.css';
import './embed.css';
import { EmbedApp } from './EmbedApp';

// The page around the frame can pick a theme (?theme=dark) to match itself;
// otherwise the visitor's system decides.
const theme = new URLSearchParams(window.location.search).get('theme');
if (theme === 'light' || theme === 'dark') {
  document.documentElement.dataset.theme = theme;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <EmbedApp path={window.location.pathname} />
  </StrictMode>,
);
