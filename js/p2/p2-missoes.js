/* ====================================================================
   P2 · Módulo Missões / Disque-Denúncia (reescrita nativa do Echelon)
   --------------------------------------------------------------------
   • Lê o PDF do disque (pdf.js) — um arquivo pode ter VÁRIAS denúncias;
     divide em blocos e processa cada uma.
   • PRIORIDADE: marca as que contêm termos de CVLI/MVI (morte, homicídio,
     atirou…). • REINCIDÊNCIA: cruza alvos/endereços da denúncia com a base
     (tb_pessoas/apelidos/enderecos) e marca "ALVO/ENDEREÇO REINCIDENTE".
   • Categoriza (heurística) e deixa atribuir a equipe. Salva em lote no
     Supabase do Echelon (1 upload do PDF + N inserts + missão por equipe).
   • Detalhe com rich text seguro + abrir PDF + impressão do disque.

   A camada Xerife-IA (categorização/equipe mais indicada por IA) ativa
   quando o backend local do exe responde (POST /xerife/ia/chat).
   ==================================================================== */
(function () {
    'use strict';
    const alvo = P2.iniciar({ active: 'missoes', titulo: 'Missões / Disque-Denúncia', sub: 'Recebimento → leitura → distribuição' });
    if (!alvo) return;
    const esc = P2.esc, sb = P2.sb;
    const BACKEND = 'http://127.0.0.1:5057';

    if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

    let EQUIPES = [], CIDADES = [], DENUNCIAS = [], ALVOS = [], ENDERECOS = [], ITENS = [], pdfSel = null;
    let filtro = { q: '', status: 'todas' };

    // Termos que elevam a prioridade (CVLI/MVI). Comparados sem acento.
    const PRIORIDADE_TERMOS = ['MVI', 'CVLI', 'MORTE', 'HOMICIDIO', 'MATAR', 'MATOU', 'ASSASSINAR', 'DESOVAR', 'DESOVOU', 'CADAVER', 'ATIROU', 'DISPAROU'];

    // ── Util texto ───────────────────────────────────────────────────
    const normalizeText = t => String(t || '').replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const semAcento = v => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
    const normCidade = v => semAcento(v).replace(/[^A-Za-z0-9\s'-]/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
    const normBusca = v => semAcento(v).replace(/\s+/g, ' ').trim().toUpperCase();
    const dataIsoBr = v => { const m = String(v || '').slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? m[3] + '/' + m[2] + '/' + m[1] : ''; };
    function normalizeDataBr(v) {
        const m = String(v || '').trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/); if (!m) return null;
        const d = +m[1], mes = +m[2], a = +m[3];
        if (!d || mes < 1 || mes > 12 || a < 1900 || a > 2200 || d > new Date(a, mes, 0).getDate()) return null;
        return String(a).padStart(4, '0') + '-' + String(mes).padStart(2, '0') + '-' + String(d).padStart(2, '0');
    }
    function normalizeHora(v) { const m = String(v || '').trim().match(/^(\d{1,2}):(\d{2})/); if (!m || +m[1] > 23 || +m[2] > 59) return null; return String(+m[1]).padStart(2, '0') + ':' + m[2]; }

    function sanitizeRich(html) {
        const t = document.createElement('div'); t.innerHTML = String(html || '');
        t.querySelectorAll('script,style,iframe,link,img').forEach(e => e.remove());
        t.querySelectorAll('*').forEach(el => {
            [...el.attributes].forEach(a => { if (/^on/i.test(a.name) || /^(href|src|style)$/i.test(a.name)) el.removeAttribute(a.name); });
            if (!['B', 'STRONG', 'U', 'I', 'EM', 'BR', 'P', 'DIV', 'SPAN', 'UL', 'OL', 'LI'].includes(el.tagName)) el.replaceWith(...el.childNodes);
        });
        return t.innerHTML;
    }
    const plainText = html => { const t = document.createElement('div'); t.innerHTML = String(html || ''); return (t.textContent || '').replace(/\s+/g, ' ').trim(); };

    // ── Parser (porte de denunciaPdfParser.ts) ───────────────────────
    async function extractPdfText(file) {
        if (!window.pdfjsLib) throw new Error('pdf.js não carregou.');
        const pdf = await pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
        let full = '';
        for (let i = 1; i <= pdf.numPages; i++) { const p = await pdf.getPage(i); const tc = await p.getTextContent(); full += tc.items.map(it => it.str).join(' ') + '\n'; }
        return normalizeText(full);
    }
    // Divide um PDF com VÁRIAS denúncias em blocos (âncora: "Denúncia Nº ...").
    function dividirDenuncias(text) {
        const re = /den[úu]ncia\s*n[ºo°]?\s*:?\s*\d{4,}/gi;
        const idx = []; let m;
        while ((m = re.exec(text)) !== null) idx.push(m.index);
        if (idx.length <= 1) return [text];
        const blocos = [];
        for (let i = 0; i < idx.length; i++) blocos.push(text.slice(idx[i], i + 1 < idx.length ? idx[i + 1] : undefined));
        return blocos;
    }
    function parseBloco(text) {
        let numero = '', tipo = '', local = '', historico = '', dataDenuncia = null, horaDenuncia = null;
        const dm = text.match(/\bData\s*[:\-]\s*(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})/i);
        if (dm) dataDenuncia = normalizeDataBr(dm[1] + '/' + dm[2] + '/' + dm[3]);
        const hm = text.match(/\bHora\s*[:\-]\s*(\d{1,2})\s*[:hH]\s*(\d{2})(?:\s*[:]\s*(\d{2}))?/);
        if (hm) horaDenuncia = normalizeHora(hm[1] + ':' + hm[2]);
        const ns = text.match(/den[úu]ncia\s*n[ºo°]?\s*[:\-]?\s*(\d{4,})/i);
        if (ns) numero = ns[1]; else { const nf = text.match(/n[ºo°]\s*[:\-]?\s*(\d{4,})/i); if (nf) numero = nf[1]; }
        const tm = text.match(/tipo\s*[:\-]\s*([\s\S]*?)(?=\s*(?:DATA|HORA|ORIGEM|LOCAL|HIST[OÓ]RICO|N[ºO°]|PROTOCOLO|DEN[ÚU]NCIA)\s*[:\-]|$)/i);
        if (tm) tipo = tm[1].replace(/\s+/g, ' ').trim().replace(/\s+\d{1,2}[\/.]\d{1,2}[\/.]\d{2,4}.*$/, '').trim();
        const lm = text.match(/LOCAL\s*[:\-]?\s*([\s\S]*?)(?=\s*HIST[OÓ]RICO\s*[:\-]?|$)/i);
        if (lm) local = normalizeText(lm[1]);
        const hi = text.match(/HIST[OÓ]RICO\s*[:\-]?\s*([\s\S]*?)$/i);
        if (hi) historico = normalizeText(hi[1]);
        const cidadeCandidata = local ? (local.split(/[,\n;]/)[0] || '').trim() : '';
        return { numero, tipo, local, historico, cidadeCandidata, dataDenuncia, horaDenuncia };
    }
    const matchCidadeId = texto => { const a = normCidade(texto); if (!a) return ''; const h = CIDADES.find(c => normCidade(c.nome) === a); return h ? h.id : ''; };

    // ── Classificação ────────────────────────────────────────────────
    function detectarPrioridade(texto) {
        const t = normBusca(texto);
        const achados = PRIORIDADE_TERMOS.filter(term => new RegExp('\\b' + term + '\\b').test(t));
        return { alta: achados.length > 0, termos: achados };
    }
    function categorizar(tipo, texto) {
        const t = normBusca(tipo + ' ' + texto);
        if (/\b(MVI|CVLI|HOMICIDIO|MORTE|CADAVER|ASSASSINAR)\b/.test(t)) return 'CVLI / MVI';
        if (/\b(ARMA|PORTE|POSSE|MUNICAO|DISPAROU|ATIROU)\b/.test(t)) return 'Armas / disparos';
        if (/\b(DROGA|TRAFICO|ENTORPECENTE|MACONHA|COCAINA|CRACK)\b/.test(t)) return 'Tráfico de drogas';
        if (/\b(ROUBO|FURTO|ASSALTO|RECEPTACAO)\b/.test(t)) return 'Patrimonial';
        if (/\b(AMEACA|VIOLENCIA DOMESTICA|MARIA DA PENHA|ESTUPRO)\b/.test(t)) return 'Pessoa / doméstica';
        return (tipo || 'Geral').toUpperCase();
    }
    const escapeRe = s => String(s || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Cruza o texto da denúncia com a base: alvos (nome/apelido) e endereços.
    // Usa os regex pré-compilados (_re) montados no carregamento.
    function detectarReincidencia(texto) {
        const t = normBusca(texto);
        const alvos = [];
        for (const p of ALVOS) { if (p._re && p._re.test(t)) { alvos.push({ id: p.id, nome: p.nome }); if (alvos.length >= 12) break; } }
        const enderecos = [];
        for (const e of ENDERECOS) { if (e._re && e._re.test(t)) { enderecos.push({ id: e.id, texto: e.texto }); if (enderecos.length >= 8) break; } }
        return { alvos, enderecos };
    }

    // ── Layout ───────────────────────────────────────────────────────
    function layout() {
        alvo.innerHTML = `
            <div class="p2-page-head">
                <h1><i class="fa-solid fa-bullseye"></i> Missões / Disque-Denúncia</h1>
                <p>Envie o PDF do disque (DINT) — mesmo com várias denúncias. O sistema lê tudo, detecta prioridade
                   (CVLI/MVI) e reincidência de alvos/endereços, você confere e salva. A distribuição às equipes e a
                   plotagem no mapa seguem o fluxo do Echelon.</p>
            </div>
            <div class="pm-acoes">
                <div class="pm-busca"><input class="pm-input" id="pm-q" placeholder="🔍 Nº, tipo, cidade, resumo…"></div>
                <select class="pm-select" id="pm-fstatus" style="max-width:180px">
                    <option value="todas">Todos os status</option><option value="pendente">Pendentes</option><option value="concluido">Concluídos</option>
                </select>
                <button class="p2-btn pri" id="pm-nova"><span class="p2-btn-ic">＋</span> Nova denúncia (PDF)</button>
            </div>
            <div id="pm-lista"><div class="p2-empty"><div class="ic">⏳</div><p>Carregando denúncias…</p></div></div>

            <div class="pm-modal" id="pm-modal">
              <div class="pm-modal-box">
                <div class="pm-modal-h"><h2>Nova denúncia — leitura do PDF</h2><button class="fechar" id="pm-fechar">✕</button></div>
                <div class="pm-modal-b">
                    <div class="pm-drop" id="pm-drop">
                        <div class="ic"><i class="fa-solid fa-file-arrow-up"></i></div><b>Clique ou arraste o PDF do disque-denúncia</b>
                        <small id="pm-drop-sub">Um arquivo pode conter várias denúncias — leio todas.</small>
                        <input type="file" id="pm-file" accept="application/pdf" hidden>
                    </div>
                    <div class="pm-msg" id="pm-msg"></div>
                    <div id="pm-lote" style="margin-top:14px"></div>
                </div>
                <div class="pm-modal-f">
                    <button class="p2-btn" id="pm-cancelar">Cancelar</button>
                    <button class="p2-btn pri" id="pm-salvar" style="display:none">💾 Salvar todas</button>
                </div>
              </div>
            </div>

            <div class="pm-modal" id="pm-modal-det">
              <div class="pm-modal-box">
                <div class="pm-modal-h"><h2 id="pm-det-tit">Denúncia</h2><button class="fechar" id="pm-det-fechar">✕</button></div>
                <div class="pm-modal-b" id="pm-det-body"></div>
                <div class="pm-modal-f" id="pm-det-acoes"></div>
              </div>
            </div>`;

        // Container de impressão FORA do .p2-app (senão o CSS de impressão o esconde junto).
        if (!document.getElementById('pm-print')) {
            const pr = document.createElement('div'); pr.id = 'pm-print'; document.body.appendChild(pr);
        }

        document.getElementById('pm-nova').onclick = abrirNova;
        document.getElementById('pm-fechar').onclick = document.getElementById('pm-cancelar').onclick = () => fechar('pm-modal');
        document.getElementById('pm-det-fechar').onclick = () => fechar('pm-modal-det');
        document.getElementById('pm-salvar').onclick = salvarTodas;
        document.getElementById('pm-q').oninput = e => { filtro.q = e.target.value.toLowerCase(); renderLista(); };
        document.getElementById('pm-fstatus').onchange = e => { filtro.status = e.target.value; renderLista(); };
        const drop = document.getElementById('pm-drop'), file = document.getElementById('pm-file');
        drop.onclick = () => file.click();
        file.onchange = () => file.files[0] && aoSelecionar(file.files[0]);
        drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
        drop.ondragleave = () => drop.classList.remove('drag');
        drop.ondrop = e => { e.preventDefault(); drop.classList.remove('drag'); if (e.dataTransfer.files[0]) aoSelecionar(e.dataTransfer.files[0]); };
    }
    const fechar = id => document.getElementById(id).classList.remove('aberto');
    const abrir = id => document.getElementById(id).classList.add('aberto');

    // ── Carregamento (equipes, cidades, base p/ reincidência) ────────
    async function carregar() {
        try {
            const [eqs, cids, pes, ends] = await Promise.all([
                sb.get('tb_equipes', 'select=id,nome&ativo=eq.true&order=nome'),
                sb.get('tb_cidades', 'select=id,nome&ativo=eq.true&order=nome'),
                sb.get('tb_pessoas', 'select=id,nome_completo,tb_pessoa_apelidos(apelido)&limit=6000'),
                sb.get('tb_enderecos', 'select=id,tipo_logradouro,logradouro,numero&limit=6000'),
            ]);
            EQUIPES = eqs || []; CIDADES = cids || [];
            ALVOS = (pes || []).map(p => {
                const nomes = [...new Set([p.nome_completo].concat((p.tb_pessoa_apelidos || []).map(a => a.apelido))
                    .map(normBusca).filter(n => n && n.length >= 4))];
                return { id: p.id, nome: p.nome_completo, _re: nomes.length ? new RegExp('\\b(' + nomes.map(escapeRe).join('|') + ')\\b') : null };
            }).filter(p => p._re);
            ENDERECOS = (ends || []).map(e => {
                const via = [e.tipo_logradouro, e.logradouro].filter(Boolean).join(' ').trim();
                const norm = normBusca(via);
                return { id: e.id, texto: via + (e.numero ? ', ' + e.numero : ''), _re: norm.length >= 6 ? new RegExp('\\b' + escapeRe(norm) + '\\b') : null };
            }).filter(e => e._re);
        } catch (e) { /* segue com o que tiver */ }
        aiStatus();
        await carregarDenuncias();
    }
    async function aiStatus() {
        // Mostra se a IA do Xerife está disponível. O backend do exe usa o
        // Ollama se estiver rodando ou, senão, o Gemini embutido (fallback) —
        // então aqui olhamos a disponibilidade REAL do corpo, não só o HTTP ok.
        let on = false, fonte = '';
        try {
            const c = new AbortController(); const to = setTimeout(() => c.abort(), 2500);
            const r = await fetch(BACKEND + '/xerife/ia/status', { signal: c.signal }); clearTimeout(to);
            if (r.ok) { const j = await r.json().catch(() => ({})); on = !!(j.rodando || j.disponivel); fonte = j.fonte || ''; }
        } catch (e) { on = false; }
        window.__p2aiOn = on; window.__p2aiFonte = fonte;
    }
    async function carregarDenuncias() {
        const box = document.getElementById('pm-lista');
        try {
            DENUNCIAS = await sb.get('tb_denuncias', 'select=*,cidade:tb_cidades(nome),equipe:tb_equipes(nome)&order=data_denuncia.desc.nullslast&limit=200');
            renderLista();
        } catch (e) { box.innerHTML = `<div class="p2-empty"><div class="ic">⚠️</div><h3>Não foi possível carregar</h3><p>${esc(e.message)}</p></div>`; }
    }
    function statusInfo(s) { const v = String(s || 'pendente').toLowerCase(); if (/conclu/.test(v)) return { cls: 'verde', txt: 'Concluído' }; if (/improc|arquiv|cancel/.test(v)) return { cls: 'verm', txt: s }; return { cls: 'amb', txt: 'Pendente' }; }

    // Ícone (Font Awesome) por tipo/assunto da denúncia — mais visível e
    // representativo: arma, maconha, caveira, etc.
    const fa = c => '<i class="fa-solid ' + c + '"></i>';
    function iconeDenuncia(tipo, texto) {
        const t = normBusca((tipo || '') + ' ' + (texto || ''));
        if (/\b(MVI|CVLI|HOMICIDIO|MORTE|MORTO|CADAVER|ASSASSIN|MATAR|MATOU|DESOVA|LATROCINIO)\b/.test(t)) return fa('fa-skull-crossbones');
        if (/\b(ARMA|PORTE|POSSE|MUNICAO|FUZIL|PISTOLA|REVOLVER|DISPAR|ATIROU)\b/.test(t)) return fa('fa-gun');
        if (/\b(DROGA|TRAFICO|ENTORPEC|MACONHA|COCAINA|CRACK|BOCA DE FUMO)\b/.test(t)) return fa('fa-cannabis');
        if (/\b(ROUBO|FURTO|ASSALTO|RECEPTACAO|ARROMBAMENTO)\b/.test(t)) return fa('fa-sack-dollar');
        if (/\b(VEICULO|CARRO|MOTO|PLACA)\b/.test(t)) return fa('fa-car-burst');
        if (/\b(AMEACA|VIOLENCIA DOMESTICA|MARIA DA PENHA|AGRESS)\b/.test(t)) return fa('fa-house-crack');
        if (/\b(ESTUPRO|ABUSO|PEDOFIL)\b/.test(t)) return fa('fa-triangle-exclamation');
        if (/\b(FACCAO|ORCRIM|CV|PCC|TORCIDA)\b/.test(t)) return fa('fa-people-group');
        if (/\b(FORAGIDO|MANDADO|PROCURAD)\b/.test(t)) return fa('fa-handcuffs');
        return fa('fa-phone-volume');
    }

    function renderLista() {
        const box = document.getElementById('pm-lista');
        let lista = DENUNCIAS.slice();
        if (filtro.status !== 'todas') lista = lista.filter(d => { const c = /conclu/.test(String(d.status_operacional || '').toLowerCase()); return filtro.status === 'concluido' ? c : !c; });
        if (filtro.q) lista = lista.filter(d => [d.numero, d.tipo, plainText(d.resumo_breve), d.cidade && d.cidade.nome].join(' ').toLowerCase().includes(filtro.q));
        if (!lista.length) { box.innerHTML = `<div class="p2-empty"><div class="ic">📭</div><h3>Nenhuma denúncia</h3><p>Clique em “Nova denúncia (PDF)”.</p></div>`; return; }
        box.innerHTML = '<div class="pm-grid">' + lista.map(cardHtml).join('') + '</div>';
        box.querySelectorAll('[data-ver]').forEach(b => b.onclick = () => abrirDetalhe(b.dataset.ver));
    }
    function cardHtml(d) {
        const st = statusInfo(d.status_operacional);
        const resumo = plainText(d.resumo_breve);
        const ic = iconeDenuncia(d.tipo, resumo);
        return `<div class="pm-card">
            <div class="pm-card-top"><div class="pm-card-ic" title="${esc(d.tipo || '')}">${ic}</div>
                <div class="pm-card-tit"><b>Nº ${esc(d.numero || '—')}</b><small>${esc(d.tipo || 'Denúncia')}</small></div>
                <span class="p2-badge ${st.cls}">${esc(st.txt)}</span></div>
            ${resumo ? `<div class="pm-card-resumo">${esc(resumo)}</div>` : ''}
            <div class="pm-card-meta">
                ${d.cidade ? `<span>📍 ${esc(d.cidade.nome)}</span>` : ''}
                ${d.data_denuncia ? `<span>📅 ${esc(dataIsoBr(d.data_denuncia))}</span>` : ''}
                <span>👥 ${esc(d.equipe ? d.equipe.nome : 'Sem equipe')}</span></div>
            <div class="pm-card-acoes"><button class="pm-mini pri" data-ver="${esc(d.id)}">👁️ Detalhes</button></div>
        </div>`;
    }

    // ── Nova denúncia (lote) ─────────────────────────────────────────
    function abrirNova() { pdfSel = null; ITENS = []; document.getElementById('pm-lote').innerHTML = ''; document.getElementById('pm-salvar').style.display = 'none'; document.getElementById('pm-drop-sub').textContent = 'Um arquivo pode conter várias denúncias — leio todas.'; msg('', ''); abrir('pm-modal'); }

    async function aoSelecionar(file) {
        if (file.type !== 'application/pdf' && !/\.pdf$/i.test(file.name)) { msg('Selecione um arquivo PDF.', 'erro'); return; }
        pdfSel = file;
        document.getElementById('pm-drop-sub').textContent = '📄 ' + file.name;
        msg('Lendo o PDF e cruzando com a base…', 'carregando');
        try {
            const texto = await extractPdfText(file);
            const blocos = dividirDenuncias(texto);
            ITENS = blocos.map(b => {
                const p = parseBloco(b);
                const prioridade = detectarPrioridade(b);
                const reinc = detectarReincidencia(b);
                const categoria = categorizar(p.tipo, b);
                const resumo = (p.local || p.historico) ? ('LOCAL: ' + (p.local || '—') + (p.historico ? '\n\nHISTÓRICO: ' + p.historico : '')) : '';
                return {
                    tipo: (p.tipo || '').toUpperCase(), numero: p.numero, data: p.dataDenuncia || '', hora: p.horaDenuncia || '',
                    cidadeId: matchCidadeId(p.cidadeCandidata), equipeId: '', resumo, narrativa: p.historico || '',
                    prioridade, reinc, categoria,
                };
            }).filter(it => it.numero || it.tipo || it.resumo);
            // prioridade primeiro
            ITENS.sort((a, b) => (b.prioridade.alta ? 1 : 0) - (a.prioridade.alta ? 1 : 0));
            renderLote();
            const nPrio = ITENS.filter(i => i.prioridade.alta).length;
            msg(`Detectei ${ITENS.length} denúncia(s)${nPrio ? ' · ' + nPrio + ' de ALTA prioridade' : ''}. Confira e salve.`, 'ok');
        } catch (e) { msg('Não consegui ler o PDF (' + e.message + ').', 'erro'); }
    }

    function renderLote() {
        const box = document.getElementById('pm-lote');
        if (!ITENS.length) { box.innerHTML = ''; document.getElementById('pm-salvar').style.display = 'none'; return; }
        const aiOn = window.__p2aiOn;
        const optsCid = id => '<option value="">—</option>' + CIDADES.map(c => `<option value="${esc(c.id)}"${c.id === id ? ' selected' : ''}>${esc(c.nome)}</option>`).join('');
        const optsEq = id => '<option value="">— atribuir depois —</option>' + EQUIPES.map(e => `<option value="${esc(e.id)}"${e.id === id ? ' selected' : ''}>${esc(e.nome)}</option>`).join('');
        box.innerHTML = `
            <div class="pm-lote-top"><b>${ITENS.length} denúncia(s) detectada(s)</b>
                <span class="pm-ai-chip ${aiOn ? 'on' : 'off'}">${aiOn ? '<i class="fa-solid fa-robot"></i> Xerife-IA disponível' : '<i class="fa-solid fa-robot"></i> Xerife-IA só no app (exe)'}</span></div>
            <div class="pm-cad-prog" id="pm-cad-prog" style="display:none">
                <div class="pm-cad-prog-t" id="pm-cad-prog-t">Cruzando com o CAD…</div>
                <div class="pm-cad-prog-trilha"><i id="pm-cad-prog-i"></i></div></div>`
            + ITENS.map((it, i) => {
                const badges = [`<span class="pm-tag cat">${esc(it.categoria)}</span>`];
                if (it.prioridade.alta) badges.unshift(`<span class="pm-tag prio"><i class="fa-solid fa-triangle-exclamation"></i> Prioridade · ${esc(it.prioridade.termos.join(', '))}</span>`);
                if (it.reinc.alvos.length) badges.push(`<span class="pm-tag reinc-alvo">Alvo reincidente</span>`);
                if (it.reinc.enderecos.length) badges.push(`<span class="pm-tag reinc-end">Endereço reincidente</span>`);
                const reincHtml = (it.reinc.alvos.length || it.reinc.enderecos.length) ? `<div class="pm-reinc"><i class="fa-solid fa-rotate"></i> <b>Reincidência:</b> `
                    + (it.reinc.alvos.length ? 'alvos — ' + it.reinc.alvos.map(a => esc(a.nome)).join('; ') : '')
                    + (it.reinc.alvos.length && it.reinc.enderecos.length ? ' · ' : '')
                    + (it.reinc.enderecos.length ? 'endereços — ' + it.reinc.enderecos.map(e => esc(e.texto)).join('; ') : '') + '</div>' : '';
                return `<div class="pm-item ${it.prioridade.alta ? 'prio' : ''}">
                    <div class="pm-item-h"><span class="n">#${i + 1} · Nº ${esc(it.numero || '—')}</span>
                        <div class="pm-item-badges">${badges.join('')}</div></div>
                    ${reincHtml}
                    <div class="pm-item-grid">
                        <div class="pm-field"><label>Tipo *</label><input class="pm-input" id="it-${i}-tipo" value="${esc(it.tipo)}"></div>
                        <div class="pm-field"><label>Número *</label><input class="pm-input" id="it-${i}-numero" value="${esc(it.numero)}"></div>
                        <div class="pm-field"><label>Data</label><input class="pm-input" type="date" id="it-${i}-data" value="${esc(it.data)}"></div>
                        <div class="pm-field"><label>Hora</label><input class="pm-input" type="time" id="it-${i}-hora" value="${esc(it.hora)}"></div>
                        <div class="pm-field"><label>Cidade</label><select class="pm-select" id="it-${i}-cidade">${optsCid(it.cidadeId)}</select></div>
                        <div class="pm-field"><label>Equipe</label><select class="pm-select" id="it-${i}-equipe">${optsEq(it.equipeId)}</select></div>
                        <div class="pm-field full"><label>Resumo / Local</label><textarea class="pm-textarea" id="it-${i}-resumo">${esc(it.resumo)}</textarea></div>
                    </div>
                    ${painelCadLoteHtml(it, i)}
                </div>`;
            }).join('');
        box.querySelectorAll('[data-cadend]').forEach(b => b.onclick = () => buscarEnderecoLote(b.dataset.cadend));
        box.querySelectorAll('[data-cadnome]').forEach(b => b.onclick = () => buscarNomeLote(b.dataset.cadnome));
        document.getElementById('pm-salvar').style.display = '';
        cruzarTodasAutomatico();  // dispara as buscas no CAD de todas as denúncias
        document.getElementById('pm-salvar').textContent = '💾 Salvar todas (' + ITENS.length + ')';
    }

    async function salvarTodas() {
        if (!pdfSel || !ITENS.length) { msg('Nada para salvar.', 'erro'); return; }
        // Lê edições da tela.
        ITENS.forEach((it, i) => {
            it.tipo = document.getElementById('it-' + i + '-tipo').value.trim().toUpperCase();
            it.numero = document.getElementById('it-' + i + '-numero').value.trim();
            it.data = document.getElementById('it-' + i + '-data').value;
            it.hora = document.getElementById('it-' + i + '-hora').value;
            it.cidadeId = document.getElementById('it-' + i + '-cidade').value;
            it.equipeId = document.getElementById('it-' + i + '-equipe').value;
            it.resumo = document.getElementById('it-' + i + '-resumo').value.trim();
        });
        const invalidos = ITENS.filter(it => !it.tipo || !it.numero);
        if (invalidos.length) { msg('Toda denúncia precisa de tipo e número (' + invalidos.length + ' incompleta(s)).', 'erro'); return; }
        const btn = document.getElementById('pm-salvar'); btn.disabled = true;
        msg('Enviando PDF e salvando…', 'carregando');
        try {
            // 1 upload do PDF (compartilhado por todas as denúncias do arquivo).
            const path = sb.caminhoDenuncia(ITENS[0].tipo, ITENS[0].numero, pdfSel);
            await sb.upload('denuncias', path, pdfSel, false);
            let ok = 0, dup = 0;
            for (const it of ITENS) {
                const existe = await sb.get('tb_denuncias', 'select=id&numero=eq.' + encodeURIComponent(it.numero) + '&limit=1');
                if (existe && existe.length) { dup++; continue; }
                const nova = await sb.insert('tb_denuncias', {
                    tipo: it.tipo, numero: it.numero, cidade_id: it.cidadeId || null,
                    resumo_breve: it.resumo || null, narrativa: it.narrativa || null,
                    data_denuncia: it.data || null, hora_denuncia: it.hora || null,
                    arquivo_path: path, arquivo_nome: pdfSel.name, arquivo_mime: pdfSel.type || 'application/pdf', arquivo_size: pdfSel.size,
                    status_operacional: 'pendente',
                });
                const d = Array.isArray(nova) ? nova[0] : nova;
                if (it.equipeId && d && d.id) await atribuirEquipe(d.id, it.equipeId, it.numero);
                // persiste os vínculos (ocorrências/pessoas) marcados no cadastro
                if (it.vinculos && it.vinculos.length && d && d.id) {
                    for (const v of it.vinculos) {
                        try { await sb.insert('tb_denuncia_vinculos', { denuncia_id: d.id, tipo: v.tipo, referencia: v.referencia, rotulo: v.rotulo || '', papel: v.papel || null, dados: v.dados || {} }); } catch (e) { /* ignora individual */ }
                    }
                }
                ok++;
            }
            msg(`${ok} denúncia(s) salva(s)${dup ? ' · ' + dup + ' já existia(m)' : ''}.`, 'ok');
            setTimeout(() => { fechar('pm-modal'); carregarDenuncias(); }, 900);
        } catch (e) { msg('Erro ao salvar: ' + e.message, 'erro'); } finally { btn.disabled = false; }
    }
    async function atribuirEquipe(denunciaId, equipeId, numero) {
        const equipe = EQUIPES.find(e => e.id === equipeId); if (!equipe) return;
        await sb.patch('tb_denuncias', 'id=eq.' + denunciaId, { equipe_id: equipeId });
        const letra = (equipe.nome.trim().match(/([A-Z])$/i) || [])[1];
        await sb.insert('tb_missoes', {
            titulo: 'DENÚNCIA Nº ' + numero, descricao: 'Denúncia atribuída à equipe ' + equipe.nome,
            categoria: 'denuncia', equipe_codigo: (letra || 'A').toUpperCase(), equipe_id: equipeId,
            origem_tipo: 'denuncia', origem_ref: denunciaId, status: 'aberta',
        });
    }

    // ── Detalhe / PDF / impressão / status ───────────────────────────
    const denPorId = id => DENUNCIAS.find(d => String(d.id) === String(id));
    // ── Cruzamento com o CAD (indício): ocorrências no endereço + pessoa por
    //    nome/vulgo. Reaproveita a MESMA sessão do CAD da Consulta Integrada.
    //    O endereço/nome podem vir incompletos na denúncia — por isso os
    //    campos ficam EDITÁVEIS pro analista ajustar antes de buscar.
    const reVia = /\b(RUA|R\.|AV|AVENIDA|TRAVESSA|TV|S[IÍ]TIO|POVOADO|FAZENDA|CONJ|CONJUNTO|LOTEAMENTO|LOT|ESTRADA|ROD|RODOVIA|PRA[CÇ]A|VILA|BECO|LADEIRA|ALAMEDA|QUADRA)\b/i;
    // O CAD guarda a cidade em Title Case com conectivos minúsculos ("Palmeira
    // dos Índios", "Barra de São Miguel"); a denúncia costuma vir em CAIXA ALTA.
    // Converte pro padrão do CAD pra a busca por cidade (eq) casar.
    const _conectivos = new Set(['de', 'do', 'da', 'dos', 'das', 'e', 'di', 'du', 'del', 'la']);
    function cidadePadraoCad(s) {
        return (s || '').toLowerCase().trim().split(/\s+/).map((w, i) =>
            (!w ? w : (i > 0 && _conectivos.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(' ');
    }
    function parseLocalTexto(texto, cidadeNome) {
        const t = plainText(texto || '').replace(/^\s*LOCAL\s*:\s*/i, '').split(/HIST[OÓ]RICO\s*:/i)[0];
        const segs = t.split(/[,\n;]+/).map(s => s.trim()).filter(Boolean)
            .filter(s => normBusca(s) !== normBusca(cidadeNome) && !/^(SEM N[UÚ]MERO\.?|S\/N|ZONA (URBANA|RURAL)|NO BAIRRO|AP[OÓ]S .*|PR[OÓ]XIMO .*)$/i.test(s.trim()));
        return { logradouro: segs.find(s => reVia.test(s)) || '', dica: segs.join(' · ') };
    }
    function parseLocalDenuncia(d) {
        const cidade = d.cidade ? d.cidade.nome : '';
        return Object.assign({ cidade }, parseLocalTexto(d.resumo_breve, cidade));
    }
    function painelCadHtml(d) {
        const p = parseLocalDenuncia(d);
        return `<div class="pm-cad">
            <div class="pm-cad-tit"><i class="fa-solid fa-magnifying-glass-location"></i> Cruzar com o CAD
                <small>indício — endereço/nome podem vir incompletos na denúncia</small></div>
            <div class="pm-cad-sec"><b>Ocorrências neste endereço</b>
                <div class="pm-cad-campos">
                    <input id="pm-cad-cidade" placeholder="Cidade" value="${esc(cidadePadraoCad(p.cidade))}">
                    <input id="pm-cad-bairro" placeholder="Bairro (opcional)">
                    <input id="pm-cad-logr" placeholder="Logradouro (contém)" value="${esc(p.logradouro)}">
                    <button class="p2-btn pri" id="pm-cad-btn-end"><i class="fa-solid fa-location-dot"></i> Buscar endereço</button>
                </div>
                ${p.dica ? `<div class="pm-cad-dica">Da denúncia: ${esc(p.dica)}</div>` : ''}
                <div id="pm-cad-res-end" class="pm-cad-res"></div>
            </div>
            <div class="pm-cad-sec"><b>Indivíduo por nome / vulgo</b>
                <div class="pm-cad-campos">
                    <input id="pm-cad-nome" placeholder="Nome do indivíduo">
                    <input id="pm-cad-vulgo" placeholder="Vulgo (alcunha)">
                    <button class="p2-btn" id="pm-cad-btn-nome"><i class="fa-solid fa-user"></i> Buscar pessoa</button>
                </div>
                <div id="pm-cad-res-nome" class="pm-cad-res"></div>
            </div>
        </div>`;
    }
    function renderOcorrenciasCad(lista, sc, ctx) {
        if (!lista || !lista.length) return '<div class="pm-cad-vazio">Nenhuma ocorrência encontrada nesse endereço (ou o endereço não casou — tente ajustar/encurtar o logradouro).</div>';
        const scs = esc((sc && sc.scSession) || ''), sci = esc((sc && sc.scInit) || '');
        return `<div class="pm-cad-cont">${lista.length} ocorrência(s) · <i>clique para ver detalhes</i></div><div class="pm-cad-lista">` + lista.map(o => {
            const vinc = { tipo: 'ocorrencia', referencia: String(o.numero || ''), rotulo: 'Nº ' + (o.numero || ''), papel: '', dados: { data: o.dataHora, tipificacao: o.tipificacao, endereco: o.endereco, situacao: o.situacao, unidade: o.unidade } };
            return `<div class="pm-cad-item cliq-ocor" data-bol="${esc(o.numero || '')}" data-hash="${esc(o.hash || '')}" data-scs="${scs}" data-sci="${sci}">
                <div class="pm-cad-item-top"><b>Nº ${esc(o.numero || '—')}</b><span>${esc(o.dataHora || '')}</span></div>
                <div class="pm-cad-item-tip">${esc(o.tipificacao || o.evento || '—')}</div>
                <div class="pm-cad-item-meta">${esc([o.endereco, o.situacao, o.unidade].filter(Boolean).join(' · '))}</div>
                ${ctx ? `<div class="pm-cad-item-acoes"><button class="pm-cad-vinc" data-ctx="${esc(ctx)}" data-vinc="${encodeURIComponent(JSON.stringify(vinc))}">🔗 Vincular à denúncia</button></div>` : ''}
            </div>`;
        }).join('') + '</div>';
    }
    function renderPessoasCad(lista) {
        if (!lista || !lista.length) return '<div class="pm-cad-vazio">Nenhuma pessoa encontrada no CAD com esse nome/vulgo.</div>';
        return `<div class="pm-cad-cont">${lista.length} resultado(s)</div><div class="pm-cad-lista">` + lista.map(p => `
            <div class="pm-cad-item">
                <div class="pm-cad-item-top"><b>${esc(p.nome || '—')}</b><span>${esc(p.cpf || '')}</span></div>
                <div class="pm-cad-item-meta">${esc([p.dataNascimento ? 'Nasc.: ' + p.dataNascimento : '', p.alcunha ? 'Vulgo: ' + p.alcunha : '', p.mae ? 'Mãe: ' + p.mae : ''].filter(Boolean).join(' · '))}</div>
            </div>`).join('') + '</div>';
    }
    async function buscarOcorrenciasEnderecoCad() {
        const dest = document.getElementById('pm-cad-res-end');
        const campos = {
            cidade: (document.getElementById('pm-cad-cidade').value || '').trim(),
            bairro: (document.getElementById('pm-cad-bairro').value || '').trim(),
            logradouro: (document.getElementById('pm-cad-logr').value || '').trim(),
        };
        if (!campos.logradouro) { dest.innerHTML = '<div class="pm-cad-erro">Informe o logradouro.</div>'; return; }
        dest.innerHTML = '<div class="pm-cad-load"><i class="fa-solid fa-spinner fa-spin"></i> Consultando o CAD…</div>';
        try {
            const r = await fetch(BACKEND + '/cad/ocorrencias-por-endereco', {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(campos),
            });
            if (r.status === 404) { dest.innerHTML = '<div class="pm-cad-erro">Recurso disponível após atualizar o executável do Sistema P3.</div>'; return; }
            const j = await r.json();
            const ctx = window.__pmDetId ? 'det:' + window.__pmDetId : '';
            dest.innerHTML = j.ok ? renderOcorrenciasCad(j.ocorrencias, { scSession: j.scSession, scInit: j.scInit }, ctx) : `<div class="pm-cad-erro">${esc(j.erro || 'Falha na busca.')}</div>`;
        } catch (e) { dest.innerHTML = `<div class="pm-cad-erro">Atualizador local indisponível (${esc(e.message)}).</div>`; }
    }
    async function buscarPessoaNomeCad() {
        const dest = document.getElementById('pm-cad-res-nome');
        const nome = (document.getElementById('pm-cad-nome').value || '').trim();
        const vulgo = (document.getElementById('pm-cad-vulgo').value || '').trim();
        if (!nome && !vulgo) { dest.innerHTML = '<div class="pm-cad-erro">Informe nome ou vulgo.</div>'; return; }
        dest.innerHTML = '<div class="pm-cad-load"><i class="fa-solid fa-spinner fa-spin"></i> Consultando o CAD…</div>';
        try {
            const r = await fetch(BACKEND + '/cad/envolvidos-por-nome', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: nome, vulgo: vulgo }) });
            if (r.status === 404) { dest.innerHTML = '<div class="pm-cad-erro">Recurso disponível após atualizar o executável do Sistema P3.</div>'; return; }
            const j = await r.json();
            const ctx = window.__pmDetId ? 'det:' + window.__pmDetId : '';
            dest.innerHTML = j.ok ? renderEnvolvimentos(j.envolvimentos, ctx) : `<div class="pm-cad-erro">${esc(j.erro || 'Falha na busca.')}</div>`;
        } catch (e) { dest.innerHTML = `<div class="pm-cad-erro">Atualizador local indisponível (${esc(e.message)}).</div>`; }
    }

    // Painel do CAD em cada denúncia DETECTADA (tela de cadastro) — ids por índice.
    function painelCadLoteHtml(it, i) {
        const cidadeNome = (CIDADES.find(c => c.id === it.cidadeId) || {}).nome || '';
        const p = parseLocalTexto(it.resumo, cidadeNome);
        const nomeGuess = (it.reinc && it.reinc.alvos && it.reinc.alvos[0]) ? it.reinc.alvos[0].nome : '';
        return `<div class="pm-cad">
            <div class="pm-cad-tit"><i class="fa-solid fa-magnifying-glass-location"></i> Cruzar com o CAD
                <small>indício — endereço/nome podem vir incompletos</small></div>
            <div class="pm-cad-sec"><b>Ocorrências neste endereço</b>
                <div class="pm-cad-campos">
                    <input id="cadlogr-${i}" placeholder="Logradouro (contém)" value="${esc(p.logradouro)}">
                    <input id="cadbairro-${i}" placeholder="Bairro (opcional)">
                    <input id="cadcidade-${i}" placeholder="Cidade" value="${esc(cidadePadraoCad(cidadeNome))}">
                    <button class="p2-btn pri" data-cadend="${i}"><i class="fa-solid fa-location-dot"></i> Buscar endereço</button>
                </div>
                ${p.dica ? `<div class="pm-cad-dica">Da denúncia: ${esc(p.dica)}${cidadeNome ? ' · cidade: ' + esc(cidadeNome) : ''}</div>` : ''}
                <div id="cadrese-${i}" class="pm-cad-res"></div>
            </div>
            <div class="pm-cad-sec"><b>Indivíduo por nome / vulgo</b>
                <div class="pm-cad-campos">
                    <input id="cadnome-${i}" placeholder="Nome do indivíduo" value="${esc(nomeGuess)}">
                    <input id="cadvulgo-${i}" placeholder="Vulgo (alcunha)">
                    <button class="p2-btn" data-cadnome="${i}"><i class="fa-solid fa-user"></i> Buscar pessoa</button>
                </div>
                <div id="cadresn-${i}" class="pm-cad-res"></div>
            </div>
        </div>`;
    }
    async function buscarEnderecoLote(i) {
        const dest = document.getElementById('cadrese-' + i);
        const campos = {
            logradouro: (document.getElementById('cadlogr-' + i).value || '').trim(),
            bairro: (document.getElementById('cadbairro-' + i).value || '').trim(),
            cidade: (document.getElementById('cadcidade-' + i).value || '').trim(),
        };
        if (!campos.logradouro) { dest.innerHTML = '<div class="pm-cad-erro">Informe o logradouro.</div>'; return; }
        dest.innerHTML = '<div class="pm-cad-load"><i class="fa-solid fa-spinner fa-spin"></i> Consultando o CAD…</div>';
        try {
            const r = await fetch(BACKEND + '/cad/ocorrencias-por-endereco', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(campos) });
            if (r.status === 404) { dest.innerHTML = '<div class="pm-cad-erro">Recurso disponível após atualizar o executável do Sistema P3.</div>'; return; }
            const j = await r.json();
            dest.innerHTML = j.ok ? renderOcorrenciasCad(j.ocorrencias, { scSession: j.scSession, scInit: j.scInit }, 'lote:' + i) : `<div class="pm-cad-erro">${esc(j.erro || 'Falha na busca.')}</div>`;
        } catch (e) { dest.innerHTML = `<div class="pm-cad-erro">Atualizador local indisponível (${esc(e.message)}).</div>`; }
    }
    const _papelCls = p => { const t = normBusca(p || ''); if (/\bAUTOR\b|SUSPEITO|CONDUTOR/.test(t)) return 'autor'; if (/VITIMA/.test(t)) return 'vitima'; if (/TESTEMUNHA/.test(t)) return 'test'; return 'outro'; };
    function renderEnvolvimentos(lista, ctx) {
        if (!lista || !lista.length) return '<div class="pm-cad-vazio">Nenhuma ocorrência encontrada para esse nome/vulgo no CAD.</div>';
        const cab = `<div class="pm-cad-cont">${lista.length} ocorrência(s) · <i>clique na linha p/ detalhes</i></div>`;
        return cab + '<div class="pm-cad-lista">' + lista.map(d => {
            // Cada linha é uma PESSOA/ocorrência; o vínculo é da pessoa DAQUELA linha.
            // referência = CPF só dígitos (chave p/ casar na Ficha Alvo); sem CPF usa o nome.
            const cpfDig = String(d.cpf || '').replace(/\D/g, '');
            const vinc = { tipo: 'pessoa', referencia: cpfDig || (d.nome || ''), rotulo: d.nome || '', papel: d.papel || '', dados: { cpf: d.cpf, vulgo: d.vulgo, mae: d.mae, nascimento: d.dataNascimento, ocorrencia: d.numero } };
            return `<div class="pm-cad-item cliq-pessoa" data-json="${encodeURIComponent(JSON.stringify(d))}">
                <div class="pm-cad-item-top"><b>${esc(d.nome || '—')} <span class="pm-cad-papel ${_papelCls(d.papel)}">${esc(d.papel || '—')}</span></b><span>${esc(d.data || '')}</span></div>
                <div class="pm-cad-item-tip">Nº ${esc(d.numero || '—')} · ${esc(d.tipificacao || '')}</div>
                <div class="pm-cad-item-meta">${esc([d.cpf ? 'CPF ' + d.cpf : '', d.cidade, d.bairro].filter(Boolean).join(' · '))}</div>
                ${ctx ? `<div class="pm-cad-item-acoes"><button class="pm-cad-vinc" data-ctx="${esc(ctx)}" data-vinc="${encodeURIComponent(JSON.stringify(vinc))}">🔗 Vincular pessoa à denúncia</button></div>` : ''}
            </div>`;
        }).join('') + '</div>';
    }
    async function buscarNomeLote(i) {
        const dest = document.getElementById('cadresn-' + i);
        const nome = (document.getElementById('cadnome-' + i).value || '').trim();
        const vulgo = (document.getElementById('cadvulgo-' + i).value || '').trim();
        if (!nome && !vulgo) { dest.innerHTML = '<div class="pm-cad-erro">Informe nome ou vulgo.</div>'; return; }
        dest.innerHTML = '<div class="pm-cad-load"><i class="fa-solid fa-spinner fa-spin"></i> Consultando o CAD…</div>';
        try {
            const r = await fetch(BACKEND + '/cad/envolvidos-por-nome', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nome: nome, vulgo: vulgo }) });
            if (r.status === 404) { dest.innerHTML = '<div class="pm-cad-erro">Recurso disponível após atualizar o executável do Sistema P3.</div>'; return; }
            const j = await r.json();
            dest.innerHTML = j.ok ? renderEnvolvimentos(j.envolvimentos, 'lote:' + i) : `<div class="pm-cad-erro">${esc(j.erro || 'Falha na busca.')}</div>`;
        } catch (e) { dest.innerHTML = `<div class="pm-cad-erro">Atualizador local indisponível (${esc(e.message)}).</div>`; }
    }
    // Cruzamento AUTOMÁTICO ao detectar as denúncias — roda endereço + nome de
    // cada uma, em série (o CAD é serializado), com barra de progresso.
    async function cruzarTodasAutomatico() {
        const prog = document.getElementById('pm-cad-prog');
        const barra = document.getElementById('pm-cad-prog-i');
        const txt = document.getElementById('pm-cad-prog-t');
        if (!prog) return;
        const tarefas = [];
        ITENS.forEach((it, i) => {
            const logr = (document.getElementById('cadlogr-' + i) || {}).value || '';
            if (logr.trim()) tarefas.push({ tipo: 'end', i: i });
            const nome = (document.getElementById('cadnome-' + i) || {}).value || '';
            if (nome.trim()) tarefas.push({ tipo: 'nome', i: i });
        });
        if (!tarefas.length) { prog.style.display = 'none'; return; }
        prog.style.display = 'block';
        let feito = 0;
        for (const t of tarefas) {
            txt.textContent = `Cruzando com o CAD… (${feito + 1}/${tarefas.length})`;
            try { if (t.tipo === 'end') await buscarEnderecoLote(t.i); else await buscarNomeLote(t.i); } catch (e) { /* segue */ }
            feito++;
            if (barra) barra.style.width = Math.round(feito / tarefas.length * 100) + '%';
        }
        txt.textContent = `✓ Cruzamento concluído (${tarefas.length} consulta(s) ao CAD).`;
        setTimeout(() => { try { prog.style.display = 'none'; } catch (e) {} }, 3000);
    }

    // ── Detalhe da ocorrência ao CLICAR (campos + envolvidos com papéis),
    //    como na Consulta Integrada — vale p/ ocorrências do endereço e da pessoa.
    function garantirModalOcor() {
        let m = document.getElementById('pm-ocor-modal');
        if (m) return m;
        m = document.createElement('div');
        m.id = 'pm-ocor-modal'; m.className = 'pm-ocor-modal';
        m.innerHTML = `<div class="pm-ocor-caixa">
            <div class="pm-ocor-topo"><b id="pm-ocor-tit">Ocorrência</b><button class="p2-btn" id="pm-ocor-x">✕ Fechar</button></div>
            <div class="pm-ocor-body" id="pm-ocor-body"></div></div>`;
        document.body.appendChild(m);
        m.addEventListener('click', e => { if (e.target === m) m.classList.remove('aberto'); });
        m.querySelector('#pm-ocor-x').onclick = () => m.classList.remove('aberto');
        return m;
    }
    function renderDetalheOcor(det) {
        const campos = det.campos || {};
        const env = det.envolvidos || [];
        const linhasCampos = Object.keys(campos).filter(k => campos[k] && String(campos[k]).trim() && !/^(_|id)/i.test(k))
            .map(k => `<div class="pm-ocor-kv"><b>${esc(k)}</b><span>${esc(String(campos[k]))}</span></div>`).join('');
        const linhasEnv = env.length ? ('<div class="pm-ocor-sec">Envolvidos (' + env.length + ')</div><div class="pm-cad-lista">' + env.map(p => {
            const papel = p.Envolvimento || p.envolvimento || '';
            return `<div class="pm-cad-item"><div class="pm-cad-item-top"><b>${esc(p.Nome || p.nome || '—')} <span class="pm-cad-papel ${_papelCls(papel)}">${esc(papel || '—')}</span></b><span>${esc(p.CPF || p.cpf || '')}</span></div></div>`;
        }).join('') + '</div>') : '';
        const corpo = (linhasCampos ? '<div class="pm-ocor-sec">Ocorrência</div><div class="pm-ocor-grid">' + linhasCampos + '</div>' : '') + linhasEnv;
        return corpo || '<div class="pm-cad-vazio">Sem detalhes adicionais retornados pelo CAD.</div>';
    }
    // Ocorrência do ENDEREÇO → detalhe pelo HASH da busca (sem refazer busca).
    async function abrirDetalheOcorHash(boletim, hash, scs, sci) {
        const m = garantirModalOcor();
        document.getElementById('pm-ocor-tit').textContent = 'Ocorrência nº ' + (boletim || '');
        const body = document.getElementById('pm-ocor-body');
        body.innerHTML = '<div class="pm-cad-load"><i class="fa-solid fa-spinner fa-spin"></i> Abrindo detalhes…</div>';
        m.classList.add('aberto');
        if (!hash) { body.innerHTML = '<div class="pm-cad-vazio">Esta ocorrência não tem link de detalhe no CAD.</div>'; return; }
        try {
            const r = await fetch(BACKEND + '/cad/ocorrencia-detalhe-hash', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hash: hash, scSession: scs || '', scInit: sci || '' }) });
            if (r.status === 404) { body.innerHTML = '<div class="pm-cad-erro">Recurso disponível após atualizar o executável do Sistema P3.</div>'; return; }
            const j = await r.json();
            body.innerHTML = j.ok ? renderDetalheOcor(j) : `<div class="pm-cad-erro">${esc(j.erro || 'Não foi possível abrir o detalhe.')}</div>`;
        } catch (e) { body.innerHTML = `<div class="pm-cad-erro">Atualizador local indisponível (${esc(e.message)}).</div>`; }
    }
    // Ocorrência da PESSOA (grade Envolvidos) → expande os campos já carregados (sem fetch).
    function abrirDetalhePessoaInline(d) {
        const m = garantirModalOcor();
        document.getElementById('pm-ocor-tit').textContent = (d.nome || 'Envolvido') + (d.numero ? ' · Nº ' + d.numero : '');
        const campos = {
            'Papel': d.papel, 'CPF': d.cpf, 'Vulgo': d.vulgo, 'Mãe': d.mae,
            'Nascimento': d.dataNascimento, 'Idade': d.idade, 'Sexo': d.sexo, 'Óbito': d.obito,
            'RG': d.rg, 'Telefone': d.telefone, 'Situação': d.situacao,
            'Ocorrência (Nº)': d.numero, 'Data': d.data, 'Tipificação': d.tipificacao,
            'Cidade': d.cidade, 'Bairro': d.bairro, 'Logradouro': d.logradouro, 'Unidade': d.unidade,
        };
        const linhas = Object.keys(campos).filter(k => campos[k] && String(campos[k]).trim())
            .map(k => `<div class="pm-ocor-kv"><b>${esc(k)}</b><span>${esc(String(campos[k]))}</span></div>`).join('');
        document.getElementById('pm-ocor-body').innerHTML = '<div class="pm-ocor-sec">Envolvido na ocorrência</div><div class="pm-ocor-grid">' + (linhas || '<div class="pm-cad-vazio">Sem dados.</div>') + '</div>';
        m.classList.add('aberto');
    }
    // ── Vínculos: ocorrência/pessoa → denúncia. No CADASTRO (sem id ainda)
    //    fica pendente em ITENS[i].vinculos e é gravado ao salvar; no DETALHE
    //    da denúncia já salva, grava na hora no Supabase (tb_denuncia_vinculos).
    function _marcarVinc(btn, txt) { btn.disabled = true; btn.classList.add('on'); btn.textContent = '✓ ' + txt; }
    async function vincularItem(btn) {
        let vinc; try { vinc = JSON.parse(decodeURIComponent(btn.dataset.vinc || '')); } catch (x) { return; }
        const ctx = btn.dataset.ctx || ''; const sep = ctx.indexOf(':');
        const modo = ctx.slice(0, sep), ref = ctx.slice(sep + 1);
        if (!vinc.referencia) { alert('Sem referência (CPF/boletim) para vincular.'); return; }
        if (modo === 'lote') {
            const i = +ref; if (!ITENS[i]) return;
            ITENS[i].vinculos = ITENS[i].vinculos || [];
            if (!ITENS[i].vinculos.some(v => v.tipo === vinc.tipo && v.referencia === vinc.referencia)) ITENS[i].vinculos.push(vinc);
            _marcarVinc(btn, 'Vinculado · salva ao gravar');
        } else if (modo === 'det') {
            btn.disabled = true; const antigo = btn.textContent; btn.textContent = '⏳ Vinculando…';
            try {
                await sb.insert('tb_denuncia_vinculos', { denuncia_id: ref, tipo: vinc.tipo, referencia: vinc.referencia, rotulo: vinc.rotulo || '', papel: vinc.papel || null, dados: vinc.dados || {} });
                _marcarVinc(btn, 'Vinculado');
            } catch (e) { btn.disabled = false; btn.textContent = antigo; alert('Não foi possível vincular: ' + (e.message || e)); }
        }
    }

    // Mostra os vínculos já salvos de uma denúncia (no detalhe) + remover.
    function _vincRowHtml(v) {
        const dd = v.dados || {};
        const meta = v.tipo === 'ocorrencia'
            ? [dd.data, dd.tipificacao, dd.endereco, dd.situacao].filter(Boolean).join(' · ')
            : [v.papel, dd.cpf ? 'CPF ' + dd.cpf : '', dd.mae ? 'Mãe ' + dd.mae : ''].filter(Boolean).join(' · ');
        const ic = v.tipo === 'ocorrencia' ? '📄' : '👤';
        return `<div class="pm-cad-item"><div class="pm-cad-item-top"><b>${ic} ${esc(v.rotulo || '—')}</b>
            <button class="pm-det-desvinc" data-desvinc="${esc(v.id)}" title="Remover vínculo">✕</button></div>
            ${meta ? `<div class="pm-cad-item-meta">${esc(meta)}</div>` : ''}</div>`;
    }
    async function carregarVinculosDenuncia(id) {
        const box = document.getElementById('pm-det-vinc'); if (!box) return;
        box.innerHTML = '<div class="pm-cad-tit"><i class="fa-solid fa-link"></i> Vínculos</div><div class="pm-cad-load">carregando…</div>';
        try {
            const vs = await sb.get('tb_denuncia_vinculos', 'select=*&denuncia_id=eq.' + id + '&order=criado_em.desc');
            const pe = (vs || []).filter(v => v.tipo === 'pessoa'), oc = (vs || []).filter(v => v.tipo === 'ocorrencia');
            box.innerHTML = `<div class="pm-cad-tit"><i class="fa-solid fa-link"></i> Vínculos${vs && vs.length ? ' (' + vs.length + ')' : ''}</div>`
                + (!vs || !vs.length ? '<div class="pm-cad-vazio">Nada vinculado a esta denúncia ainda. Use "🔗 Vincular" nas buscas abaixo.</div>' : '')
                + (pe.length ? '<div class="pm-cad-sec"><b>Pessoas</b></div><div class="pm-cad-lista">' + pe.map(_vincRowHtml).join('') + '</div>' : '')
                + (oc.length ? '<div class="pm-cad-sec"><b>Ocorrências</b></div><div class="pm-cad-lista">' + oc.map(_vincRowHtml).join('') + '</div>' : '');
            box.querySelectorAll('[data-desvinc]').forEach(b => b.onclick = async () => {
                if (!confirm('Remover este vínculo?')) return;
                try { await sb.del('tb_denuncia_vinculos', 'id=eq.' + b.dataset.desvinc); carregarVinculosDenuncia(id); }
                catch (e) { alert('Não removeu: ' + (e.message || e)); }
            });
        } catch (e) { box.innerHTML = `<div class="pm-cad-erro">Não foi possível carregar os vínculos (${esc(e.message || e)}).</div>`; }
    }

    if (!window.__pmCadDetWired) {
        window.__pmCadDetWired = true;
        document.addEventListener('click', e => {
            if (!e.target.closest) return;
            const vb = e.target.closest('.pm-cad-vinc');
            if (vb) { e.stopPropagation(); vincularItem(vb); return; }
            const oc = e.target.closest('.pm-cad-item.cliq-ocor');
            if (oc) { abrirDetalheOcorHash(oc.dataset.bol, oc.dataset.hash, oc.dataset.scs, oc.dataset.sci); return; }
            const pe = e.target.closest('.pm-cad-item.cliq-pessoa[data-json]');
            if (pe) { try { abrirDetalhePessoaInline(JSON.parse(decodeURIComponent(pe.dataset.json))); } catch (x) {} }
        });
    }

    function abrirDetalhe(id) {
        const d = denPorId(id); if (!d) return;
        window.__pmDetId = id;  // contexto p/ vincular na denúncia já salva
        const st = statusInfo(d.status_operacional);
        const lin = (r, v, rich) => `<div class="pm-det-linha"><b>${esc(r)}</b><span class="${rich ? 'pm-rich' : ''}">${v || '—'}</span></div>`;
        document.getElementById('pm-det-tit').textContent = 'Denúncia nº ' + (d.numero || '');
        document.getElementById('pm-det-body').innerHTML =
            lin('Status', `<span class="p2-badge ${st.cls}">${esc(st.txt)}</span>`) +
            lin('Tipo', esc(d.tipo)) + lin('Cidade', esc(d.cidade ? d.cidade.nome : '')) +
            lin('Data / hora', esc([dataIsoBr(d.data_denuncia), (d.hora_denuncia || '').slice(0, 5)].filter(Boolean).join(' '))) +
            lin('Equipe', esc(d.equipe ? d.equipe.nome : 'Sem equipe')) +
            lin('Resumo / Local', sanitizeRich(d.resumo_breve), true) +
            lin('Histórico', sanitizeRich(d.narrativa), true) +
            '<div id="pm-det-vinc" class="pm-cad"></div>' +
            painelCadHtml(d);
        document.getElementById('pm-cad-btn-end').onclick = buscarOcorrenciasEnderecoCad;
        document.getElementById('pm-cad-btn-nome').onclick = buscarPessoaNomeCad;
        carregarVinculosDenuncia(id);
        document.getElementById('pm-det-acoes').innerHTML =
            (d.arquivo_path ? '<button class="p2-btn" id="pm-abrir-pdf">📄 Abrir PDF</button>' : '') +
            '<button class="p2-btn" id="pm-imprimir">🖨️ Imprimir disque</button>' +
            `<button class="p2-btn pri" id="pm-status">${/conclu/.test(String(d.status_operacional || '').toLowerCase()) ? '↩️ Reabrir' : '✓ Concluir'}</button>`;
        const pdfBtn = document.getElementById('pm-abrir-pdf'); if (pdfBtn) pdfBtn.onclick = () => abrirPdf(d);
        document.getElementById('pm-imprimir').onclick = () => imprimir(d);
        document.getElementById('pm-status').onclick = () => alternarStatus(d);
        abrir('pm-modal-det');
    }
    async function abrirPdf(d) { const url = await sb.signUrl('denuncias', d.arquivo_path, 600); if (url) window.open(url, '_blank'); else alert('Não foi possível gerar o link do PDF.'); }
    async function alternarStatus(d) {
        const concluido = /conclu/.test(String(d.status_operacional || '').toLowerCase());
        const novo = concluido ? 'pendente' : 'concluido';
        try {
            await sb.patch('tb_denuncias', 'id=eq.' + d.id, { status_operacional: novo });
            await sb.patch('tb_missoes', 'origem_tipo=eq.denuncia&origem_ref=eq.' + d.id, { status: novo === 'concluido' ? 'aguardando_revisao' : 'aberta', atualizado_em: new Date().toISOString() });
            fechar('pm-modal-det'); carregarDenuncias();
        } catch (e) { alert('Erro ao alterar status: ' + e.message); }
    }
    function imprimir(d) {
        const campo = (r, v) => v ? `<div class="pm-doc-campo"><b>${esc(r)}:</b><span>${esc(v)}</span></div>` : '';
        document.getElementById('pm-print').innerHTML = `
            <div class="pm-doc">
                <div class="pm-doc-cab"><img src="../img/brasao.png" alt="" onerror="this.style.display='none'">
                    <div class="tit"><h1>POLÍCIA MILITAR DE ALAGOAS — 10º BPM</h1><h2>Seção de Inteligência (P2) — Disque-Denúncia</h2></div></div>
                <h3>IDENTIFICAÇÃO DA DENÚNCIA</h3>
                ${campo('Número', d.numero)}${campo('Tipo', d.tipo)}${campo('Cidade', d.cidade ? d.cidade.nome : '')}
                ${campo('Data', dataIsoBr(d.data_denuncia))}${campo('Hora', (d.hora_denuncia || '').slice(0, 5))}
                ${campo('Equipe responsável', d.equipe ? d.equipe.nome : 'Não atribuída')}${campo('Status', statusInfo(d.status_operacional).txt)}
                <h3>RESUMO / LOCAL</h3><div class="pm-doc-texto pm-rich">${sanitizeRich(d.resumo_breve) || '—'}</div>
                <h3>HISTÓRICO</h3><div class="pm-doc-texto pm-rich">${sanitizeRich(d.narrativa) || '—'}</div>
                <div class="pm-doc-rodape">Documento gerado pelo Sistema P3 — Módulo P2 · ${new Date().toLocaleString('pt-BR')}</div>
            </div>`;
        setTimeout(() => window.print(), 50);
    }

    function msg(t, cls) { const el = document.getElementById('pm-msg'); el.className = 'pm-msg' + (cls ? ' ' + cls : ''); el.textContent = t; }

    layout(); carregar();
})();
