import React, { useEffect, useRef, useState } from 'react';

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

function loadGisScript() {
  if (window.google?.accounts?.id) return Promise.resolve();
  const existing = document.querySelector(`script[src="${GIS_SCRIPT_SRC}"]`);
  if (existing) {
    return new Promise((resolve) => {
      existing.addEventListener('load', resolve, { once: true });
      setTimeout(resolve, 1200);
    });
  }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SCRIPT_SRC;
    s.async = true;
    s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load Google Sign-In script'));
    document.head.appendChild(s);
  });
}

export function GoogleSignInButton({ clientId, onCredential, disabled = false, text = 'continue_with' }) {
  const containerRef = useRef(null);
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    if (!clientId) return undefined;
    let active = true;

    loadGisScript()
      .then(() => {
        if (!active || !window.google?.accounts?.id || !containerRef.current) return;
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: (resp) => {
            if (resp?.credential) callbackRef.current?.(resp.credential);
          },
        });
        containerRef.current.innerHTML = '';
        window.google.accounts.id.renderButton(containerRef.current, {
          theme: 'outline',
          size: 'large',
          shape: 'pill',
          width: containerRef.current.offsetWidth || 320,
          text,
        });
      })
      .catch(() => {
        if (active) setLoadError('Google Sign-In unavailable right now');
      });

    return () => {
      active = false;
    };
  }, [clientId, text]);

  if (!clientId) return null;

  return (
    <div className={disabled ? 'pointer-events-none opacity-60' : ''}>
      <div ref={containerRef} className="flex justify-center min-h-[40px]" />
      {loadError && <p className="mt-1 text-center text-[11px] text-[var(--text-muted)]">{loadError}</p>}
    </div>
  );
}
