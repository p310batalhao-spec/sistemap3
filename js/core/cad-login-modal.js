// ====================================================================
// Sistema P3 — Modal único de login CAD + Quimera (reutilizável)
// ====================================================================
// 01/09/2026, pedido explícito do usuário: existiam 4 cópias divergentes
// do mesmo formulário (page/autores.html via js/core/cad-status-banner.js;
// js/preditivaCAD.js com lógica própria; page/rastreamento-guarnicao.html
// com lógica inline própria; page/consulta-pessoa.html/js/consulta-pessoa.js
// com o modal mais completo, CAD+Quimera). "quero que tenha um modal logo
// no index para fazer o login no CAD e QUIMERA que seja reutilizável em
// todas as páginas que necessitem dessas credenciais, retirando os campos
// de login dessas páginas e passando para um local único."
//
// Mesmo padrão de injeção de js/pessoa-modal.js: injeta CSS/HTML sob
// demanda (garantirEstilos/garantirModal, idempotentes), API global
// mínima. Qualquer página que precise do login CAD/Quimera só inclui:
//   <script src="../js/core/atualizador-local.js"></script>
//   <script src="../js/core/cad-login-modal.js"></script>
// e chama CadLoginModal.abrir() (de um botão) e, se quiser um indicador
// de status, CadLoginModal.montarBadge(elementoContainer).
//
// Salva SEMPRE nos dois lados (Apps Script + servidor local), igual o
// cad-status-banner.js já fazia — preserva o comportamento de páginas
// que dependem só do Apps Script (Preditiva CAD, Rastreamento de
// guarnição) e das que dependem só do servidor local (Consulta
// Integrada, Denúncias Recorrentes), sem cada página precisar saber
// qual delas usar.
(function (global) {
    'use strict';
    if (global.CadLoginModal) return;

    const GAS_CAD_URL = 'https://script.google.com/macros/s/AKfycbwuyKpN4AbmV_CmQfZr2olClY1JveArwKEcJE3__DFf74xfnd3AlhXqnde7RPkXDlqx/exec';
    const TOKEN_GEO_KEY = 'geo_cookie_p3';
    const TOKEN_GEO_TS_KEY = 'geo_cookie_ts_p3';
    const TOKEN_TTL_MS = 23 * 60 * 60 * 1000; // 23h — mesma janela usada antes em preditivaCAD.js/cad-status-banner.js
    const CAD_LOGIN_KEY = 'cad_login_p3';

    async function fetchCAD(acao, params) {
        const qs = new URLSearchParams(Object.assign({ acao: acao }, params || {})).toString();
        const resp = await fetch(GAS_CAD_URL + '?' + qs, { redirect: 'follow' });
        const texto = await resp.text();
        let data;
        try { data = JSON.parse(texto); }
        catch (e) { throw new Error('Resposta do Apps Script não é JSON válido: ' + texto.substring(0, 200)); }
        return data;
    }

    function garantirEstilos() {
        if (document.getElementById('clm-estilos')) return;
        const style = document.createElement('style');
        style.id = 'clm-estilos';
        style.textContent = `
            #clm-overlay { display:none; position:fixed; inset:0; background:rgba(0,0,0,.55); z-index:9200; align-items:center; justify-content:center; padding:20px; }
            #clm-overlay.aberto { display:flex; }
            .clm-box { background:var(--p3-surface,#fff); border:1px solid var(--p3-border,#ddd); border-radius:12px; max-width:520px; width:100%; overflow:hidden; box-shadow:0 16px 48px rgba(0,0,0,.35); max-height:90vh; overflow-y:auto; font-family:var(--p3-font, 'Inter', 'Segoe UI', Arial, sans-serif); }
            .clm-head { background:var(--p3-blue-700,#2f5fdd); color:#fff; padding:14px 18px; display:flex; justify-content:space-between; align-items:center; font-weight:700; font-size:.95rem; position:sticky; top:0; }
            .clm-head button { background:none; border:none; color:rgba(255,255,255,.75); font-size:1.3rem; cursor:pointer; line-height:1; }
            .clm-body { padding:18px; }
            .clm-secao-titulo { font-size:11.5px; font-weight:700; text-transform:uppercase; letter-spacing:.04em; color:var(--p3-text-muted,#7a7a72); margin:16px 0 8px; }
            .clm-secao-titulo:first-child { margin-top:0; }
            .clm-body label { display:block; font-size:.75rem; font-weight:700; text-transform:uppercase; color:var(--p3-text-muted,#7a7a72); margin-bottom:5px; }
            .clm-body input { width:100%; box-sizing:border-box; padding:9px 10px; border:2px solid var(--p3-border,#ddd); border-radius:6px; font-size:.92rem; margin-bottom:12px; background:var(--p3-bg,#fafaf8); color:var(--p3-text,#1c1c1a); }
            .clm-body input:focus { border-color:var(--p3-blue-700,#2f5fdd); outline:none; }
            .clm-instrucao { background:var(--p3-bg,#fafaf8); border-left:3px solid var(--p3-blue-700,#2f5fdd); padding:10px 14px; border-radius:0 6px 6px 0; font-size:12px; line-height:1.7; margin-bottom:14px; color:var(--p3-text,#1c1c1a); }
            .clm-body input.clm-token-field { height:46px; font-size:1.05rem; text-align:center; letter-spacing:3px; font-family:monospace; }
            #clm-msg { font-size:.8rem; margin-top:6px; min-height:1.2em; }
            .clm-foot { padding:0 18px 18px; display:flex; gap:8px; justify-content:flex-end; }
            .clm-foot .clm-cancelar { background:var(--p3-bg,#fafaf8); color:var(--p3-text,#1c1c1a); border:1px solid var(--p3-border,#ddd); border-radius:5px; padding:8px 16px; cursor:pointer; font-size:.85rem; }
            .clm-foot .clm-salvar { background:var(--p3-blue-700,#2f5fdd); color:#fff; border:none; border-radius:5px; padding:8px 16px; cursor:pointer; font-size:.85rem; font-weight:700; }
            .clm-badge { display:inline-flex; align-items:center; gap:6px; font-size:12px; padding:5px 10px; border-radius:999px; background:var(--p3-blue-100,#eef2fd); color:var(--p3-text,#1c1c1a); cursor:pointer; border:1px solid var(--p3-border,#ddd); }
            .clm-badge:hover { opacity:.85; }
        `;
        document.head.appendChild(style);
    }

    function garantirModal() {
        garantirEstilos();
        if (document.getElementById('clm-overlay')) return;
        const div = document.createElement('div');
        div.id = 'clm-overlay';
        div.innerHTML = `
            <div class="clm-box">
                <div class="clm-head">
                    🔑 Tokens do dia (CAD e Quimera)
                    <button type="button" id="clm-btn-fechar-x" title="Fechar">✕</button>
                </div>
                <div class="clm-body">
                    <div class="clm-secao-titulo">⚡ Gerar os tokens (CAD + Quimera)</div>
                    <div class="clm-instrucao">
                        Clique no botão abaixo: o P3 faz login nos dois sistemas e <strong>dispara os dois códigos</strong>
                        pro seu e-mail cadastrado. Depois é só <strong>abrir o e-mail, copiar os dois</strong> e colar nos
                        campos abaixo (Token do CAD e Código do Quimera) → ✅ Salvar.
                    </div>
                    <button type="button" id="clm-btn-enviar" style="width:100%;background:#1e6b34;color:#fff;border:none;border-radius:6px;padding:11px 12px;cursor:pointer;font-size:.88rem;font-weight:700;margin-bottom:6px;">📨 Gerar e enviar os 2 códigos pro meu e-mail</button>
                    <div id="clm-auto-msg" style="font-size:.78rem;min-height:1.1em;color:var(--p3-text-muted,#7a7a72);margin-bottom:6px;"></div>

                    <div class="clm-instrucao">
                        🔐 Login e senha do <strong>CAD, Quimera e PMAL</strong> ficam em <strong>Meu Perfil</strong>
                        (cadastro único por usuário). Aqui você só cola os <strong>tokens do dia</strong>.
                        <span style="color:#b46400">⚠️ O token do CAD expira em 24h; o código do Quimera dura algumas horas.</span>
                    </div>

                    <div class="clm-secao-titulo">Token do CAD (do dia)</div>
                    <label>Token de acesso (ex: TK2037113550):</label>
                    <input type="text" id="clm-token-cad" class="clm-token-field" placeholder="TK2037113550">

                    <div class="clm-secao-titulo">Código do Quimera (do dia, opcional)</div>
                    <label>Código de 6 dígitos:</label>
                    <input type="text" id="clm-token-quimera" class="clm-token-field" placeholder="000000" inputmode="numeric" maxlength="6">

                    <div id="clm-msg"></div>
                </div>
                <div class="clm-foot">
                    <button type="button" class="clm-cancelar" id="clm-btn-fechar">Cancelar</button>
                    <button type="button" class="clm-salvar" id="clm-btn-salvar">✅ Salvar</button>
                </div>
            </div>
        `;
        document.body.appendChild(div);

        document.getElementById('clm-token-cad').addEventListener('input', function () { this.value = this.value.toUpperCase(); });
        document.getElementById('clm-token-quimera').addEventListener('input', function () { this.value = this.value.replace(/\D/g, ''); });
        document.getElementById('clm-btn-fechar-x').addEventListener('click', fechar);
        document.getElementById('clm-btn-fechar').addEventListener('click', fechar);
        document.getElementById('clm-btn-salvar').addEventListener('click', salvar);
        document.getElementById('clm-btn-enviar').addEventListener('click', async function (e) {
            e.preventDefault();
            const msg = document.getElementById('clm-auto-msg');
            if (typeof P3AtualizadorLocal === 'undefined' || !(await P3AtualizadorLocal.disponivel())) {
                msg.style.color = 'var(--p3-danger,#c0392b)'; msg.textContent = 'Servidor local não está rodando.'; return;
            }
            msg.style.color = 'var(--p3-text-muted,#7a7a72)'; msg.textContent = '📨 Enviando os códigos pro seu e-mail...';
            try {
                const r = await P3AtualizadorLocal.enviarCodigos();
                const c = r.cad || {}, q = r.quimera || {};
                msg.style.color = (c.ok && q.ok) ? '#1e6b34' : '#b46400';
                msg.textContent = `CAD: ${c.ok ? '✅ enviado' : '❌ ' + (c.erro || '')} · Quimera: ${q.ok ? '✅ enviado' : '❌ ' + (q.erro || '')} — veja o e-mail e cole os códigos abaixo.`;
            } catch (e2) { msg.style.color = 'var(--p3-danger,#c0392b)'; msg.textContent = 'Erro: ' + e2.message; }
        });
        div.addEventListener('click', function (e) { if (e.target === div) fechar(); });
    }

    async function abrir() {
        garantirModal();
        document.getElementById('clm-overlay').classList.add('aberto');
        document.getElementById('clm-token-cad').value = '';
        document.getElementById('clm-token-quimera').value = '';
        const msgEl = document.getElementById('clm-msg');
        const autoMsg = document.getElementById('clm-auto-msg');
        msgEl.style.color = 'var(--p3-text-muted,#7a7a72)';
        msgEl.textContent = 'Carregando status...';
        try {
            if (typeof P3AtualizadorLocal !== 'undefined' && await P3AtualizadorLocal.disponivel()) {
                let perfil = null;
                try { perfil = await P3AtualizadorLocal.perfilStatus(); } catch (e) { /* exe antigo */ }
                const temCad = perfil && perfil.cad && perfil.cad.login && perfil.cad.temSenha;
                if (!temCad) {
                    msgEl.style.color = '#b46400';
                    msgEl.innerHTML = '⚠️ Cadastre login e senha do CAD em <b>Meu Perfil</b> antes de informar o token.';
                } else {
                    msgEl.style.color = 'var(--p3-text-muted,#7a7a72)';
                    msgEl.textContent = 'Login/senha no perfil ✅ — cole o(s) token(s) do dia e salve.';
                }
                try {
                    const stAuth = await P3AtualizadorLocal.authStatus();
                    if (stAuth && stAuth.indisponivel) { if (autoMsg) autoMsg.textContent = 'ℹ️ Atualize o executável do Sistema P3.'; }
                    else if (stAuth && stAuth.ok) {
                        const c = stAuth.cad || {}, q = stAuth.quimera || {};
                        if (autoMsg) autoMsg.textContent = `Status atual: CAD ${c.valido ? '✅ válido' : '⛔ vencido'} · Quimera ${q.valido ? `✅ (~${q.expiraEmMin}min)` : '⛔ vencido'}`;
                    }
                } catch (e) { /* opcional */ }
            } else {
                msgEl.textContent = 'Servidor local offline — o token ainda pode ser salvo no Apps Script.';
            }
        } catch (e) {
            msgEl.textContent = 'Preencha o(s) token(s) e salve.';
        }
    }

    function fechar() {
        const overlay = document.getElementById('clm-overlay');
        if (overlay) overlay.classList.remove('aberto');
    }

    async function salvar() {
        const tokenCad = document.getElementById('clm-token-cad').value.trim();
        const tokenQuimera = document.getElementById('clm-token-quimera').value.trim();
        const msgEl = document.getElementById('clm-msg');
        const btn = document.getElementById('clm-btn-salvar');

        if (!tokenCad && !tokenQuimera) { msgEl.style.color = 'var(--p3-danger,#c0392b)'; msgEl.textContent = 'Informe ao menos um token (CAD ou Quimera).'; return; }
        if (tokenCad && !/^TK\d+$/.test(tokenCad) && !/^\d+$/.test(tokenCad)) {
            msgEl.style.color = 'var(--p3-danger,#c0392b)';
            msgEl.textContent = 'Formato de token do CAD inválido (ex: TK2037113550).'; return;
        }
        if (tokenQuimera && !/^\d{6}$/.test(tokenQuimera)) {
            msgEl.style.color = 'var(--p3-danger,#c0392b)';
            msgEl.textContent = 'O código do Quimera precisa ter 6 dígitos.'; return;
        }

        btn.disabled = true;
        const local = (typeof P3AtualizadorLocal !== 'undefined') && await P3AtualizadorLocal.disponivel();
        const partes = [];
        let algumOk = false;

        // ── Token do CAD (reusa login/senha do perfil) ──
        if (tokenCad) {
            if (local) {
                msgEl.style.color = 'var(--p3-text-muted,#7a7a72)';
                msgEl.textContent = 'Validando token do CAD no servidor local...';
                try {
                    const r = await P3AtualizadorLocal.cadToken(tokenCad);
                    partes.push('CAD (local): ' + (r.ok ? '✅' : '❌ ' + (r.erro || 'falhou')));
                    if (r.ok) algumOk = true;
                } catch (e) { partes.push('CAD (local): ❌ ' + e.message); }
            }
            // Apps Script — reusa login/senha já salvos no GAS (via Meu Perfil).
            try {
                const d = await fetchCAD('definir_token', { token: tokenCad });
                partes.push('CAD (Apps Script): ' + (d.ok === false ? '❌ ' + (d.erro || 'falhou') : '✅'));
                if (d.ok !== false) algumOk = true;
            } catch (e) { partes.push('CAD (Apps Script): ❌ ' + e.message); }
        }

        // ── Código do Quimera (só servidor local) ──
        if (tokenQuimera) {
            if (local) {
                msgEl.textContent = 'Salvando código do Quimera...';
                try {
                    const r = await P3AtualizadorLocal.idsegConfigurar(tokenQuimera, '');
                    partes.push('Quimera: ' + (r.ok ? '✅' : '❌ ' + (r.erro || 'falhou')));
                    if (r.ok) algumOk = true;
                } catch (e) { partes.push('Quimera: ❌ ' + e.message); }
            } else {
                partes.push('Quimera: ➖ servidor local offline');
            }
        }

        if (algumOk && tokenCad) {
            localStorage.setItem(TOKEN_GEO_KEY, tokenCad);
            localStorage.setItem(TOKEN_GEO_TS_KEY, Date.now().toString());
        }
        msgEl.style.color = algumOk ? '#1e6b34' : 'var(--p3-danger,#c0392b)';
        msgEl.textContent = partes.join(' · ') || 'Nada a salvar.';
        btn.disabled = false;
        if (algumOk) setTimeout(function () { fechar(); location.reload(); }, 1600);
    }

    // Indicador de status clicável, pra páginas que querem mostrar "CAD
    // configurado/não configurado" sem abrir o modal (mesmo espírito do
    // #token-banner que cad-status-banner.js injetava antes). Só um
    // indicador CLIENTE (baseado em quando você mesmo configurou o token
    // neste navegador), não confirma com o servidor a cada carga.
    function textoBadge() {
        const token = localStorage.getItem(TOKEN_GEO_KEY);
        const ts = parseInt(localStorage.getItem(TOKEN_GEO_TS_KEY) || '0');
        if (!token) return '⛔ CAD não configurado';
        const idadeMs = Date.now() - ts;
        if (idadeMs > TOKEN_TTL_MS) return '⛔ Token do CAD expirado';
        const restH = Math.floor((TOKEN_TTL_MS - idadeMs) / 3600000);
        if (idadeMs > TOKEN_TTL_MS - 2 * 3600000) return `⚠️ Token do CAD expira em ~${restH}h`;
        const horas = Math.floor(idadeMs / 3600000);
        return `✅ CAD ativo — ${horas}h de uso`;
    }

    // Confirma a validade REAL dos tokens com o servidor e, se algum
    // estiver vencido, avisa no badge pra abrir o modal e gerar de novo
    // (clicar → "📨 Gerar e enviar os 2 códigos"). Best-effort, nunca
    // quebra a página.
    async function avisarSeVencido(setTexto) {
        if (typeof P3AtualizadorLocal === 'undefined') return;
        let disp = false;
        try { disp = await P3AtualizadorLocal.disponivel(); } catch (e) { return; }
        if (!disp) return;
        let st;
        try { st = await P3AtualizadorLocal.authStatus(); } catch (e) { return; }
        if (!st || !st.ok || st.indisponivel) return;
        // CORREÇÃO (27/11/2026): o badge dizia "Token vencido" se CAD OU
        // Quimera estivesse inválido. Como o Quimera (2ª fonte de foto) dura
        // só algumas horas, isso fazia parecer que o token do CAD recém-gerado
        // tinha vencido. Agora o CAD é o PRINCIPAL; o Quimera só gera um aviso
        // leve, sem mandar o usuário regerar o token do CAD à toa.
        const cadVenc = !(st.cad && st.cad.valido);
        const quiVenc = !(st.quimera && st.quimera.valido);
        if (cadVenc) setTexto('⛔ Token do CAD vencido — clique para gerar');
        else if (quiVenc) setTexto('⚠️ CAD ✅ · Quimera (2ª foto) vencido');
        // CAD válido e Quimera válido → mantém o texto padrão (válido).
    }

    function montarBadge(container) {
        if (!container) return;
        const badge = document.createElement('span');
        badge.className = 'clm-badge';
        badge.title = 'Clique para configurar o login do CAD/Quimera';
        badge.addEventListener('click', abrir);
        container.appendChild(badge);
        function atualizar() { garantirEstilos(); badge.textContent = textoBadge(); }
        atualizar();
        setInterval(atualizar, 60000);
        avisarSeVencido(function (t) { badge.textContent = t; });
    }

    global.CadLoginModal = { abrir: abrir, fechar: fechar, montarBadge: montarBadge };
})(window);
