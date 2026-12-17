import { createRoot } from 'react-dom/client';
import { Overlay } from './ui/Overlay';
import { Director } from './ui/Director';

createRoot(document.getElementById('root')!).render(
  location.pathname === '/overlay' ? <Overlay /> : <Director />,
);
