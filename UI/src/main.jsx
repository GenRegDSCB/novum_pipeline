import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import { THEME_KEY } from './util.js';
import './styles.css';

// A stored theme applies before the first paint
try {
  const theme = localStorage.getItem(THEME_KEY);
  if (theme) document.body.dataset.scheme = theme;
} catch { /* storage blocked: follow the system */ }

// The wheel over a focused number box would step its value: blur it, so the page scrolls instead
addEventListener('wheel', e => e.target.type === 'number' && e.target.blur(), { capture: true, passive: true });

createRoot(document.getElementById('root')).render(<App />);
