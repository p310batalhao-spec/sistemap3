// ====================================================================
// Geração de Capa de TCO — lista os TCOs do PMAL, mostra a visão e gera a
// capa (ofício de remessa) via módulo compartilhado CapaTCO (capa-core.js).
// ====================================================================
// Exclusivo do 10º BPM (id-opm 17). Usa o atualizador local (exe) para
// falar com o PMAL (ver tools/atualizador-local/pmal.py + rotas /pmal/*).
(function () {
    'use strict';

    const OPM = '17'; // 10º BPM
    const BACKEND = 'http://127.0.0.1:5057';
    let TCOS = [];
    let GAS_TCO = null; // cfg.gas.TCO — p/ o "Salvar e assinar" gravar na planilha

    const $ = (id) => document.getElementById(id);
    function soDig(s) { return String(s || '').replace(/\D/g, ''); }

    function setMsg(txt, erro) { const el = $('ct-msg'); if (!el) return; el.innerHTML = txt; el.classList.toggle('erro', !!erro); }
    function setStatus(txt) { const el = $('ct-status'); if (el) el.textContent = txt || ''; }

    async function localDisponivel() {
        try { return (typeof P3AtualizadorLocal !== 'undefined') && await P3AtualizadorLocal.disponivel(); }
        catch (e) { return false; }
    }

    // Visão TCO do CAD (com imagens) pelo número do boletim.
    async function obterVisaoCadTco(boletim) {
        const num = soDig(boletim);
        if (!num) return '';
        try {
            const r1 = await fetch(BACKEND + '/cad/consulta-ocorrencias', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ modo: 'numero', boletim: num })
            });
            if (!r1.ok) return '';
            const j1 = await r1.json();
            const ocs = (j1 && j1.ocorrencias) || [];
            if (!ocs.length) return '';
            const oc = ocs.find(o => soDig(o.numero) === num) || ocs[0];
            const hasht = oc.hashTco || '';
            if (!hasht) return '';
            const r2 = await fetch(BACKEND + '/cad/boletim-html', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hash: hasht, modo: 'tco', scSession: j1.scSession || '', scInit: j1.scInit || '' })
            });
            if (!r2.ok) return '';
            const j2 = await r2.json();
            return (j2 && j2.ok !== false && j2.html) ? j2.html : '';
        } catch (e) { return ''; }
    }

    // ── Lista de TCOs (PMAL) ───────────────────────────────────────
    async function carregarTcos() {
        const btn = $('ct-btn-atualizar');
        btn.disabled = true;
        const textoOrig = btn.textContent;
        btn.textContent = 'Carregando...';
        setMsg('Buscando TCOs no PMAL…');
        try {
            if (!await localDisponivel()) {
                setMsg('O servidor local (exe do Sistema P3) não está rodando. Abra o aplicativo e tente de novo.', true);
                return;
            }
            try {
                const s = window.P3 && window.P3.getSession ? window.P3.getSession() : null;
                if (s && s.cpf) await P3AtualizadorLocal.sessaoAtivar(s.cpf);
            } catch (e) { /* segue */ }
            const st = await P3AtualizadorLocal.pmalStatus();
            if (st && st.indisponivel) {
                setMsg('Recurso disponível após atualizar o executável do Sistema P3.', true);
                return;
            }
            if (!st || !st.configurado) {
                setMsg('Acesso ao PMAL não configurado. Vá em <b>⚙️ Meu Perfil</b> e cadastre o CPF e a senha do PMAL (uma vez).', true);
                return;
            }
            const r = await P3AtualizadorLocal.pmalTcos(OPM);
            if (!r || r.ok === false) {
                setMsg('Erro ao listar TCOs: ' + ((r && r.erro) || 'desconhecido'), true);
                return;
            }
            TCOS = r.tcos || [];
            renderTabela(TCOS);
            setStatus(TCOS.length + ' TCO(s)');
            setMsg(TCOS.length ? '' : 'Nenhum TCO encontrado para a unidade.');
        } catch (e) {
            setMsg('Falha: ' + (e && e.message || e), true);
        } finally {
            btn.disabled = false;
            btn.textContent = textoOrig;
        }
    }

    function renderTabela(lista) {
        const tbody = document.querySelector('#tabela-tcos tbody');
        if (!tbody) return;
        tbody.innerHTML = '';
        (lista || []).forEach(function (t) {
            const tr = tbody.insertRow();
            const acoes = tr.insertCell();
            acoes.className = 'ct-acoes';
            const bVer = document.createElement('button');
            bVer.className = 'ct-mini ver'; bVer.textContent = 'Visão';
            bVer.onclick = () => abrirVisao(t);
            acoes.appendChild(bVer);
            const bCapa = document.createElement('button');
            bCapa.className = 'ct-mini capa'; bCapa.textContent = 'Gerar capa';
            bCapa.onclick = () => gerarCapa(t);
            acoes.appendChild(bCapa);

            tr.insertCell().innerHTML = '<b>' + (t.numero || t.id) + '</b>';
            tr.insertCell().innerHTML = '<span class="ct-badge">' + (t.status || '') + '</span>';
            tr.insertCell().textContent = t.data || '';
            tr.insertCell().textContent = t.bairro || '';
            tr.insertCell().textContent = t.cidade || '';
            tr.insertCell().textContent = t.logradouro || '';
            tr.insertCell().textContent = t.unidade || '';
        });
    }

    function aplicarFiltro() {
        const q = ($('ct-filtro').value || '').toLowerCase().trim();
        if (!q) { renderTabela(TCOS); setStatus(TCOS.length + ' TCO(s)'); return; }
        const f = TCOS.filter(t => [t.numero, t.status, t.data, t.bairro, t.cidade, t.logradouro]
            .some(v => String(v || '').toLowerCase().indexOf(q) > -1));
        renderTabela(f);
        setStatus(f.length + ' de ' + TCOS.length);
    }

    // ── Visão TCO (modal) ──────────────────────────────────────────
    let TCO_ATUAL = null;
    async function abrirVisao(t) {
        TCO_ATUAL = t;
        $('ct-modal-titulo').textContent = 'TCO Nº ' + (t.numero || t.id);
        $('ct-visao').innerHTML = '<p style="color:#555">Carregando visão do TCO…</p>';
        $('ct-modal').classList.add('aberto');
        try {
            const r = await P3AtualizadorLocal.pmalTcoVisao(t.id, OPM);
            if (!r || r.ok === false) {
                $('ct-visao').innerHTML = '<p style="color:#c0392b">Erro: ' + ((r && r.erro) || 'não foi possível abrir') + '</p>';
                return;
            }
            $('ct-visao').innerHTML = r.html || '<p>Sem conteúdo.</p>';
        } catch (e) {
            $('ct-visao').innerHTML = '<p style="color:#c0392b">Falha: ' + (e && e.message || e) + '</p>';
        }
    }
    function fecharModal() { $('ct-modal').classList.remove('aberto'); }

    function imprimirVisao() {
        const html = $('ct-visao').innerHTML;
        if (!html) return;
        const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>TCO</title></head><body>' + html + '</body></html>';
        const ifr = $('ct-print-frame');
        const blob = new Blob([doc], { type: 'text/html;charset=utf-8' });
        ifr.onload = () => { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) {} };
        ifr.src = URL.createObjectURL(blob);
    }

    function anoDoTco(t) {
        const m = (t.data || '').match(/\d{2}\/\d{2}\/(\d{2,4})/);
        if (m) { let a = m[1]; return a.length === 2 ? ('20' + a) : a; }
        return String(new Date().getFullYear());
    }

    // ── Geração da capa (módulo compartilhado) ─────────────────────
    async function gerarCapa(t) {
        const num = t.numero || t.id;
        // visão do PMAL p/ extração (autor/natureza/vítima/material)
        let visaoPmal = '';
        try {
            const rv = await P3AtualizadorLocal.pmalTcoVisao(t.id, OPM);
            visaoPmal = (rv && rv.ok !== false && rv.html) ? rv.html : '';
        } catch (e) { visaoPmal = ''; }

        const sessao = window.P3 && window.P3.getSession ? window.P3.getSession() : null;
        CapaTCO.gerar({
            numero: num,
            ano: anoDoTco(t),
            cidade: t.cidade || '',
            visaoPmalHtml: visaoPmal,
            obterVisaoCad: obterVisaoCadTco,
            tipicidade: '',
            usuarioNome: sessao && (sessao.nome || sessao.nomeGuerra) || '',
            buscaPessoa: (term) => P3AtualizadorLocal.pmalBuscaPessoa(term),
            onSalvar: gravarNaPlanilha(num),
        });
    }

    // callback do "Salvar e assinar": grava (upsert, modo completar) os
    // campos da capa na planilha TCO GERAL por Nº da ocorrência.
    function gravarNaPlanilha(num) {
        return async function (campos) {
            if (!GAS_TCO) throw new Error('planilha (cfg.gas.TCO) não configurada');
            const params = new URLSearchParams();
            params.append('Nº Ocorrência', num);
            params.append('_modo', 'completar');
            Object.keys(campos).forEach(k => { if (campos[k]) params.append(k, campos[k]); });
            const r = await fetch(GAS_TCO + '?action=upsertTCO', {
                method: 'POST', mode: 'cors',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: params.toString()
            });
            const j = await r.json();
            if (j.status === 'error') throw new Error(j.message);
            return { ok: true };
        };
    }

    // ── Inicialização ──────────────────────────────────────────────
    document.addEventListener('DOMContentLoaded', async function () {
        const sessao = (window.P3 && window.P3.getSession) ? window.P3.getSession() : null;
        if (!sessao || sessao.unidadeId !== '10bpm') {
            setMsg('Esta página é exclusiva do 10º BPM.', true);
            const bar = document.querySelector('.ct-bar'); if (bar) bar.style.display = 'none';
            return;
        }
        try { const cfg = await P3.loadUnidadeConfig(); GAS_TCO = cfg && cfg.gas && cfg.gas.TCO; } catch (e) { /* opcional */ }

        $('ct-btn-config').onclick = function () { window.location.href = 'meu-perfil.html'; };
        $('ct-btn-atualizar').onclick = carregarTcos;
        $('ct-filtro').addEventListener('input', aplicarFiltro);
        $('ct-modal-fechar').onclick = fecharModal;
        $('ct-modal').addEventListener('click', (e) => { if (e.target === $('ct-modal')) fecharModal(); });
        $('ct-modal-imprimir').onclick = imprimirVisao;
        $('ct-modal-gerar').onclick = () => { if (TCO_ATUAL) { fecharModal(); gerarCapa(TCO_ATUAL); } };

        (async function () {
            if (await localDisponivel()) {
                try {
                    const st = await P3AtualizadorLocal.pmalStatus();
                    if (st && st.configurado) carregarTcos();
                } catch (e) { /* ignora */ }
            }
        })();
    });
})();
