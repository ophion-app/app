'use dom';

import '@ui-sdk/core/web.css';
import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from '@ui-sdk/react/collapsible';
import './practice-surface.css';

export default function PracticeSurface({
  dom: _dom,
}: {
  dom?: import('expo/dom').DOMProps;
}) {
  return (
    <main className="practice">
      <Collapsible data-variant="card">
        <CollapsibleTrigger>How practice works</CollapsibleTrigger>
        <CollapsiblePanel>
          <p>
            Try a problem on your own. If you get stuck, work through the difficult step,
            then try a different problem without a hint.
          </p>
        </CollapsiblePanel>
      </Collapsible>
    </main>
  );
}
