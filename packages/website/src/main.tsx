import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import Practice from './practice';
import './preview.css';

function Preview() {
  const [run, setRun] = useState(0);
  return (
    <main className="preview">
      <figure className="preview-figure">
        <div id="practice-preview"><Practice key={run} /></div>
        <figcaption className="preview-caption">
          <span>Ophion · Иллюстрация сценария, не проверка синхронизации</span>
          <button type="button" onClick={() => setRun((value) => value + 1)}>
            Повторить
          </button>
        </figcaption>
      </figure>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Preview />);
