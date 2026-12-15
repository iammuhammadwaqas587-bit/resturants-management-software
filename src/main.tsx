import {createRoot} from 'react-dom/client';
import {registerPwaServiceWorker} from '@frontend/packages/offline/index';
import App from './App.tsx';
import './index.css';

registerPwaServiceWorker();
createRoot(document.getElementById('root')!).render(<App />);

