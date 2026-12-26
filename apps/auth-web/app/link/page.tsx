import { Suspense } from 'react';
import LinkDevice from './LinkDevice';

export default function LinkPage() {
  return (
    <Suspense fallback={<div className="card">Loading…</div>}>
      <LinkDevice />
    </Suspense>
  );
}
