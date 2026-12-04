// ===================================
// Formulario de contacto (CTA compartido)
// Validación, consentimiento, Turnstile y envío a /api/contacto.
// Usa delegación en document: funciona también cuando el formulario se inyecta
// después de cargar la página (components/contact-form.html).
// ===================================
(function (root) {
    'use strict';

    var TURNSTILE_API_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    var TURNSTILE_LOAD_TIMEOUT_MS = 9000;

    function createTurnstileController(win, doc, callbacks) {
        var cb = callbacks || {};
        var loadTimeoutMs = typeof cb.loadTimeoutMs === 'number' && cb.loadTimeoutMs > 0
            ? cb.loadTimeoutMs
            : TURNSTILE_LOAD_TIMEOUT_MS;
        var pending = [];
        var loadFailed = false;
        var loadTimedOut = false;
        var scriptWired = false;
        var pollTimer = null;
        var loadTimer = null;

        function clearPolling() {
            if (pollTimer !== null && typeof win.clearInterval === 'function') {
                win.clearInterval(pollTimer);
            }
            pollTimer = null;
        }

        function clearLoadTimeout() {
            if (loadTimer !== null && typeof win.clearTimeout === 'function') {
                win.clearTimeout(loadTimer);
            }
            loadTimer = null;
        }

        function clearTimers() {
            clearPolling();
            clearLoadTimeout();
        }

        function resetElement(el) {
            if (el && el.dataset) delete el.dataset.turnstileToken;
            if (!win.turnstile || typeof win.turnstile.reset !== 'function') return false;
            try {
                if (el && el.dataset && el.dataset.turnstileWidgetId !== undefined) {
                    win.turnstile.reset(el.dataset.turnstileWidgetId);
                } else {
                    win.turnstile.reset();
                }
                return true;
            } catch (e) {
                return false;
            }
        }

        function renderWidget(el) {
            if (!el || !el.dataset || el.dataset.turnstileRendered === '1') return;
            var sitekey = typeof el.getAttribute === 'function' ? el.getAttribute('data-sitekey') : '';
            if (!sitekey) return;

            if (!win.turnstile || typeof win.turnstile.render !== 'function') {
                if (pending.indexOf(el) === -1) pending.push(el);
                ensureScript(false);
                return;
            }

            el.dataset.turnstileRendered = '1';
            var theme = el.getAttribute('data-theme') || 'dark';
            var language = el.getAttribute('data-language') || (doc.documentElement && doc.documentElement.lang) || 'es';
            var size = el.getAttribute('data-size') || 'flexible';

            try {
                var widgetId = win.turnstile.render(el, {
                    sitekey: sitekey,
                    theme: theme,
                    language: language,
                    size: size,
                    callback: function (token) {
                        el.dataset.turnstileToken = token || '';
                        if (typeof cb.onVerified === 'function') cb.onVerified(el, token || '');
                    },
                    'expired-callback': function () {
                        delete el.dataset.turnstileToken;
                        resetElement(el);
                        if (typeof cb.onExpired === 'function') cb.onExpired(el);
                    },
                    'timeout-callback': function () {
                        delete el.dataset.turnstileToken;
                        resetElement(el);
                        if (typeof cb.onExpired === 'function') cb.onExpired(el);
                    },
                    'error-callback': function () {
                        delete el.dataset.turnstileToken;
                        if (typeof cb.onError === 'function') cb.onError(el);
                    }
                });
                if (widgetId !== undefined && widgetId !== null) {
                    el.dataset.turnstileWidgetId = String(widgetId);
                }
                if (typeof cb.onReady === 'function') cb.onReady(el);
            } catch (e) {
                delete el.dataset.turnstileRendered;
                if (typeof cb.onError === 'function') cb.onError(el);
            }
        }

        function flush() {
            if (!win.turnstile || typeof win.turnstile.render !== 'function') return;
            loadFailed = false;
            loadTimedOut = false;
            clearTimers();
            var queue = pending.slice();
            pending.length = 0;
            queue.forEach(renderWidget);
        }

        function startLoadTimeout() {
            clearLoadTimeout();
            if (typeof win.setTimeout !== 'function') return;
            loadTimer = win.setTimeout(function () {
                loadTimer = null;
                if (win.turnstile && typeof win.turnstile.render === 'function') {
                    flush();
                    return;
                }
                if (!pending.length) return;
                loadTimedOut = true;
                clearPolling();
                var affected = pending.slice();
                if (typeof cb.onLoadTimeout === 'function') {
                    cb.onLoadTimeout(affected);
                } else if (typeof cb.onLoadError === 'function') {
                    cb.onLoadError(affected);
                }
            }, loadTimeoutMs);
        }

        function ensureScript(forceReload) {
            if (scriptWired && !forceReload) return;
            scriptWired = true;
            loadFailed = false;
            loadTimedOut = false;
            clearTimers();

            var script = typeof doc.querySelector === 'function'
                ? doc.querySelector('script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]')
                : null;

            if (forceReload && script && typeof script.remove === 'function') {
                script.remove();
                script = null;
            }

            if (!script && typeof doc.createElement === 'function') {
                script = doc.createElement('script');
                script.src = TURNSTILE_API_SRC;
                script.async = true;
                script.defer = true;
                var target = doc.head || doc.documentElement;
                if (target && typeof target.appendChild === 'function') {
                    target.appendChild(script);
                }
            }

            if (script && typeof script.addEventListener === 'function') {
                script.addEventListener('load', flush);
                script.addEventListener('error', function () {
                    loadFailed = true;
                    clearTimers();
                    if (typeof cb.onLoadError === 'function') cb.onLoadError(pending.slice());
                });
            }

            if (typeof win.addEventListener === 'function') {
                win.addEventListener('load', flush);
            }

            startLoadTimeout();

            if (typeof win.setInterval === 'function') {
                pollTimer = win.setInterval(function () {
                    if (win.turnstile && typeof win.turnstile.render === 'function') {
                        flush();
                    } else if (loadFailed || loadTimedOut) {
                        clearPolling();
                    }
                }, 250);
            }
        }

        function mount(scope) {
            var target = scope || doc;
            if (!target || typeof target.querySelectorAll !== 'function') return;
            var nodes = target.querySelectorAll('.cf-turnstile[data-sitekey]');
            for (var i = 0; i < nodes.length; i += 1) {
                renderWidget(nodes[i]);
            }
        }

        function retry(scope) {
            var target = scope || doc;
            if (!target || typeof target.querySelectorAll !== 'function') return;
            var nodes = target.querySelectorAll('.cf-turnstile[data-sitekey]');
            if (!nodes.length && typeof target.closest === 'function') {
                var wrap = target.closest('.cf-turnstile-wrap');
                if (wrap) nodes = wrap.querySelectorAll('.cf-turnstile[data-sitekey]');
            }
            if (!nodes.length) return;

            loadFailed = false;
            loadTimedOut = false;

            if (win.turnstile && typeof win.turnstile.render === 'function') {
                clearTimers();
                for (var i = 0; i < nodes.length; i += 1) {
                    var el = nodes[i];
                    if (el.dataset && el.dataset.turnstileRendered === '1' && el.dataset.turnstileWidgetId !== undefined) {
                        if (resetElement(el)) {
                            if (typeof cb.onReady === 'function') cb.onReady(el);
                        } else {
                            delete el.dataset.turnstileRendered;
                            delete el.dataset.turnstileWidgetId;
                            renderWidget(el);
                        }
                    } else {
                        if (el.dataset) delete el.dataset.turnstileRendered;
                        renderWidget(el);
                    }
                }
                return;
            }

            for (var j = 0; j < nodes.length; j += 1) {
                if (nodes[j].dataset) {
                    delete nodes[j].dataset.turnstileRendered;
                    delete nodes[j].dataset.turnstileWidgetId;
                    delete nodes[j].dataset.turnstileToken;
                }
                if (pending.indexOf(nodes[j]) === -1) pending.push(nodes[j]);
            }
            ensureScript(true);
        }

        function getToken(form) {
            if (!form || typeof form.querySelector !== 'function') return '';
            var el = form.querySelector('.cf-turnstile');
            if (win.turnstile && typeof win.turnstile.getResponse === 'function' && el && el.dataset && el.dataset.turnstileWidgetId !== undefined) {
                try {
                    var resp = win.turnstile.getResponse(el.dataset.turnstileWidgetId);
                    if (typeof resp === 'string' && resp.trim()) return resp.trim();
                } catch (e) { /* fallback below */ }
            }
            var input = form.querySelector('input[name="cf-turnstile-response"]');
            if (input && typeof input.value === 'string' && input.value.trim()) {
                return input.value.trim();
            }
            if (el && el.dataset && typeof el.dataset.turnstileToken === 'string' && el.dataset.turnstileToken.trim()) {
                return el.dataset.turnstileToken.trim();
            }
            return '';
        }

        function consumeToken(form) {
            if (!form || typeof form.querySelector !== 'function') return;
            var el = form.querySelector('.cf-turnstile');
            if (el && el.dataset) delete el.dataset.turnstileToken;
            var input = form.querySelector('input[name="cf-turnstile-response"]');
            if (input) input.value = '';
        }

        function reset(form) {
            consumeToken(form);
            var el = form && typeof form.querySelector === 'function' ? form.querySelector('.cf-turnstile') : null;
            resetElement(el);
        }

        return {
            mount: mount,
            retry: retry,
            getToken: getToken,
            consumeToken: consumeToken,
            reset: reset,
            hasLoadFailed: function () { return loadFailed || loadTimedOut; }
        };
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = { createTurnstileController: createTurnstileController };
    }

    if (typeof window === 'undefined' || typeof document === 'undefined') {
        return;
    }

    var isEnglish = document.documentElement.lang === 'en';
    var messages = isEnglish ? {
        sending: 'Sending…',
        submit: 'Send and request a call',
        invalid: 'Check the highlighted fields.',
        turnstileMissing: 'Complete the security verification before submitting the form.',
        turnstileExpired: 'The security verification expired. Please complete it again.',
        turnstileError: 'We could not complete the security verification. Try again or email us — your information is still here.',
        turnstileUnavailable: 'We could not load the security verification. Disable blockers, retry, or email us directly — your information is still here.',
        turnstileRetry: 'Retry verification',
        network: 'We could not send the form. Try again or email info@getweaves.com — your information is still here.'
    } : {
        sending: 'Enviando…',
        submit: 'Enviar y pedir la llamada',
        invalid: 'Revisa los campos marcados.',
        turnstileMissing: 'Completa la verificación de seguridad antes de enviar el formulario.',
        turnstileExpired: 'La verificación de seguridad caducó. Vuelve a completarla.',
        turnstileError: 'No pudimos completar la verificación de seguridad. Inténtalo de nuevo o escríbenos — tus datos siguen aquí.',
        turnstileUnavailable: 'No pudimos cargar la verificación de seguridad. Desactiva bloqueadores, reintenta o escríbenos directamente — tus datos siguen aquí.',
        turnstileRetry: 'Reintentar verificación',
        network: 'No pudimos enviar el formulario. Vuelve a intentarlo o escríbenos a info@getweaves.com — tus datos siguen aquí.'
    };

    var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

    function setTurnstileError(form, message) {
        if (!form) return;
        var err = form.querySelector('#cf-turnstile-err');
        if (!err) return;
        if (message) {
            err.textContent = message;
            err.hidden = false;
        } else {
            err.hidden = true;
        }
    }

    function findTurnstileWrap(target) {
        if (!target) return null;
        if (typeof target.closest === 'function') {
            var direct = target.closest('.cf-turnstile-wrap');
            if (direct) return direct;
        }
        if (typeof target.querySelector === 'function') {
            return target.querySelector('.cf-turnstile-wrap');
        }
        return null;
    }

    function hideTurnstileFallback(target) {
        var wrap = findTurnstileWrap(target);
        if (!wrap) return;
        var box = wrap.querySelector('.cf-turnstile-fallback');
        if (box) box.hidden = true;
    }

    function showTurnstileFallback(target, messageText) {
        var wrap = findTurnstileWrap(target);
        if (!wrap) return;
        var box = wrap.querySelector('.cf-turnstile-fallback');
        if (!box) {
            box = document.createElement('div');
            box.className = 'cf-turnstile-fallback' + (String(wrap.className || '').indexOf('cf-turnstile-wrap--light') !== -1 ? ' cf-turnstile-fallback--light' : '');
            box.setAttribute('role', 'alert');

            var copy = document.createElement('p');
            copy.className = 'cf-turnstile-fallback-text';
            var msgNode = document.createElement('span');
            msgNode.className = 'cf-turnstile-fallback-msg';
            copy.appendChild(msgNode);

            var sep = document.createElement('span');
            sep.textContent = isEnglish ? ' Contact: ' : ' Correo: ';
            copy.appendChild(sep);

            var mailLink = document.createElement('a');
            mailLink.href = 'mailto:info@getweaves.com';
            mailLink.textContent = 'info@getweaves.com';
            copy.appendChild(mailLink);
            box.appendChild(copy);

            var retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'cf-turnstile-retry';
            retryBtn.textContent = messages.turnstileRetry;
            retryBtn.addEventListener('click', function () {
                var form = typeof wrap.closest === 'function' ? wrap.closest('#contacto-form') : null;
                hideTurnstileFallback(wrap);
                if (form) {
                    setTurnstileError(form, '');
                    setStatus(form, '');
                }
                turnstileController.retry(wrap);
            });
            box.appendChild(retryBtn);
            wrap.appendChild(box);
        }

        var msgSpan = box.querySelector('.cf-turnstile-fallback-msg');
        if (msgSpan) msgSpan.textContent = messageText || messages.turnstileUnavailable;
        box.hidden = false;
    }

    function showFallbackForWidgets(widgets, messageText) {
        var list = Array.isArray(widgets) && widgets.length ? widgets : document.querySelectorAll('.cf-turnstile[data-sitekey]');
        for (var i = 0; i < list.length; i += 1) {
            showTurnstileFallback(list[i], messageText);
        }
    }

    var turnstileController = createTurnstileController(window, document, {
        onReady: function (el) {
            hideTurnstileFallback(el);
            var form = el && typeof el.closest === 'function' ? el.closest('#contacto-form') : null;
            if (form) setTurnstileError(form, '');
        },
        onVerified: function (el) {
            hideTurnstileFallback(el);
            var form = el && typeof el.closest === 'function' ? el.closest('#contacto-form') : null;
            if (form) setTurnstileError(form, '');
        },
        onExpired: function (el) {
            var form = el && typeof el.closest === 'function' ? el.closest('#contacto-form') : null;
            if (form) {
                setTurnstileError(form, messages.turnstileExpired);
                setStatus(form, messages.turnstileExpired, true);
            }
        },
        onError: function (el) {
            showTurnstileFallback(el, messages.turnstileError);
            var form = el && typeof el.closest === 'function' ? el.closest('#contacto-form') : null;
            if (form) {
                setTurnstileError(form, messages.turnstileError);
                setStatus(form, messages.turnstileError, true);
            }
        },
        onLoadError: function (widgets) {
            showFallbackForWidgets(widgets, messages.turnstileUnavailable);
        },
        onLoadTimeout: function (widgets) {
            showFallbackForWidgets(widgets, messages.turnstileUnavailable);
        }
    });

    root.WeavesTurnstile = turnstileController;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () {
            turnstileController.mount(document);
        });
    } else {
        turnstileController.mount(document);
    }

    document.addEventListener('weave:contact-form-loaded', function (event) {
        var slot = event && event.detail && event.detail.slot ? event.detail.slot : document;
        turnstileController.mount(slot);
    });

    function rulesFor() {
        return {
            nombre: {
                el: 'cf-nombre', err: 'cf-nombre-err',
                test: function (v) { return v.trim().length >= 2; }
            },
            empresa: {
                el: 'cf-empresa', err: 'cf-empresa-err',
                test: function (v) { return v.trim().length >= 2; }
            },
            email: {
                el: 'cf-email', err: 'cf-email-err',
                test: function (v) { return EMAIL_RE.test(v.trim()); }
            },
            proceso: {
                el: 'cf-proceso', err: 'cf-proceso-err',
                test: function (v) { return v.trim() !== ''; }
            },
            privacidad: {
                el: 'cf-privacidad', err: 'cf-privacidad-err',
                test: function (_, el) { return el.checked; }
            }
        };
    }

    function setError(form, rule, hasError) {
        var input = form.querySelector('#' + rule.el);
        var err = form.querySelector('#' + rule.err);
        if (!input || !err) return;
        input.setAttribute('aria-invalid', hasError ? 'true' : 'false');
        err.hidden = !hasError;
    }

    function validate(form, rules) {
        var firstInvalid = null;
        Object.keys(rules).forEach(function (name) {
            var rule = rules[name];
            var input = form.querySelector('#' + rule.el);
            if (!input) return;
            var ok = rule.test(input.value || '', input);
            setError(form, rule, !ok);
            if (!ok && !firstInvalid) firstInvalid = input;
        });
        return firstInvalid;
    }

    function setStatus(form, message, isError) {
        var box = form.querySelector('#cf-status');
        if (!box) return;
        box.textContent = message || '';
        box.className = 'cf-status' + (isError ? ' is-error' : '');
    }

    function setLoading(form, isLoading) {
        var btn = form.querySelector('.cf-submit');
        var label = form.querySelector('.cf-submit-label');
        if (!btn) return;
        btn.disabled = isLoading;
        btn.setAttribute('aria-busy', isLoading ? 'true' : 'false');
        if (label) label.textContent = isLoading ? messages.sending : messages.submit;
    }

    function hidden(form, name, value) {
        var input = form.elements[name];
        if (input) input.value = value;
    }

    function fillTracking(form) {
        var params = new URLSearchParams(window.location.search);
        hidden(form, 'pagina', window.location.href.split('#')[0]);
        hidden(form, 'origen', document.referrer || '');
        hidden(form, 'utm_source', params.get('utm_source') || '');
        hidden(form, 'utm_medium', params.get('utm_medium') || '');
        hidden(form, 'utm_campaign', params.get('utm_campaign') || '');
        hidden(form, 'enviado_en', new Date().toISOString());
    }

    function payload(form, turnstileToken) {
        var data = {};
        new FormData(form).forEach(function (value, key) { data[key] = value; });
        data.privacidad = form.elements.privacidad.checked;
        data.marketing = form.elements.marketing.checked;
        data.idioma = document.documentElement.lang || 'es';
        data.lang = data.idioma;
        data['cf-turnstile-response'] = turnstileToken;
        return data;
    }

    function showSuccess(form) {
        var scope = form.closest('.contact-inner') || form.parentNode;
        var success = scope.querySelector('#cf-success');
        if (!success) return;
        form.hidden = true;
        success.hidden = false;
        if (typeof success.focus === 'function') success.focus();
        try {
            window.dataLayer = window.dataLayer || [];
            window.dataLayer.push({ event: 'contacto_enviado', proceso: form.elements.proceso.value });
        } catch (e) { /* la analítica nunca debe romper el envío */ }
    }

    // Limpia el error en cuanto la persona corrige el campo (delegado).
    function clearOnFix(event) {
        var input = event.target;
        if (!input || !input.id) return;
        var form = input.closest('#contacto-form');
        if (!form) return;
        var rules = rulesFor();
        Object.keys(rules).forEach(function (name) {
            var rule = rules[name];
            if (rule.el !== input.id) return;
            if (input.getAttribute('aria-invalid') === 'true' && rule.test(input.value || '', input)) {
                setError(form, rule, false);
            }
        });
    }
    document.addEventListener('input', clearOnFix);
    document.addEventListener('change', clearOnFix);

    document.addEventListener('submit', function (event) {
        var form = event.target;
        if (!form || form.id !== 'contacto-form') return;
        event.preventDefault();
        if (form.dataset.sending === '1') return;

        var rules = rulesFor();
        var firstInvalid = validate(form, rules);
        if (firstInvalid) {
            setStatus(form, messages.invalid, true);
            if (typeof firstInvalid.focus === 'function') firstInvalid.focus();
            return;
        }

        // Trampa para bots: si el campo oculto viene relleno, fingimos éxito y no enviamos nada.
        if (form.elements.website && form.elements.website.value.trim() !== '') { showSuccess(form); return; }

        turnstileController.mount(form);
        var turnstileToken = turnstileController.getToken(form);
        if (!turnstileToken) {
            var unavailable = turnstileController.hasLoadFailed();
            var errMsg = unavailable ? messages.turnstileUnavailable : messages.turnstileMissing;
            if (unavailable) showTurnstileFallback(form, errMsg);
            setTurnstileError(form, errMsg);
            setStatus(form, errMsg, true);
            return;
        }

        setTurnstileError(form, '');
        setStatus(form, '');
        setLoading(form, true);
        form.dataset.sending = '1';
        fillTracking(form);

        var bodyJson = JSON.stringify(payload(form, turnstileToken));
        // Un token de Turnstile es de un solo uso: evita reutilizarlo en reintentos.
        turnstileController.consumeToken(form);

        var controller = typeof AbortController === 'function' ? new AbortController() : null;
        var timer = controller ? setTimeout(function () { controller.abort(); }, 15000) : null;

        fetch(form.getAttribute('action'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
            body: bodyJson,
            signal: controller ? controller.signal : undefined
        })
            .then(function (response) {
                return response.json()
                    .catch(function () { return null; })
                    .then(function (data) { return { ok: response.ok, data: data }; });
            })
            .then(function (result) {
                if (!result.ok || !result.data || result.data.ok !== true) {
                    var err = new Error((result.data && result.data.error) || messages.network);
                    err.userMessage = (result.data && result.data.error) || messages.network;
                    throw err;
                }
                turnstileController.reset(form);
                showSuccess(form);
                // Solo aquí: el camino de la trampa de bots también llama a showSuccess.
                document.dispatchEvent(new CustomEvent('weave:form-success', {
                    detail: {
                        form: 'contacto',
                        proceso: (form.elements.proceso && form.elements.proceso.value) || ''
                    }
                }));
            })
            .catch(function (err) {
                // Tras cualquier fallo, resetea Turnstile para generar un token nuevo sin borrar los datos escritos.
                turnstileController.reset(form);
                setStatus(form, (err && err.userMessage) || messages.network, true);
            })
            .then(function () {
                if (timer) clearTimeout(timer);
                setLoading(form, false);
                delete form.dataset.sending;
            });
    });
})(typeof window !== 'undefined' ? window : globalThis);
