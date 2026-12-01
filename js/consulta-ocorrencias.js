// ====================================================================
// Consulta de Ocorrências — busca no CAD por número, endereço, data,
// militar (atendente) ou nome (envolvido). Detalhes expandíveis e
// impressão do boletim no MESMO padrão do CAD (cad_grid_tb_ocor_detalhes).
// Precisa do backend local (exe): http://127.0.0.1:5057.
// ====================================================================
(function () {
    'use strict';
    const BACKEND = 'http://127.0.0.1:5057';
    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    // campos visíveis por modo
    const CAMPOS = {
        numero: ['numero'],
        endereco: ['cidade', 'bairro', 'logradouro'],
        data: ['dataIni', 'dataFim', 'unidade'],
        militar: ['militar', 'dataIni', 'dataFim'],
        nome: ['nome'],
    };
    let unidadesCarregadas = false;
    const DICA = {
        numero: 'Digite o número do boletim (só os dígitos).',
        endereco: 'Logradouro é "contém". Cidade ajuda a estreitar (opcional).',
        data: 'Mostra as ocorrências do intervalo informado.',
        militar: 'Nome do atendente (quem registrou) — "contém". Pode combinar com data.',
        nome: 'Nome (ou parte) de um envolvido — mostra as ocorrências em que ele aparece, com o papel.',
    };
    let modo = 'numero';
    let SC = { scSession: '', scInit: '' };

    function aplicarModo() {
        document.querySelectorAll('.co-tab').forEach(t => t.classList.toggle('on', t.dataset.modo === modo));
        const vis = new Set(CAMPOS[modo]);
        document.querySelectorAll('.co-campo').forEach(c => c.classList.toggle('hide', !vis.has(c.dataset.c)));
        $('co-dica').textContent = DICA[modo] || '';
        $('co-lista').innerHTML = ''; $('co-cont').textContent = ''; $('co-msg').textContent = '';
        if (modo === 'data') carregarUnidades();
    }
    async function carregarUnidades() {
        if (unidadesCarregadas) return;
        const sel = $('co-unidade'); if (!sel) return;
        try {
            const r = await fetch(BACKEND + '/cad/unidades');
            if (!r.ok) return;
            const j = await r.json();
            if (j.ok && j.unidades && j.unidades.length) {
                sel.innerHTML = '<option value="">Todas as unidades</option>' + j.unidades.map(u => `<option value="${esc(u.valor)}">${esc(u.nome)}</option>`).join('');
                unidadesCarregadas = true;
            }
        } catch (e) { /* mantém "Todas" */ }
    }

    function val(id) { const e = $(id); return e ? (e.value || '').trim() : ''; }
    function dataBr(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? m[3] + '/' + m[2] + '/' + m[1] : (iso || ''); }

    async function buscar() {
        const btn = $('co-buscar'); btn.disabled = true;
        $('co-lista').innerHTML = ''; $('co-cont').textContent = ''; $('co-msg').textContent = '';
        $('co-msg').className = 'co-msg'; $('co-msg').innerHTML = '<span class="co-load">Consultando o CAD…</span>';
        const corpo = { modo: modo };
        if (modo === 'numero') corpo.boletim = val('co-numero');
        else if (modo === 'endereco') { corpo.cidade = val('co-cidade'); corpo.bairro = val('co-bairro'); corpo.logradouro = val('co-logradouro'); }
        else if (modo === 'data') { corpo.dataIni = val('co-dataIni'); corpo.dataFim = val('co-dataFim'); corpo.unidade = val('co-unidade'); }
        else if (modo === 'militar') { corpo.militar = val('co-militar'); corpo.dataIni = val('co-dataIni'); corpo.dataFim = val('co-dataFim'); }
        else if (modo === 'nome') corpo.nome = val('co-nome');
        try {
            const r = await fetch(BACKEND + '/cad/consulta-ocorrencias', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
            if (r.status === 404) { erroMsg('Recurso disponível após atualizar o executável do Sistema P3.'); return; }
            const j = await r.json();
            $('co-msg').textContent = '';
            if (!j.ok) { erroMsg(j.erro || 'Falha na consulta.'); return; }
            if (modo === 'nome') renderEnvolvimentos(j.envolvimentos || []);
            else { SC = { scSession: j.scSession || '', scInit: j.scInit || '' }; renderOcorrencias(j.ocorrencias || []); }
        } catch (e) { erroMsg('Atualizador local indisponível (' + e.message + '). Abra pelo aplicativo (exe).'); }
        finally { btn.disabled = false; }
    }
    function erroMsg(t) { $('co-msg').className = 'co-msg erro'; $('co-msg').textContent = t; }

    function renderOcorrencias(lista) {
        if (!lista.length) { $('co-cont').textContent = ''; $('co-lista').innerHTML = '<div class="co-vazio">Nenhuma ocorrência encontrada.</div>'; return; }
        $('co-cont').textContent = lista.length + ' ocorrência(s) · clique para expandir';
        $('co-lista').innerHTML = lista.map((o, i) => `
            <div class="co-item" data-i="${i}">
                <div class="co-item-top" data-exp="${i}">
                    <span class="co-item-n">Nº ${esc(o.numero || '—')}</span>
                    <span class="co-item-tip">${esc(o.tipificacao || '—')}</span>
                    <span class="co-item-data">${esc(o.dataHora || '')}</span>
                </div>
                <div class="co-item-meta">${esc([o.endereco, o.situacao, o.unidade].filter(Boolean).join(' · '))}</div>
                <div class="co-det" id="co-det-${i}" data-hash="${esc(o.hash || '')}" data-hashr="${esc(o.hashResumido || '')}" data-hasht="${esc(o.hashTco || '')}" data-bol="${esc(o.numero || '')}"></div>
            </div>`).join('');
        document.querySelectorAll('[data-exp]').forEach(el => el.onclick = () => expandir(el.dataset.exp));
    }
    function renderEnvolvimentos(lista) {
        if (!lista.length) { $('co-cont').textContent = ''; $('co-lista').innerHTML = '<div class="co-vazio">Nenhuma ocorrência encontrada para esse nome.</div>'; return; }
        $('co-cont').textContent = lista.length + ' ocorrência(s) · clique para expandir';
        $('co-lista').innerHTML = lista.map((d, i) => `
            <div class="co-item">
                <div class="co-item-top" data-env="${i}">
                    <span class="co-item-n">${esc(d.nome || '—')}</span>
                    <span class="co-papel">${esc(d.papel || '—')}</span>
                    <span class="co-item-tip">Nº ${esc(d.numero || '—')} · ${esc(d.tipificacao || '')}</span>
                    <span class="co-item-data">${esc(d.data || '')}</span>
                </div>
                <div class="co-det" id="co-env-${i}"></div>
            </div>`).join('');
        window.__coEnv = lista;
        document.querySelectorAll('[data-env]').forEach(el => el.onclick = () => expandirEnv(el.dataset.env));
    }

    function expandirEnv(i) {
        const box = $('co-env-' + i); if (!box) return;
        if (box.classList.contains('aberto')) { box.classList.remove('aberto'); return; }
        const d = (window.__coEnv || [])[i] || {};
        const campos = { 'Papel': d.papel, 'CPF': d.cpf, 'Vulgo': d.vulgo, 'Mãe': d.mae, 'Ocorrência (Nº)': d.numero, 'Data': d.data, 'Tipificação': d.tipificacao, 'Cidade': d.cidade, 'Bairro': d.bairro, 'Logradouro': d.logradouro };
        box.innerHTML = '<div class="co-grid">' + Object.keys(campos).filter(k => campos[k]).map(k => `<div class="co-kv"><b>${esc(k)}</b>${esc(campos[k])}</div>`).join('') + '</div>'
            + '<div class="co-vazio">Impressão disponível ao buscar por número/endereço (a ocorrência traz o boletim para impressão).</div>';
        box.classList.add('aberto');
    }

    async function expandir(i) {
        const box = $('co-det-' + i); if (!box) return;
        if (box.classList.contains('aberto')) { box.classList.remove('aberto'); return; }
        box.classList.add('aberto');
        if (box.dataset.carregado) return;
        const hash = box.dataset.hash, hashr = box.dataset.hashr, hasht = box.dataset.hasht, bol = box.dataset.bol;
        box.innerHTML = '<div class="co-load">Abrindo detalhes…</div>';
        try {
            const r = await fetch(BACKEND + '/cad/ocorrencia-detalhe-hash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash: hash, scSession: SC.scSession, scInit: SC.scInit }) });
            const j = await r.json();
            if (!j.ok) { box.innerHTML = '<div class="co-vazio" style="color:var(--p3-danger)">' + esc(j.erro || 'Não foi possível abrir o detalhe.') + '</div>'; return; }
            box.innerHTML = montarDetalhe(j, hash, hashr, hasht, bol);
            box.dataset.carregado = '1';
            const pc = box.querySelector('.co-print[data-modo="completo"]'); if (pc) pc.onclick = () => imprimirBoletim(pc, hash, 'completo');
            const pr = box.querySelector('.co-print[data-modo="resumido"]'); if (pr) pr.onclick = () => imprimirBoletim(pr, hashr, 'resumido');
            const pt = box.querySelector('.co-print[data-modo="tco"]'); if (pt) pt.onclick = () => imprimirBoletim(pt, hasht, 'tco');
        } catch (e) { box.innerHTML = '<div class="co-vazio" style="color:var(--p3-danger)">Atualizador local indisponível (' + esc(e.message) + ').</div>'; }
    }
    function montarDetalhe(j, hash, hashr, hasht, bol) {
        const campos = j.campos || {}, env = j.envolvidos || [];
        const linhas = Object.keys(campos).filter(k => campos[k] && String(campos[k]).trim() && !/^(_|id)/i.test(k))
            .map(k => `<div class="co-kv"><b>${esc(k)}</b>${esc(String(campos[k]))}</div>`).join('');
        const envHtml = env.length ? '<div class="co-sec">Envolvidos</div><div class="co-env">' + env.map(p =>
            `<div class="co-env-item"><b>${esc(p.Nome || p.nome || '—')}</b> <span class="co-papel">${esc(p.Envolvimento || p.envolvimento || '—')}</span>${(p.CPF || p.cpf) ? ' · CPF ' + esc(p.CPF || p.cpf) : ''}</div>`).join('') + '</div>' : '';
        const btnSec = 'style="background:var(--p3-surface);color:var(--p3-blue-700)"';
        return `<div class="co-det-acoes"><button class="co-print" data-modo="completo">🖨 Boletim completo</button>`
            + (hashr ? `<button class="co-print" data-modo="resumido" ${btnSec}>🖨 Boletim resumido</button>` : '')
            + (hasht ? `<button class="co-print" data-modo="tco" ${btnSec}>🖨 Visão TCO</button>` : '')
            + `</div>`
            + (linhas ? '<div class="co-sec">Ocorrência Nº ' + esc(bol) + '</div><div class="co-grid">' + linhas + '</div>' : '')
            + envHtml;
    }

    async function imprimirBoletim(btn, hash, modo) {
        if (!hash) { alert('Esta ocorrência não tem o boletim ' + (modo || '') + ' disponível.'); return; }
        btn.disabled = true; const txt = btn.textContent; btn.textContent = '⏳ Gerando…';
        try {
            const r = await fetch(BACKEND + '/cad/boletim-html', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash: hash, modo: modo || 'completo', scSession: SC.scSession, scInit: SC.scInit }) });
            const j = await r.json();
            if (!j.ok || !j.html) { alert(j.erro || 'Não foi possível gerar o boletim.'); return; }
            // Blob URL (não document.write): o TCO pode ter vários MB (imagens
            // embutidas) e o document.write trava/trunca nesse tamanho.
            const ifr = $('co-print-frame');
            if (ifr.src && ifr.src.indexOf('blob:') === 0) { try { URL.revokeObjectURL(ifr.src); } catch (e) { } }
            const blob = new Blob([j.html], { type: 'text/html;charset=utf-8' });
            ifr.onload = function () { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) { } };
            ifr.src = URL.createObjectURL(blob);
        } catch (e) { alert('Falha ao imprimir: ' + (e.message || e)); }
        finally { btn.disabled = false; btn.textContent = txt; }
    }

    // ── wiring ──
    document.querySelectorAll('.co-tab').forEach(t => t.onclick = () => { modo = t.dataset.modo; aplicarModo(); });
    $('co-buscar').onclick = buscar;
    document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target && e.target.closest('.co-form')) buscar(); });
    aplicarModo();
})();
