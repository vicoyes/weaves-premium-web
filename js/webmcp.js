(function () {
  'use strict';

  var mc =
    (typeof document !== 'undefined' && document && document.modelContext) ||
    (typeof navigator !== 'undefined' && navigator && navigator.modelContext);

  if (!mc || typeof mc.registerTool !== 'function') return;

  var controller = typeof AbortController === 'function' ? new AbortController() : null;

  var tool = {
    name: 'pedir_diagnostico',
    description:
      'Devuelve el enlace al formulario de diagnóstico gratuito de Weaves para evaluar un proceso operativo del equipo.',
    inputSchema: {
      type: 'object',
      properties: {
        proceso: {
          type: 'string',
          description: 'Proceso operativo que el equipo quiere evaluar (opcional).'
        }
      },
      additionalProperties: false
    },
    execute: function (args) {
      var proceso = args && typeof args.proceso === 'string' ? args.proceso.trim() : '';
      var pathname = (typeof window !== 'undefined' && window.location && window.location.pathname) || '/';
      var isHome =
        pathname === '/' ||
        pathname === '/index.html' ||
        pathname === '/en' ||
        pathname === '/en/' ||
        pathname === '/en/index.html';
      var isEn = pathname === '/en' || pathname.indexOf('/en/') === 0;
      var formUrl = isHome
        ? '#contacto'
        : (isEn ? 'https://getweaves.com/en/contact.html' : 'https://getweaves.com/pages/contacto.html');

      return {
        url: formUrl,
        proceso: proceso || null
      };
    }
  };

  try {
    var options = controller ? { signal: controller.signal } : undefined;
    var registration = options ? mc.registerTool(tool, options) : mc.registerTool(tool);
    if (registration && typeof registration.catch === 'function') {
      registration.catch(function () {});
    }
    if (controller && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener(
        'pagehide',
        function () {
          try {
            controller.abort();
          } catch (_) {}
        },
        { once: true }
      );
    }
  } catch (_) {}
})();
