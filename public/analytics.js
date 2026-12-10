(() => {
  const current = document.currentScript;
  const measurementId = current && current.dataset.measurementId;
  if (!/^G-[A-Z0-9]+$/.test(measurementId || '')) return;

  window.dataLayer = window.dataLayer || [];
  window.gtag = function gtag(){ window.dataLayer.push(arguments); };
  window.gtag('js', new Date());
  window.gtag('config', measurementId, { anonymize_ip: true });

  const send = (name, parameters = {}) => window.gtag('event', name, parameters);
  document.addEventListener('click', event => {
    const link = event.target.closest('a[href]');
    if (!link) return;
    const href = link.getAttribute('href') || '';
    if (href.startsWith('tel:')) send('click_to_call', { link_location: location.pathname });
    if (/^\/contact(?:[?#]|$)/.test(href)) send('quote_request_click', { link_location: location.pathname });
    if (link.matches('[data-language-toggle]')) send('language_change', { language: document.documentElement.lang === 'es' ? 'en' : 'es' });
  });
  window.addEventListener('texcold:conversion', event => {
    const detail = event.detail || {};
    if (detail.name === 'generate_lead') send('generate_lead', { service: detail.service, property_type: detail.property });
    if (detail.name === 'service_selector_complete') send('service_selector_complete', { service: detail.service, property_type: detail.property });
  });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
})();
