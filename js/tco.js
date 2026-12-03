// ====================================================================
// TCO — planilha "TCO GERAL" (tabela estilo materiais) + Geração de Capa.
// ====================================================================
// Tabela dinâmica da planilha (cfg.gas.TCO -> getTCO): 1ª coluna AÇÕES,
// 2ª o STATUS (coluna "Movimentação" = status processual/e-SAJ) como card
// colorido, ID oculto, demais colunas na ordem da planilha. CRUD completo
// (upsertTCO/updateTCO/deleteTCO), filtro dinâmico + período, e "Gerar
// capa" por linha (módulo compartilhado CapaTCO/capa-core.js). Exclusivo
// do 10º BPM para a parte de capa (resolve o TCO no PMAL pelo Nº).
(function () {
    'use strict';

    const OPM = '17';
    const BACKEND = 'http://127.0.0.1:5057';

    let GAS_TCO = null;
    let LINHAS = [];
    let COLUNAS = [];
    let PK = 'ID';
    let COL_STATUS = 'Movimentação';
    let COL_DATA = 'DATA';
    let CHAVE = 'Nº Ocorrência';
    let filtrados = null;
    let PMAL_POR_NUMERO = {};
    let EDIT_ROW = null;
    let eh10bpm = false;

    const $ = (id) => document.getElementById(id);
    function norm(s) { return String(s || '').trim().toUpperCase(); }
    function soDig(s) { return String(s || '').replace(/\D/g, ''); }
    function setMsg(txt, erro) { const el = $('ct-msg'); if (!el) return; el.innerHTML = txt || ''; el.classList.toggle('erro', !!erro); }
    function setStatus(txt) { const el = $('ct-status'); if (el) el.textContent = txt || ''; }

    async function localDisponivel() {
        try { return (typeof P3AtualizadorLocal !== 'undefined') && await P3AtualizadorLocal.disponivel(); }
        catch (e) { return false; }
    }
    function parseDataBR(str) {
        if (!str) return null;
        const s = String(str).trim();
        let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
        if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
        m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
        const d = new Date(s); return isNaN(d) ? null : d;
    }

    // ── carregar planilha (getTCO) ────────────────────────────────
    async function carregarPlanilha() {
        const btn = $('ct-btn-atualizar');
        if (btn) { btn.disabled = true; btn.textContent = 'Atualizando…'; }
        setMsg('Carregando a planilha TCO GERAL…');
        try {
            const r = await fetch(GAS_TCO + '?action=getTCO');
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const data = await r.json();
            if (data && data.status === 'error') throw new Error(data.message);
            LINHAS = Array.isArray(data) ? data : [];

            let colunas = [];
            try {
                const rh = await fetch(GAS_TCO + '?action=headersTCO');
                const jh = await rh.json();
                if (jh && Array.isArray(jh.headers)) colunas = jh.headers.filter(c => String(c).trim() !== '');
            } catch (e) { /* fallback */ }
            if (!colunas.length) {
                let melhor = {};
                LINHAS.forEach(l => { if (Object.keys(l).length > Object.keys(melhor).length) melhor = l; });
                colunas = Object.keys(melhor).filter(c => c !== '_origem');
            }
            definirMetadados(colunas);

            if (COL_DATA) {
                LINHAS.sort((a, b) => {
                    const da = parseDataBR(a[COL_DATA]), db = parseDataBR(b[COL_DATA]);
                    return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
                });
            }

            montarCabecalho();
            montarFiltroCampos();
            filtrados = null;
            renderTabela(LINHAS);
            atualizarCards();
            setStatus(LINHAS.length + ' TCO(s)');
            setMsg(LINHAS.length ? '' : 'Nenhum TCO na planilha ainda. Sincronize o Cadastro de Ocorrências (CAD) para popular os pendentes.');
        } catch (e) {
            setMsg('Falha ao carregar a planilha TCO GERAL: ' + (e && e.message || e), true);
        } finally {
            if (btn) { btn.disabled = false; btn.textContent = '🔄 Atualizar'; }
        }
    }

    function ehChave(c) { const n = norm(c); return n === 'ID' || n === 'IDTCO'; }
    // Colunas escondidas SÓ na tabela (continuam editáveis no modal de edição).
    const COLS_OCULTAS = ['DIA DA SEMANA', 'MÊS', 'MES', 'HORA', 'SERVIÇO', 'SERVICO', 'OPERADOR CAPA'];
    function ehOculta(c) { return COLS_OCULTAS.indexOf(norm(c)) > -1; }
    function ehColunaStatus(c) { const n = norm(c); return n === 'MOVIMENTAÇÃO' || n === 'MOVIMENTACAO'; }
    function ehColunaEsaj(c) { return norm(c) === 'E-SAJ' || norm(c) === 'ESAJ'; }
    function ehColunaData(c) { return norm(c).indexOf('DATA') === 0; }

    function definirMetadados(colunas) {
        COLUNAS = colunas.slice();
        PK = colunas.find(c => norm(c) === 'ID') || 'ID';
        COL_STATUS = colunas.find(ehColunaStatus) || null;
        CHAVE = colunas.find(c => norm(c).indexOf('OCORR') > -1) || 'Nº Ocorrência';
        COL_DATA = colunas.find(c => norm(c) === 'DATA') || colunas.find(ehColunaData) || null;
    }

    function colunasOrdenadas() {
        let cols = COLUNAS.filter(c => !ehChave(c) && !ehOculta(c));
        if (COL_STATUS && cols.indexOf(COL_STATUS) > -1) cols = [COL_STATUS].concat(cols.filter(c => c !== COL_STATUS));
        return cols;
    }
    function montarCabecalho() {
        const tr = $('ct-head-row'); if (!tr) return;
        tr.innerHTML = '<th>AÇÕES</th>';
        colunasOrdenadas().forEach(col => { const th = document.createElement('th'); th.textContent = col; th.setAttribute('data-col', col); tr.appendChild(th); });
    }
    function montarFiltroCampos() {
        const sel = $('ct-filtro-campo'); if (!sel) return;
        sel.innerHTML = '<option value="">Filtrar por campo…</option>';
        colunasOrdenadas().forEach(col => { const o = document.createElement('option'); o.value = col; o.textContent = col; sel.appendChild(o); });
    }

    // ── tabela ────────────────────────────────────────────────────
    function categoriaStatus(valor) {
        const n = norm(valor);
        if (!n) return '';
        if (n.indexOf('PENDENTE') > -1) return 'laranja';
        if (n.indexOf('ARQUIV') > -1 || n.indexOf('BAIXAD') > -1) return 'preto';
        if (n.indexOf('JULGAD') > -1 || n.indexOf('PETICION') > -1 || n.indexOf('PROTOCOL') > -1 || n.indexOf('PETIÇÃO') > -1 || n.indexOf('HOMOLOG') > -1 || n.indexOf('ASSINAD') > -1) return 'verde';
        if (n.indexOf('AUDI') > -1 || n.indexOf('CONCLUS') > -1 || n.indexOf('MANDAD') > -1 || n.indexOf('EXPEDI') > -1 || n.indexOf('CERTID') > -1 || n.indexOf('SUSPENS') > -1 || n.indexOf('ENCAMINH') > -1) return 'azul';
        return 'cinza';
    }
    function cardStatusHTML(valor) {
        if (!valor) return '<span class="status-card cinza">—</span>';
        return '<span class="status-card ' + categoriaStatus(valor) + '">' + valor + '</span>';
    }

    function renderTabela(lista) {
        const tbody = document.querySelector('#tabela-tcos tbody'); if (!tbody) return;
        tbody.innerHTML = '';
        const cols = colunasOrdenadas();
        (lista || []).forEach(function (item) {
            const tr = tbody.insertRow();
            const acoes = tr.insertCell();
            acoes.className = 'ct-acoes';
            if (eh10bpm) {
                const bCapa = document.createElement('button');
                bCapa.className = 'ct-mini capa'; bCapa.textContent = 'Gerar capa';
                bCapa.onclick = () => gerarCapa(item);
                acoes.appendChild(bCapa);
                const bVis = document.createElement('button');
                bVis.className = 'ct-mini ver'; bVis.textContent = 'Visão';
                bVis.onclick = () => abrirVisao(item);
                acoes.appendChild(bVis);
            }
            const bEd = document.createElement('button');
            bEd.className = 'ct-mini ver'; bEd.style.background = '#2c3e50'; bEd.textContent = 'Editar';
            bEd.onclick = () => abrirEdicao(item);
            acoes.appendChild(bEd);
            const bEx = document.createElement('button');
            bEx.className = 'ct-mini excluir'; bEx.textContent = 'Excluir';
            bEx.onclick = () => excluirLinha(item);
            acoes.appendChild(bEx);

            cols.forEach(function (col) {
                const td = tr.insertCell();
                td.setAttribute('data-col', col);
                const valor = item[col] != null ? item[col] : '';
                if (ehColunaStatus(col)) td.innerHTML = cardStatusHTML(valor);
                else if (ehColunaEsaj(col) && valor) {
                    const nl = soDig(valor);
                    td.innerHTML = '<a href="https://www2.tjal.jus.br/cpopg/search.do?cbPesquisa=NUMPROC&dadosConsulta.valorConsulta=' + nl + '&numeroDigitado=' + nl + '" target="_blank">' + valor + '</a>';
                } else td.textContent = valor;
            });
        });
    }

    function atualizarCards() {
        const ano = new Date().getFullYear();
        const cont = (y) => LINHAS.filter(l => COL_DATA && String(l[COL_DATA] || '').indexOf(String(y)) > -1).length;
        const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
        set('total-ano-atual', cont(ano));
        set('total-ano-anterior', cont(ano - 1));
        set('total-geral', LINHAS.length);
    }

    // ── filtros ───────────────────────────────────────────────────
    function aplicarFiltro() {
        const campo = $('ct-filtro-campo').value;
        const busca = ($('ct-filtro-valor').value || '').toLowerCase().trim();
        if (!busca) { limparFiltro(); return; }
        if (campo) filtrados = LINHAS.filter(l => String(l[campo] || '').toLowerCase().indexOf(busca) > -1);
        else filtrados = LINHAS.filter(l => colunasOrdenadas().some(c => String(l[c] || '').toLowerCase().indexOf(busca) > -1));
        renderTabela(filtrados);
        setStatus(filtrados.length + ' de ' + LINHAS.length);
        $('ct-filtro-limpar').style.display = 'inline-flex';
    }
    function aplicarPeriodo() {
        const ini = $('ct-periodo-ini').value ? new Date($('ct-periodo-ini').value + 'T00:00:00') : null;
        const fim = $('ct-periodo-fim').value ? new Date($('ct-periodo-fim').value + 'T23:59:59') : null;
        if (!ini && !fim) { limparFiltro(); return; }
        if (!COL_DATA) { alert('A planilha não tem coluna de data para o período.'); return; }
        filtrados = LINHAS.filter(l => { const d = parseDataBR(l[COL_DATA]); if (!d) return false; if (ini && d < ini) return false; if (fim && d > fim) return false; return true; });
        renderTabela(filtrados);
        setStatus(filtrados.length + ' de ' + LINHAS.length + ' (período)');
        $('ct-filtro-limpar').style.display = 'inline-flex';
    }
    function limparFiltro() {
        $('ct-filtro-campo').value = ''; $('ct-filtro-valor').value = '';
        $('ct-periodo-ini').value = ''; $('ct-periodo-fim').value = '';
        $('ct-filtro-limpar').style.display = 'none';
        filtrados = null; renderTabela(LINHAS); setStatus(LINHAS.length + ' TCO(s)');
    }

    // ── CRUD ──────────────────────────────────────────────────────
    const OPCOES_MOV = ['PENDENTE', 'CAPA FEITA', 'CAPA CORRIGIDA', 'REFAZER CAPA', 'ASSINADO TENENTE', 'ENCAMINHADO TENENTE', 'ENCAMINHADO SECRETARIA', 'DIGITALIZADO', 'VISTORIADO', 'RECEBIDO', 'PRONTO PARA PROTOCOLAR', 'PROTOCOLADO-ESAJ', 'JULGADO', 'ARQUIVADO', 'BAIXADO POR DECISÃO JUDICIAL', 'SUSPENSO', 'AUDIÊNCIA REALIZADA'];

    function abrirEdicao(row) {
        EDIT_ROW = row || null;
        $('ct-edit-titulo').textContent = row ? ('Editar TCO Nº ' + (row[CHAVE] || '')) : 'Novo TCO';
        const cont = $('ct-edit-campos'); cont.innerHTML = '';
        COLUNAS.forEach(function (col) {
            if (ehChave(col)) return;
            const d = document.createElement('div');
            d.className = 'ct-f' + (/OBS|ENDERE|LOCAL|TIPICID|MATERIAL/i.test(col) ? ' full' : '');
            const valor = row ? (row[col] != null ? row[col] : '') : '';
            let campo;
            if (ehColunaStatus(col)) {
                const opts = OPCOES_MOV.slice(); if (valor && opts.indexOf(valor) === -1) opts.push(valor);
                campo = '<select data-col="' + col + '"><option value="">—</option>' + opts.map(o => '<option' + (o === valor ? ' selected' : '') + '>' + o + '</option>').join('') + '</select>';
            } else {
                campo = '<input type="text" data-col="' + col + '" value="' + String(valor).replace(/"/g, '&quot;') + '">';
            }
            d.innerHTML = '<label>' + col + '</label>' + campo;
            cont.appendChild(d);
        });
        $('ct-edit-msg').textContent = '';
        $('ct-edit-modal').classList.add('aberto');
    }
    async function salvarEdicao() {
        const btn = $('ct-edit-salvar'); btn.disabled = true; $('ct-edit-msg').textContent = 'Salvando…';
        const novo = EDIT_ROW === null;
        const params = new URLSearchParams();
        if (!novo && EDIT_ROW[PK]) params.append('ID', EDIT_ROW[PK]);
        document.querySelectorAll('#ct-edit-campos [data-col]').forEach(el => params.append(el.dataset.col, el.value));
        if (!soDig(params.get(CHAVE) || '')) { $('ct-edit-msg').textContent = 'Informe o Nº da ocorrência.'; btn.disabled = false; return; }
        try {
            const r = await fetch(GAS_TCO + '?action=' + (novo ? 'upsertTCO' : 'updateTCO'), {
                method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString()
            });
            const j = await r.json(); if (j.status === 'error') throw new Error(j.message);
            $('ct-edit-modal').classList.remove('aberto');
            setTimeout(carregarPlanilha, 600);
        } catch (e) { $('ct-edit-msg').textContent = 'Erro: ' + e.message; } finally { btn.disabled = false; }
    }
    async function excluirLinha(row) {
        if (!confirm('Excluir o TCO Nº ' + (row[CHAVE] || '') + ' da planilha?')) return;
        const params = new URLSearchParams();
        if (row[PK]) params.append('ID', row[PK]);
        params.append(CHAVE, row[CHAVE] || '');
        try {
            const r = await fetch(GAS_TCO + '?action=deleteTCO', { method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
            const j = await r.json(); if (j.status === 'error') throw new Error(j.message);
            setTimeout(carregarPlanilha, 500);
        } catch (e) { alert('Erro ao excluir: ' + e.message); }
    }

    // ── PMAL (resolve o TCO por número p/ cidade/visão) ───────────
    async function carregarPmalEmBackground() {
        try {
            if (!await localDisponivel()) return;
            const s = window.P3 && window.P3.getSession ? window.P3.getSession() : null;
            if (s && s.cpf) { try { await P3AtualizadorLocal.sessaoAtivar(s.cpf); } catch (e) {} }
            const st = await P3AtualizadorLocal.pmalStatus();
            if (!st || st.indisponivel || !st.configurado) return;
            const r = await P3AtualizadorLocal.pmalTcos(OPM);
            if (!r || r.ok === false) return;
            (r.tcos || []).forEach(t => { const n = soDig(t.numero || t.id); if (n) PMAL_POR_NUMERO[n] = t; });
        } catch (e) { /* silencioso */ }
    }
    async function obterVisaoCadTco(boletim) {
        const num = soDig(boletim); if (!num) return '';
        try {
            const r1 = await fetch(BACKEND + '/cad/consulta-ocorrencias', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ modo: 'numero', boletim: num }) });
            if (!r1.ok) return '';
            const j1 = await r1.json();
            const ocs = (j1 && j1.ocorrencias) || []; if (!ocs.length) return '';
            const oc = ocs.find(o => soDig(o.numero) === num) || ocs[0];
            const hasht = oc.hashTco || ''; if (!hasht) return '';
            const r2 = await fetch(BACKEND + '/cad/boletim-html', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash: hasht, modo: 'tco', scSession: j1.scSession || '', scInit: j1.scInit || '' }) });
            if (!r2.ok) return '';
            const j2 = await r2.json();
            return (j2 && j2.ok !== false && j2.html) ? j2.html : '';
        } catch (e) { return ''; }
    }

    // ── visão (modal) ─────────────────────────────────────────────
    let VISAO_ROW = null;
    async function abrirVisao(row) {
        VISAO_ROW = row;
        const num = row[CHAVE] || '';
        $('ct-modal-titulo').textContent = 'Visão do TCO Nº ' + num;
        $('ct-visao').innerHTML = '<p style="color:#555">Carregando visão do TCO…</p>';
        $('ct-modal').classList.add('aberto');
        try {
            const pm = PMAL_POR_NUMERO[soDig(num)];
            let html = '';
            if (pm && pm.id) { const r = await P3AtualizadorLocal.pmalTcoVisao(pm.id, OPM); if (r && r.ok !== false) html = r.html || ''; }
            if (!html) html = await obterVisaoCadTco(num);
            $('ct-visao').innerHTML = html || '<p>Sem visão disponível (verifique o acesso ao PMAL/CAD).</p>';
        } catch (e) { $('ct-visao').innerHTML = '<p style="color:#c0392b">Falha: ' + (e && e.message || e) + '</p>'; }
    }
    function fecharModal() { $('ct-modal').classList.remove('aberto'); }
    function imprimirVisao() {
        const html = $('ct-visao').innerHTML; if (!html) return;
        imprimirDoc('<!DOCTYPE html><html><head><meta charset="utf-8"><title>TCO</title></head><body>' + html + '</body></html>');
    }
    function imprimirDoc(docHtml) {
        const ifr = $('ct-print-frame');
        const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
        ifr.onload = () => { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) {} };
        ifr.src = URL.createObjectURL(blob);
    }

    function anoDoRow(row) {
        const m = String(row[COL_DATA] || row['DATA'] || '').match(/\d{2}\/\d{2}\/(\d{2,4})/);
        if (m) { let a = m[1]; return a.length === 2 ? ('20' + a) : a; }
        return String(new Date().getFullYear());
    }

    // ── gerar capa (módulo compartilhado) ─────────────────────────
    async function gerarCapa(row) {
        const num = row[CHAVE] || '';
        const pm = PMAL_POR_NUMERO[soDig(num)];
        let visaoPmal = '';
        if (pm && pm.id) {
            try { const rv = await P3AtualizadorLocal.pmalTcoVisao(pm.id, OPM); visaoPmal = (rv && rv.ok !== false && rv.html) ? rv.html : ''; } catch (e) {}
        }
        const sessao = window.P3 && window.P3.getSession ? window.P3.getSession() : null;
        CapaTCO.gerar({
            numero: num,
            ano: anoDoRow(row),
            cidade: pm ? (pm.cidade || '') : '',
            visaoPmalHtml: visaoPmal,
            obterVisaoCad: obterVisaoCadTco,
            tipicidade: row['Tipicidade Geral'] || row['TIPICIDADE GERAL'] || '',
            localCustodia: row['Local'] || '',
            oficio: row['SISDOC'] || '',
            usuarioNome: sessao && (sessao.nome || sessao.nomeGuerra) || '',
            buscaPessoa: (term) => P3AtualizadorLocal.pmalBuscaPessoa(term),
            onSalvar: async function (campos) {
                const params = new URLSearchParams();
                params.append('Nº Ocorrência', num);
                params.append('_modo', 'completar');
                Object.keys(campos).forEach(k => { if (campos[k]) params.append(k, campos[k]); });
                const r = await fetch(GAS_TCO + '?action=upsertTCO', { method: 'POST', mode: 'cors', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
                const j = await r.json(); if (j.status === 'error') throw new Error(j.message);
                setTimeout(carregarPlanilha, 800);
                return { ok: true };
            }
        });
    }

    // ── sincronização e-SAJ (em lotes) ────────────────────────────
    async function sincronizarEsaj() {
        const btn = $('ct-btn-sinc');
        if (!confirm('Atualizar a movimentação (e-SAJ/DataJud) dos TCOs com processo? Pode levar alguns minutos.')) return;
        btn.disabled = true; const txt = btn.textContent; btn.textContent = '🔄 Sincronizando…';
        try {
            let offset = 0, guard = 0, tot = { atualizados: 0, naoEncontrados: 0, erros: 0 };
            while (guard++ < 100) {
                const r = await fetch(GAS_TCO + '?action=sincronizarTCOFirebase&offset=' + offset);
                const j = await r.json();
                if (j.status === 'error') throw new Error(j.message);
                tot.atualizados += j.atualizados || 0; tot.naoEncontrados += j.naoEncontrados || 0; tot.erros += j.erros || 0;
                setStatus('Sincronizando e-SAJ… ' + (j.processadosAte || 0) + '/' + (j.totalElegivel || 0));
                if (j.proximoOffset == null) break;
                offset = j.proximoOffset;
            }
            alert('✅ e-SAJ sincronizado. Atualizados: ' + tot.atualizados + ' · Não encontrados: ' + tot.naoEncontrados + ' · Erros: ' + tot.erros);
            await carregarPlanilha();
        } catch (e) { alert('Erro ao sincronizar e-SAJ: ' + e.message); }
        finally { btn.disabled = false; btn.textContent = txt; }
    }

    function imprimirTabela() {
        const dados = filtrados || LINHAS;
        if (!dados.length) { alert('Não há dados para imprimir.'); return; }
        const cols = colunasOrdenadas();
        let html = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>TCO GERAL</title><style>'
            + 'body{font-family:Arial,sans-serif;font-size:10pt}table{width:100%;border-collapse:collapse}'
            + 'th,td{border:1px solid #999;padding:4px 6px;text-align:left}th{background:#eee}</style></head><body>'
            + '<h3>TCO GERAL — ' + dados.length + ' registro(s)</h3><table><thead><tr>'
            + cols.map(c => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>'
            + dados.map(l => '<tr>' + cols.map(c => '<td>' + String(l[c] == null ? '' : l[c]) + '</td>').join('') + '</tr>').join('')
            + '</tbody></table></body></html>';
        imprimirDoc(html);
    }

    // ── init ──────────────────────────────────────────────────────
    document.addEventListener('DOMContentLoaded', async function () {
        const sessao = (window.P3 && window.P3.getSession) ? window.P3.getSession() : null;
        eh10bpm = !!sessao && sessao.unidadeId === '10bpm';
        try { const cfg = await P3.loadUnidadeConfig(); GAS_TCO = cfg && cfg.gas && cfg.gas.TCO; } catch (e) {}
        if (!GAS_TCO) { setMsg('URL da planilha de TCO (cfg.gas.TCO) não configurada para esta unidade.', true); return; }

        $('ct-btn-atualizar').onclick = carregarPlanilha;
        $('ct-btn-novo').onclick = () => abrirEdicao(null);
        $('ct-btn-sinc').onclick = sincronizarEsaj;
        $('ct-btn-imprimir').onclick = imprimirTabela;
        $('ct-filtro-aplicar').onclick = aplicarFiltro;
        $('ct-filtro-valor').addEventListener('keydown', e => { if (e.key === 'Enter') aplicarFiltro(); });
        $('ct-filtro-limpar').onclick = limparFiltro;
        $('ct-periodo-aplicar').onclick = aplicarPeriodo;

        $('ct-modal-fechar').onclick = fecharModal;
        $('ct-modal').addEventListener('click', e => { if (e.target === $('ct-modal')) fecharModal(); });
        $('ct-modal-imprimir').onclick = imprimirVisao;
        $('ct-modal-gerar').onclick = () => { if (VISAO_ROW) { fecharModal(); gerarCapa(VISAO_ROW); } };

        $('ct-edit-fechar').onclick = () => $('ct-edit-modal').classList.remove('aberto');
        $('ct-edit-cancelar').onclick = () => $('ct-edit-modal').classList.remove('aberto');
        $('ct-edit-modal').addEventListener('click', e => { if (e.target === $('ct-edit-modal')) $('ct-edit-modal').classList.remove('aberto'); });
        $('ct-edit-salvar').onclick = salvarEdicao;

        carregarPlanilha();
        if (eh10bpm) carregarPmalEmBackground();
    });
})();
