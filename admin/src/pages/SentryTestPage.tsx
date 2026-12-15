import { useState } from 'react';
import { appEnv, captureTestError } from '@/lib/sentry';

/** Only routed outside production: lets you confirm on staging that errors reach Sentry with the right environment. */
export function SentryTestPage() {
  const [sent, setSent] = useState(false);
  return (
    <div>
      <h2>Sentry test</h2>
      <p>Environment: {appEnv}</p>
      <button
        className="btn"
        onClick={() => {
          captureTestError();
          setSent(true);
        }}
      >
        Send test error
      </button>
      {sent && <p>Sent. Check the Sentry issue list for this environment.</p>}
    </div>
  );
}
