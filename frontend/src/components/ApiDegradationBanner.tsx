import { useEffect, useState } from 'react';
import { onApiHealthChange, isApiDegraded } from '../services/apiHealth';

// The honest-degradation banner: when the backend is unreachable, customers
// see one clear sentence explaining the situation instead of infinite
// spinners and misleading errors. Non-blocking — the catalog shell stays
// browsable (cart is local) while the truth is visible.
export default function ApiDegradationBanner() {
  const [degraded, setDegraded] = useState(isApiDegraded());

  useEffect(() => onApiHealthChange(setDegraded), []);

  if (!degraded) return null;
  return (
    <div role="alert" className="bg-amber-100 text-amber-900 text-center text-sm font-medium px-4 py-2.5 border-b border-amber-300">
      We're having trouble reaching our store right now — ordering and sign-in may not work.
      Everything should be back shortly; please check back soon.
    </div>
  );
}
