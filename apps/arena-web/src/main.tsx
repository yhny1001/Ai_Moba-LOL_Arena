import { createRoot } from 'react-dom/client';
import { ArenaApp } from './index.js';

const root = document.getElementById('root');
if (!root) throw new Error('Missing arena root element');
createRoot(root).render(<ArenaApp />);
