import { Suspense } from 'react';
import ConsentForm from './ConsentForm';

export default function ConsentPage() {
  return (
    <Suspense fallback={<div className="card">Loading…</div>}>
      <ConsentForm />
    </Suspense>
  );
}
