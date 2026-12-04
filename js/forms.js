const contactMessages = {"es": {"name_company": "Escribe tu nombre y el de tu empresa.", "email": "Por favor, introduce un email válido.", "phone": "Por favor, introduce un teléfono válido.", "privacy": "Necesitamos tu autorización de privacidad para poder responderte.", "turnstile_missing": "Completa la verificación de seguridad antes de enviar el formulario.", "turnstile_expired": "La verificación de seguridad caducó. Vuelve a completarla.", "turnstile_error": "No pudimos completar la verificación de seguridad. Inténtalo de nuevo o escríbenos — tus datos siguen aquí.", "turnstile_unavailable": "No pudimos cargar la verificación de seguridad. Desactiva bloqueadores, reintenta o escríbenos directamente — tus datos siguen aquí.", "turnstile_retry": "Reintentar verificación", "turnstile_contact_label": " Correo: ", "sending": "Enviando...", "received": "Recibido. Te escribimos en menos de 24 h hábiles.", "send_error": "No pudimos enviar el mensaje. Inténtalo de nuevo o escríbenos a info@getweaves.com.", "network": "Error de conexión. Verifica tu internet e inténtalo de nuevo.", "invalid_email": "Email no válido", "invalid_phone": "Teléfono no válido"}, "en": {"name_company": "Enter your name and company name.", "email": "Enter a valid email address.", "phone": "Enter a valid phone number.", "privacy": "We need your privacy consent to respond.", "turnstile_missing": "Complete the security verification before submitting the form.", "turnstile_expired": "The security verification expired. Please complete it again.", "turnstile_error": "We could not complete the security verification. Try again or email us — your information is still here.", "turnstile_unavailable": "We could not load the security verification. Disable blockers, retry, or email us directly — your information is still here.", "turnstile_retry": "Retry verification", "turnstile_contact_label": " Contact: ", "sending": "Sending...", "received": "Received. We will write to you in less than 24 business hours.", "send_error": "We could not send your message. Try again or email info@getweaves.com.", "network": "Connection error. Check your connection and try again.", "invalid_email": "Invalid email address", "invalid_phone": "Invalid phone number"}};
const contactMessage = (key) => (contactMessages[document.documentElement.lang] || contactMessages.es)[key];
// ===================================
// FORMS.JS - Manejo de formularios
// ===================================

// Form Validation
function validateEmail(email) {
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return re.test(email);
}

function validatePhone(phone) {
    const re = /^[+]?[(]?[0-9]{3}[)]?[-\s.]?[0-9]{3}[-\s.]?[0-9]{4,6}$/;
    return re.test(phone.replace(/\s/g, ''));
}

// Contact Form Handler (backend propio: /api/contacto)
const contactForm = document.getElementById('contactForm');
if (contactForm) {
    const TURNSTILE_API_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    const TURNSTILE_LOAD_TIMEOUT_MS = 9000;
    const statusBox = document.getElementById('contactFormStatus');
    const turnstileEl = contactForm.querySelector('.cf-turnstile[data-sitekey]');
    const turnstileWrap = turnstileEl && typeof turnstileEl.closest === 'function'
        ? turnstileEl.closest('.cf-turnstile-wrap')
        : contactForm.querySelector('.cf-turnstile-wrap');
    let turnstileWidgetId = null;
    let turnstileTokenCache = '';
    let turnstileLoadFailed = false;
    let turnstileLoadTimedOut = false;
    let turnstilePoll = null;
    let turnstileLoadTimer = null;

    function setContactStatus(message, isError) {
        if (!statusBox) return;
        statusBox.textContent = message || '';
        statusBox.style.color = isError ? '#b42318' : '#0b7a6f';
    }

    function clearTurnstileTimers() {
        if (turnstilePoll) {
            clearInterval(turnstilePoll);
            turnstilePoll = null;
        }
        if (turnstileLoadTimer) {
            clearTimeout(turnstileLoadTimer);
            turnstileLoadTimer = null;
        }
    }

    function hideTurnstileFallback() {
        if (!turnstileWrap) return;
        const box = turnstileWrap.querySelector('.cf-turnstile-fallback');
        if (box) box.hidden = true;
    }

    function showTurnstileFallback(messageText) {
        if (!turnstileWrap) return;
        let box = turnstileWrap.querySelector('.cf-turnstile-fallback');
        if (!box) {
            box = document.createElement('div');
            box.className = 'cf-turnstile-fallback' + (String(turnstileWrap.className || '').indexOf('cf-turnstile-wrap--light') !== -1 ? ' cf-turnstile-fallback--light' : '');
            box.setAttribute('role', 'alert');

            const copy = document.createElement('p');
            copy.className = 'cf-turnstile-fallback-text';
            const msgSpan = document.createElement('span');
            msgSpan.className = 'cf-turnstile-fallback-msg';
            copy.appendChild(msgSpan);

            const sep = document.createElement('span');
            sep.textContent = contactMessage('turnstile_contact_label');
            copy.appendChild(sep);

            const mailLink = document.createElement('a');
            mailLink.href = 'mailto:info@getweaves.com';
            mailLink.textContent = 'info@getweaves.com';
            copy.appendChild(mailLink);
            box.appendChild(copy);

            const retryBtn = document.createElement('button');
            retryBtn.type = 'button';
            retryBtn.className = 'cf-turnstile-retry';
            retryBtn.textContent = contactMessage('turnstile_retry');
            retryBtn.addEventListener('click', function () {
                retryTurnstile();
            });
            box.appendChild(retryBtn);
            turnstileWrap.appendChild(box);
        }
        const msgNode = box.querySelector('.cf-turnstile-fallback-msg');
        if (msgNode) msgNode.textContent = messageText || contactMessage('turnstile_unavailable');
        box.hidden = false;
    }

    function clearTurnstileToken() {
        turnstileTokenCache = '';
        const hiddenInput = contactForm.querySelector('input[name="cf-turnstile-response"]');
        if (hiddenInput) hiddenInput.value = '';
    }

    function resetTurnstile() {
        clearTurnstileToken();
        if (window.turnstile && typeof window.turnstile.reset === 'function') {
            try {
                if (turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
                else window.turnstile.reset();
                return true;
            } catch (e) {
                return false;
            }
        }
        return false;
    }

    function getTurnstileToken() {
        if (window.turnstile && typeof window.turnstile.getResponse === 'function' && turnstileWidgetId !== null) {
            try {
                const resp = window.turnstile.getResponse(turnstileWidgetId);
                if (typeof resp === 'string' && resp.trim()) return resp.trim();
            } catch (e) { /* fallback */ }
        }
        const hiddenInput = contactForm.querySelector('input[name="cf-turnstile-response"]');
        if (hiddenInput && hiddenInput.value && hiddenInput.value.trim()) return hiddenInput.value.trim();
        return turnstileTokenCache ? turnstileTokenCache.trim() : '';
    }

    function mountTurnstile() {
        if (!turnstileEl || turnstileEl.dataset.turnstileRendered === '1') return;
        if (!window.turnstile || typeof window.turnstile.render !== 'function') return;
        turnstileLoadFailed = false;
        turnstileLoadTimedOut = false;
        clearTurnstileTimers();
        turnstileEl.dataset.turnstileRendered = '1';
        try {
            turnstileWidgetId = window.turnstile.render(turnstileEl, {
                sitekey: turnstileEl.getAttribute('data-sitekey'),
                theme: turnstileEl.getAttribute('data-theme') || 'light',
                language: turnstileEl.getAttribute('data-language') || document.documentElement.lang || 'es',
                size: turnstileEl.getAttribute('data-size') || 'flexible',
                callback: function (token) {
                    turnstileTokenCache = token || '';
                    hideTurnstileFallback();
                },
                'expired-callback': function () {
                    resetTurnstile();
                    setContactStatus(contactMessage('turnstile_expired'), true);
                },
                'timeout-callback': function () {
                    resetTurnstile();
                    setContactStatus(contactMessage('turnstile_expired'), true);
                },
                'error-callback': function () {
                    clearTurnstileToken();
                    showTurnstileFallback(contactMessage('turnstile_error'));
                    setContactStatus(contactMessage('turnstile_error'), true);
                }
            });
            hideTurnstileFallback();
        } catch (e) {
            delete turnstileEl.dataset.turnstileRendered;
            showTurnstileFallback(contactMessage('turnstile_error'));
            setContactStatus(contactMessage('turnstile_error'), true);
        }
    }

    function loadTurnstileScript(forceReload) {
        if (!turnstileEl) return;
        turnstileLoadFailed = false;
        turnstileLoadTimedOut = false;
        clearTurnstileTimers();

        if (window.turnstile && typeof window.turnstile.render === 'function') {
            mountTurnstile();
            return;
        }

        let script = document.querySelector('script[src*="challenges.cloudflare.com/turnstile/v0/api.js"]');
        if (forceReload && script && typeof script.remove === 'function') {
            script.remove();
            script = null;
        }
        if (!script) {
            script = document.createElement('script');
            script.src = TURNSTILE_API_SRC;
            script.async = true;
            script.defer = true;
            (document.head || document.documentElement).appendChild(script);
        }
        script.addEventListener('load', mountTurnstile);
        script.addEventListener('error', function () {
            turnstileLoadFailed = true;
            clearTurnstileTimers();
            showTurnstileFallback(contactMessage('turnstile_unavailable'));
        });
        window.addEventListener('load', mountTurnstile);

        turnstileLoadTimer = setTimeout(function () {
            turnstileLoadTimer = null;
            if (window.turnstile && typeof window.turnstile.render === 'function') {
                mountTurnstile();
                return;
            }
            if (turnstileEl.dataset.turnstileRendered === '1') return;
            turnstileLoadTimedOut = true;
            clearTurnstileTimers();
            showTurnstileFallback(contactMessage('turnstile_unavailable'));
        }, TURNSTILE_LOAD_TIMEOUT_MS);

        turnstilePoll = setInterval(function () {
            if (window.turnstile && typeof window.turnstile.render === 'function') {
                mountTurnstile();
            } else if (turnstileLoadFailed || turnstileLoadTimedOut) {
                clearTurnstileTimers();
            }
        }, 250);
    }

    function retryTurnstile() {
        if (!turnstileEl) return;
        hideTurnstileFallback();
        setContactStatus('');
        turnstileLoadFailed = false;
        turnstileLoadTimedOut = false;

        if (window.turnstile && typeof window.turnstile.render === 'function') {
            clearTurnstileTimers();
            if (turnstileEl.dataset.turnstileRendered === '1' && turnstileWidgetId !== null) {
                if (!resetTurnstile()) {
                    delete turnstileEl.dataset.turnstileRendered;
                    turnstileWidgetId = null;
                    mountTurnstile();
                }
            } else {
                delete turnstileEl.dataset.turnstileRendered;
                mountTurnstile();
            }
            return;
        }

        delete turnstileEl.dataset.turnstileRendered;
        turnstileWidgetId = null;
        loadTurnstileScript(true);
    }

    if (turnstileEl) {
        loadTurnstileScript(false);
    }

    contactForm.addEventListener('submit', async function(e) {
        e.preventDefault();
        if (this.dataset.sending === '1') return;

        const form = this;
        const data = Object.fromEntries(new FormData(form));
        data.privacidad = !!(form.elements.privacidad && form.elements.privacidad.checked);
        data.marketing = !!(form.elements.marketing && form.elements.marketing.checked);
        data.pagina = window.location.href.split('#')[0];
        data.origen = document.referrer || '';
        data.enviado_en = new Date().toISOString();
        data.idioma = document.documentElement.lang || 'es';
        data.lang = data.idioma;

        // Validation
        if (!data.name || data.name.trim().length < 2 || !data.company || data.company.trim().length < 2) {
            setContactStatus(contactMessage("name_company"), true);
            return;
        }
        if (!validateEmail(data.email || '')) {
            setContactStatus(contactMessage("email"), true);
            return;
        }
        if (data.phone && !validatePhone(data.phone)) {
            setContactStatus(contactMessage("phone"), true);
            return;
        }
        if (!data.privacidad) {
            setContactStatus(contactMessage("privacy"), true);
            return;
        }

        const isHoneypot = !!(data.website && String(data.website).trim() !== '');
        if (!isHoneypot && turnstileEl) {
            mountTurnstile();
            const token = getTurnstileToken();
            if (!token) {
                const unavailable = turnstileLoadFailed || turnstileLoadTimedOut;
                if (unavailable) showTurnstileFallback(contactMessage("turnstile_unavailable"));
                setContactStatus(contactMessage(unavailable ? "turnstile_unavailable" : "turnstile_missing"), true);
                return;
            }
            data['cf-turnstile-response'] = token;
            // Evita reutilizar el token enviado en un posible reintento.
            clearTurnstileToken();
        }

        // Show loading state
        const submitBtn = form.querySelector('button[type="submit"]');
        const originalText = submitBtn ? submitBtn.textContent : '';
        if (submitBtn) {
            submitBtn.textContent = contactMessage("sending");
            submitBtn.disabled = true;
        }
        form.dataset.sending = '1';
        setContactStatus('');

        try {
            const response = await fetch(form.getAttribute('action'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
                body: JSON.stringify(data)
            });
            const result = await response.json().catch(() => null);

            if (response.ok && result && result.ok === true) {
                setContactStatus(contactMessage("received"), false);
                form.reset();
                resetTurnstile();
            } else {
                resetTurnstile();
                setContactStatus((result && result.error) || contactMessage("send_error"), true);
            }
        } catch (error) {
            resetTurnstile();
            setContactStatus(contactMessage("network"), true);
            console.error('Error:', error);
        } finally {
            if (submitBtn) {
                submitBtn.textContent = originalText;
                submitBtn.disabled = false;
            }
            delete form.dataset.sending;
        }
    });
}

// Real-time validation
const emailInputs = document.querySelectorAll('input[type="email"]');
emailInputs.forEach(input => {
    input.addEventListener('blur', function() {
        if (this.value && !validateEmail(this.value)) {
            this.style.borderColor = 'red';
            showError(this, contactMessage("invalid_email"));
        } else {
            this.style.borderColor = '';
            removeError(this);
        }
    });
});

const phoneInputs = document.querySelectorAll('input[type="tel"]');
phoneInputs.forEach(input => {
    input.addEventListener('blur', function() {
        if (this.value && !validatePhone(this.value)) {
            this.style.borderColor = 'red';
            showError(this, contactMessage("invalid_phone"));
        } else {
            this.style.borderColor = '';
            removeError(this);
        }
    });
});

function showError(input, message) {
    removeError(input);
    const error = document.createElement('div');
    error.className = 'error-message';
    error.style.cssText = 'color: red; font-size: 0.875rem; margin-top: 0.25rem;';
    error.textContent = message;
    input.parentElement.appendChild(error);
}

function removeError(input) {
    const error = input.parentElement.querySelector('.error-message');
    if (error) {
        error.remove();
    }
}

// Character counter for textareas
const textareas = document.querySelectorAll('textarea[maxlength]');
textareas.forEach(textarea => {
    const maxLength = textarea.getAttribute('maxlength');
    if (maxLength) {
        const counter = document.createElement('div');
        counter.style.cssText = 'text-align: right; font-size: 0.875rem; color: #6b7280; margin-top: 0.25rem;';
        counter.textContent = `0 / ${maxLength}`;
        textarea.parentElement.appendChild(counter);
        
        textarea.addEventListener('input', function() {
            counter.textContent = `${this.value.length} / ${maxLength}`;
            if (this.value.length >= maxLength * 0.9) {
                counter.style.color = '#f59e0b';
            } else {
                counter.style.color = '#6b7280';
            }
        });
    }
});

// Auto-save form data to localStorage
function autoSaveForm(formId) {
    const form = document.getElementById(formId);
    if (!form) return;

    function collectSafeFields() {
        const data = {};
        form.querySelectorAll('input, select, textarea').forEach(function (el) {
            if (!el.name) return;
            if (el.type === 'password') return;
            if (el.type === 'file') return;
            if (el.dataset && el.dataset.noAutosave === 'true') return;
            if (el.type === 'checkbox') {
                data[el.name] = el.checked ? el.value || '1' : '';
                return;
            }
            data[el.name] = el.value;
        });
        return data;
    }

    const savedData = localStorage.getItem(formId);
    if (savedData) {
        try {
            const data = JSON.parse(savedData);
            Object.keys(data).forEach(function (key) {
                const input = form.querySelector(`[name="${key}"]`);
                if (input && input.type !== 'password' && input.type !== 'file') {
                    if (input.type === 'checkbox') {
                        input.checked = data[key] === '1' || data[key] === true || data[key] === 'on';
                    } else {
                        input.value = data[key];
                    }
                }
            });
        } catch (e) {
            /* ignore */
        }
    }

    form.addEventListener('input', function () {
        localStorage.setItem(formId, JSON.stringify(collectSafeFields()));
    });

    form.addEventListener('change', function () {
        localStorage.setItem(formId, JSON.stringify(collectSafeFields()));
    });

    form.addEventListener('submit', function () {
        localStorage.removeItem(formId);
    });
}

// El formulario de contacto ya no guarda PII en el navegador: limpia restos antiguos.
try { localStorage.removeItem('contactForm'); } catch (e) { /* ignore */ }

// Apply auto-save to forms
['diagnosticForm', 'clientRequestForm'].forEach(formId => {
    autoSaveForm(formId);
});

// File upload preview
function initFileInputPreviews() {
    const fileInputs = document.querySelectorAll('input[type="file"]');
    fileInputs.forEach(input => {
        if (input.dataset.previewBound === '1') return;
        input.dataset.previewBound = '1';

        input.addEventListener('change', function (e) {
            const files = e.target.files;
            const container = input.closest('.form-file') || input.parentElement;
            const existingPreview = container.querySelector('.file-preview');
            if (existingPreview) {
                existingPreview.remove();
            }
            if (!files || files.length === 0) return;

            const preview = document.createElement('div');
            const inFormFile = !!input.closest('.form-file');
            preview.className = inFormFile ? 'file-preview form-file-preview' : 'file-preview';
            if (!inFormFile) {
                preview.style.cssText = 'margin-top: 0.5rem; padding: 0.5rem; background: #f3f4f6; border-radius: 0.25rem;';
            }

            function fmtSize(bytes) {
                if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + ' MB';
                return (bytes / 1024).toFixed(1) + ' KB';
            }

            if (files.length === 1) {
                preview.innerHTML =
                    '<strong>Archivo seleccionado:</strong><br>' +
                    files[0].name +
                    ' (' +
                    fmtSize(files[0].size) +
                    ')';
            } else {
                let list = '';
                for (let i = 0; i < files.length; i++) {
                    list += '<li>' + files[i].name + ' <span style="opacity:0.85">(' + fmtSize(files[i].size) + ')</span></li>';
                }
                preview.innerHTML =
                    '<strong>Archivos seleccionados (' + files.length + '):</strong><ul>' + list + '</ul>';
            }

            container.appendChild(preview);
        });
    });
}

initFileInputPreviews();
