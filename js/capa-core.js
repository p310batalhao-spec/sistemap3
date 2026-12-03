// ====================================================================
// CAPA DE TCO — módulo compartilhado (PMAL e planilha TCO GERAL)
// ====================================================================
// Usado por js/capa-tco.js (lista do PMAL) e js/tco.js (planilha). Injeta
// o próprio modal + estilos + iframe de impressão, então qualquer página
// pode chamar `CapaTCO.gerar(opts)` sem precisar de markup especial.
//
// opts = {
//   numero, ano, cidade,
//   visaoPmalHtml,            // HTML da visão do PMAL (extração) — pode ''
//   obterVisaoCad: fn(num)->Promise<html>, // visão do CAD c/ imagens (impressão)
//   tipicidade,              // "Tipicidade Geral" da planilha (fallback)
//   localCustodia, oficio,   // prefill (coluna Local / SISDOC)
//   usuarioNome,             // prefill do Oficial Gestor
//   onSalvar: async fn(campos) // grava na planilha (upsert) — p/ "Salvar e assinar"
//   assinarSisdoc: async fn()  // (opcional) assinatura real no SISDOC
// }
// ====================================================================
(function () {
    'use strict';

    const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
        'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

    let OPTS = null;
    let CAD_VISAO = '';      // visão do CAD (impressão)
    let PMAL_VISAO = '';     // visão do PMAL (extração / fallback impressão)
    let montado = false;

    const $ = (id) => document.getElementById(id);
    function soDig(s) { return String(s || '').replace(/\D/g, ''); }

    function injetar() {
        if (montado) return;
        montado = true;
        const st = document.createElement('style');
        st.textContent = `
        #capacore-modal { display:none; position:fixed; inset:0; background:rgba(0,0,0,.55); z-index:9600; align-items:center; justify-content:center; padding:18px; font-family:'Inter',sans-serif; }
        #capacore-modal.on { display:flex; }
        .cc-box { background:var(--p3-surface,#fff); border-radius:12px; width:100%; max-width:780px; max-height:92vh; display:flex; flex-direction:column; overflow:hidden; box-shadow:0 16px 48px rgba(0,0,0,.4); }
        .cc-head { background:var(--p3-blue-700,#1a3d5d); color:#fff; padding:12px 16px; display:flex; align-items:center; gap:10px; font-weight:700; }
        .cc-head .x { margin-left:auto; background:none; border:none; color:rgba(255,255,255,.85); font-size:1.3rem; cursor:pointer; }
        .cc-body { overflow:auto; padding:16px; display:grid; grid-template-columns:1fr 1fr; gap:12px 14px; }
        .cc-f { display:flex; flex-direction:column; gap:4px; }
        .cc-f.full { grid-column:1 / -1; }
        .cc-f label { font-size:.68rem; font-weight:700; text-transform:uppercase; letter-spacing:.04em; color:var(--p3-text-muted,#667); }
        .cc-f input, .cc-f textarea { padding:8px 10px; border:1px solid var(--p3-border,#ccc); border-radius:7px; background:var(--p3-bg,#f7f7f8); color:var(--p3-text,#111); font:500 .85rem 'Inter',sans-serif; }
        .cc-f textarea { resize:vertical; min-height:44px; }
        .cc-f .hint { font-size:.66rem; color:var(--p3-text-muted,#667); }
        .cc-f .auto { color:var(--p3-success,#2f8f5b); font-weight:700; }
        .cc-radio { display:flex; gap:14px; align-items:center; padding:6px 0; font-size:.85rem; }
        .cc-plist { border:1px solid var(--p3-border,#ccc); border-radius:7px; margin-top:2px; max-height:150px; overflow:auto; background:var(--p3-surface,#fff); display:none; }
        .cc-plist.on { display:block; }
        .cc-pitem { padding:7px 10px; font-size:.78rem; cursor:pointer; border-bottom:1px solid var(--p3-border,#eee); }
        .cc-pitem:hover { background:var(--p3-blue-100,#e8f0fb); }
        .cc-acoes { display:flex; gap:8px; padding:10px 16px; border-top:1px solid var(--p3-border,#eee); flex-wrap:wrap; align-items:center; }
        .cc-btn { border:none; border-radius:8px; font:700 .8rem 'Inter',sans-serif; cursor:pointer; padding:9px 15px; }
        .cc-btn.primary { background:var(--p3-blue-700,#1a3d5d); color:#fff; }
        .cc-btn.ghost { background:var(--p3-bg,#eee); color:var(--p3-text,#111); border:1px solid var(--p3-border,#ccc); }
        .cc-msg { font-size:.76rem; color:var(--p3-text-muted,#667); }
        `;
        document.head.appendChild(st);

        const wrap = document.createElement('div');
        wrap.id = 'capacore-modal';
        wrap.innerHTML =
            '<div class="cc-box">'
            + '<div class="cc-head"><span>📄 Gerar capa — TCO Nº <span id="cc-num"></span></span><button type="button" class="x" id="cc-x">✕</button></div>'
            + '<div class="cc-body" id="cc-campos"></div>'
            + '<div class="cc-acoes">'
            + '  <button type="button" class="cc-btn primary" id="cc-assinar">✍️ Salvar e assinar</button>'
            + '  <button type="button" class="cc-btn ghost" id="cc-imprimir">🖨 Só gerar e imprimir</button>'
            + '  <span class="cc-msg" id="cc-msg"></span><span style="flex:1"></span>'
            + '  <button type="button" class="cc-btn ghost" id="cc-cancelar">Cancelar</button>'
            + '</div></div>';
        document.body.appendChild(wrap);

        const ifr = document.createElement('iframe');
        ifr.id = 'cc-print';
        ifr.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
        document.body.appendChild(ifr);

        wrap.addEventListener('click', e => { if (e.target === wrap) fechar(); });
        $('cc-x').onclick = fechar;
        $('cc-cancelar').onclick = fechar;
        $('cc-imprimir').onclick = () => imprimirDoc(montarDoc(false));
        $('cc-assinar').onclick = salvarEAssinar;
    }

    function fechar() { const m = $('capacore-modal'); if (m) m.classList.remove('on'); }

    // ── extração da visão (PMAL) ──────────────────────────────────
    function visaoToTexto(html) { const d = document.createElement('div'); d.innerHTML = html || ''; return (d.textContent || '').replace(/ /g, ' '); }
    function campoApos(texto, rotulo, ate) {
        const re = new RegExp(rotulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(.*?)\\s*(?:' + ate + ')', 'i');
        const m = texto.match(re); return m ? m[1].trim() : '';
    }
    function extrairDadosVisao(html) {
        const txt = visaoToTexto(html);
        const natureza = campoApos(txt, 'Fato Principal:', 'Lei:|Data/Hora|$');
        const lei = campoApos(txt, 'Lei:', 'Data/Hora|Logradouro|$');
        let autor = '', vitima = '';
        const blocos = txt.split(/Envolvido\s*-?\s*\d+\s*:/i).slice(1);
        blocos.forEach(function (b) {
            const mp = b.match(/\b(AUTOR(?:\s+DO\s+FATO)?|V[IÍ]TIMA|TESTEMUNHA|SUSPEIT[OA]|COMUNICANTE|CONDUTOR)\b/i);
            const papel = mp ? mp[1].toUpperCase() : '';
            const mn = b.match(/Nome:\s*(.*?)\s*(?:Data de Nasc|Nome Social|RG:|CPF:|$)/i);
            const nome = mn ? mn[1].trim() : '';
            if (!nome) return;
            if (papel.indexOf('AUTOR') === 0 && !autor) autor = nome;
            if ((papel.indexOf('VÍTIMA') === 0 || papel.indexOf('VITIMA') === 0) && !vitima) vitima = nome;
        });
        const temMaterial = /n[ºo]\s*s[ée]rie|marca:|modelo:|objeto[s]?\s+coletado|arma de fogo|arma branca|subst[âa]ncia|entorpecente/i.test(txt)
            && !/nenhum\s+(objeto|item|registro)|n[ãa]o\s+h[áa]\s+(objeto|arma|subst)/i.test(txt);
        return { natureza: natureza, lei: lei, autor: autor, vitima: vitima, temMaterial: temMaterial };
    }
    function dataPorExtenso(d) { d = d || new Date(); return d.getDate() + ' de ' + MESES[d.getMonth()] + ' de ' + d.getFullYear(); }

    // ── busca de pessoa (PMAL) ────────────────────────────────────
    function campoPessoa(idBase, label) {
        const w = document.createElement('div');
        w.className = 'cc-f full';
        w.innerHTML = '<label>' + label + '</label>'
            + '<input type="text" id="' + idBase + '-busca" placeholder="Digite nome, CPF ou matrícula e escolha na lista…">'
            + '<div class="cc-plist" id="' + idBase + '-lista"></div>'
            + '<div class="hint" id="' + idBase + '-sel"></div>'
            + '<input type="hidden" id="' + idBase + '-nome"><input type="hidden" id="' + idBase + '-posto"><input type="hidden" id="' + idBase + '-mat">';
        return w;
    }
    function ligarPessoa(idBase) {
        const inp = $(idBase + '-busca'), lista = $(idBase + '-lista'), sel = $(idBase + '-sel');
        let timer = null;
        function escolher(p) {
            const d = p.dados || {};
            $(idBase + '-nome').value = d.nome || p.label || '';
            $(idBase + '-posto').value = d.posto || '';
            $(idBase + '-mat').value = d.matricula || '';
            sel.innerHTML = '✅ <b>' + (d.posto || '') + ' ' + (d.nome || '') + '</b> — MAT. ' + (d.matricula || '');
            lista.classList.remove('on'); lista.innerHTML = '';
            inp.value = (d.posto || '') + ' ' + (d.nome || '');
        }
        inp.addEventListener('input', function () {
            const term = inp.value.trim(); clearTimeout(timer);
            if (term.length < 3 || !OPTS.buscaPessoa) { lista.classList.remove('on'); return; }
            timer = setTimeout(async function () {
                try {
                    const r = await OPTS.buscaPessoa(term);
                    const ps = (r && r.pessoas) || [];
                    lista.innerHTML = '';
                    ps.slice(0, 15).forEach(function (p) {
                        const it = document.createElement('div');
                        it.className = 'cc-pitem'; it.textContent = p.label;
                        it.onclick = () => escolher(p);
                        lista.appendChild(it);
                    });
                    lista.classList.toggle('on', ps.length > 0);
                } catch (e) { /* ignora */ }
            }, 350);
        });
        return { escolher: escolher };
    }

    function g(id) { return $(id) ? $(id).value : ''; }
    function valRadio(name) { const el = document.querySelector('input[name="' + name + '"]:checked'); return el ? el.value : 'NÃO'; }

    // ── abrir o formulário da capa ────────────────────────────────
    async function gerar(opts) {
        injetar();
        OPTS = opts || {};
        CAD_VISAO = ''; PMAL_VISAO = OPTS.visaoPmalHtml || '';
        const num = OPTS.numero || '';
        const ano = OPTS.ano || String(new Date().getFullYear());
        $('cc-num').textContent = num;
        $('cc-msg').textContent = '';
        $('capacore-modal').classList.add('on');

        const dv = extrairDadosVisao(PMAL_VISAO);
        const tip = OPTS.tipicidade || '';
        const cidade = OPTS.cidade || '';
        const comarca = (window.ComarcasAL ? ComarcasAL.resolver(cidade) : { comarca: '', orgao: '', endereco: '' });
        const artigo = (window.ArtigosTCO ? ArtigosTCO.sugerir(dv.natureza || tip, dv.lei) : '');
        const natureza = dv.natureza || tip;
        // ASSUNTO automático: "CAPA TCO Nº {num} - {tipificação} + {artigo}"
        const assunto = 'CAPA TCO Nº ' + num + (natureza ? ' - ' + natureza : '') + (artigo ? ' + ' + artigo : '');

        const cont = $('cc-campos');
        cont.innerHTML = '';
        function f(label, id, valor, o) {
            o = o || {};
            const d = document.createElement('div');
            d.className = 'cc-f' + (o.full ? ' full' : '');
            const campo = o.textarea ? ('<textarea id="' + id + '">' + (valor || '') + '</textarea>')
                : ('<input type="text" id="' + id + '" value="' + String(valor || '').replace(/"/g, '&quot;') + '">');
            d.innerHTML = '<label>' + label + (o.auto ? ' <span class="auto">• auto</span>' : '') + '</label>' + campo
                + (o.hint ? '<div class="hint">' + o.hint + '</div>' : '');
            cont.appendChild(d);
        }
        function radio(label, id, sim, auto) {
            const d = document.createElement('div');
            d.className = 'cc-f';
            d.innerHTML = '<label>' + label + (auto ? ' <span class="auto">• auto</span>' : '') + '</label>'
                + '<div class="cc-radio"><label><input type="radio" name="' + id + '" value="SIM"' + (sim ? ' checked' : '') + '> SIM</label>'
                + '<label><input type="radio" name="' + id + '" value="NÃO"' + (!sim ? ' checked' : '') + '> NÃO</label></div>';
            cont.appendChild(d);
        }

        f('Nº do Ofício', 'cc-oficio', OPTS.oficio || '', { hint: 'manual — vai p/ a coluna SISDOC' });
        f('Assunto (SISDOC)', 'cc-assunto', assunto, { full: true, auto: true, hint: 'CAPA TCO Nº + tipificação + artigo' });
        f('Cidade / Data', 'cc-cidadedata', (cidade ? cidade + '/AL, ' : '') + dataPorExtenso(new Date()), { full: true, hint: cidade ? '' : 'cidade não resolvida — complete' });
        f('TCO Nº', 'cc-tconum', num, { auto: true });
        f('Ano', 'cc-ano', ano, { auto: true });
        f('Autor do Fato', 'cc-autor', dv.autor, { auto: true, full: true, hint: dv.autor ? '' : 'automático a partir da visão' });
        f('Vítima', 'cc-vitima', dv.vitima, { auto: true, full: true });
        f('Natureza do Fato', 'cc-natureza', natureza, { auto: true, full: true });
        f('Artigo (tipificação)', 'cc-artigo', artigo, { auto: true, full: true, hint: 'identificado pela tipificação — edite se necessário' });
        f('Comarca', 'cc-comarca', comarca.comarca || '', { auto: true, hint: comarca.comarca ? '' : 'cidade não mapeada' });
        f('Destinatário (órgão/juízo)', 'cc-orgao', comarca.orgao || '', { auto: true });
        f('Endereço do destinatário', 'cc-endereco', comarca.endereco || '', { full: true });
        radio('Material Apreendido', 'cc-material', dv.temMaterial, true);
        radio('Acompanha Objeto', 'cc-objeto', dv.temMaterial, true);
        f('Local da Custódia', 'cc-custodia', OPTS.localCustodia || '', { full: true, textarea: true, hint: 'endereço, e-mail e telefone — vai p/ a coluna Local' });
        f('Responsável pela Custódia', 'cc-responsavel', '', { full: true, textarea: true });
        f('DA AUDIÊNCIA', 'cc-audiencia', 'Quando intimados pela secretaria do JEcrim', { full: true });
        f('Anexo(s)', 'cc-anexos', 'Boletim de Ocorrência', { full: true });
        cont.appendChild(campoPessoa('cc-comandante', 'Comandante da OPM (busca PMAL)'));
        cont.appendChild(campoPessoa('cc-oficial', 'Oficial Gestor do TCO (busca PMAL)'));
        ligarPessoa('cc-comandante');
        const ofc = ligarPessoa('cc-oficial');

        // prefill oficial = usuário logado
        if (OPTS.usuarioNome && OPTS.buscaPessoa) {
            try {
                const rp = await OPTS.buscaPessoa(OPTS.usuarioNome);
                if (rp && rp.pessoas && rp.pessoas.length === 1) ofc.escolher(rp.pessoas[0]);
            } catch (e) { /* opcional */ }
        }

        // visão do CAD (impressão, com imagens) em 2º plano
        const stDiv = document.createElement('div');
        stDiv.className = 'cc-f full';
        stDiv.innerHTML = '<div class="hint" id="cc-cadst">⏳ Buscando a visão TCO do CAD (com imagens)…</div>';
        cont.appendChild(stDiv);
        if (OPTS.obterVisaoCad) {
            OPTS.obterVisaoCad(num).then(function (html) {
                CAD_VISAO = html || '';
                const el = $('cc-cadst');
                if (el) el.innerHTML = CAD_VISAO
                    ? '✅ Visão TCO do CAD (com imagens) pronta — anexada após a capa.'
                    : '⚠️ Visão do CAD não encontrada. Será anexada a visão do PMAL (sem imagens).';
            });
        } else { const el = $('cc-cadst'); if (el) el.textContent = ''; }
    }

    // ── assinatura / documento ────────────────────────────────────
    function assinatura(nome, posto, mat, cargo) {
        const l1 = nome ? (nome + ' - ' + (posto ? posto + ' ' : '') + 'PM') : '__________________________';
        const l2 = cargo + (mat ? (' - MAT. ' + mat) : '');
        return '<div class="capa-assin"><div class="capa-assin-nome">' + l1 + '</div><div>' + l2 + '</div></div>';
    }
    function blocoSisdoc(nome, posto, mat, cargo) {
        if (!nome) return '<p style="font-size:10pt;color:#333">(assinatura pendente)</p>';
        const dt = new Date();
        return '<div class="sisdoc-assin"><div class="sisdoc-barra"></div>'
            + '<p><b>Documento assinado eletronicamente</b> por <b>' + (posto ? posto + ' PM ' : '') + nome + '</b>'
            + (mat ? ', MAT. ' + mat : '') + ', ' + cargo + ', em ' + dt.toLocaleDateString('pt-BR')
            + ' às ' + dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) + ', conforme horário oficial de Brasília.</p></div>';
    }

    function montarCapaHTML(assinado) {
        const oficio = g('cc-oficio'), assunto = g('cc-assunto'), cidadeData = g('cc-cidadedata'), num = g('cc-tconum'), ano = g('cc-ano');
        const autor = g('cc-autor'), vitima = g('cc-vitima'), natureza = g('cc-natureza'), artigo = g('cc-artigo');
        const orgao = g('cc-orgao'), endereco = g('cc-endereco');
        const material = valRadio('cc-material'), objeto = valRadio('cc-objeto');
        const custodia = g('cc-custodia'), responsavel = g('cc-responsavel');
        const audiencia = g('cc-audiencia'), anexos = g('cc-anexos');
        const cmdNome = g('cc-comandante-nome'), cmdPosto = g('cc-comandante-posto'), cmdMat = g('cc-comandante-mat');
        const ofcNome = g('cc-oficial-nome'), ofcPosto = g('cc-oficial-posto'), ofcMat = g('cc-oficial-mat');
        const objCheck = objeto === 'SIM' ? '( X ) SIM (&nbsp;&nbsp;) NÃO' : '(&nbsp;&nbsp;) SIM ( X ) NÃO';
        const objPag2 = objeto === 'SIM' ? '<b style="color:#c00;font-size:1.25em">SIM</b>' : 'NÃO';

        let html = ''
            + '<section class="capa-pagina">'
            + '  <div class="capa-cab"><div>SECRETARIA DE ESTADO DA SEGURANÇA PÚBLICA</div><div>POLÍCIA MILITAR DE ALAGOAS</div>'
            + '    <div>10º BATALHÃO DE POLÍCIA MILITAR</div><div>P3 do 10º BATALHÃO DE POLÍCIA MILITAR</div></div><hr class="capa-hr">'
            + '  <p>Ofício nº ' + (oficio || '____') + '/10º BPM</p>'
            + '  <p style="text-align:right">' + cidadeData + '</p>'
            + '  <p style="margin-top:16px">À Sua Excelência o Senhor</p><p>JUIZ DE DIREITO</p><p>' + orgao + '</p><p>' + endereco + '</p>'
            + '  <p style="margin-top:14px"><b>Assunto:</b> ' + (assunto || 'Remessa de Termo Circunstanciado de Ocorrência') + '</p>'
            + '  <p><b>Material Apreendido:</b> ' + material + '</p>'
            + '  <p style="margin-top:16px">MM. Juiz,</p>'
            + '  <p style="text-align:justify">Saudando-o com cordialidade e seguindo as diretrizes do Provimento nº 15, datado de 02/09/2019, emitido pela Corregedoria-Geral da Justiça do Estado de Alagoas, informo a Vossa Excelência que estou encaminhando por meio do portal e-SAJ, o Termo Circunstanciado de Ocorrência listado abaixo, o qual foi realizado por nossa unidade policial militar.</p>'
            + '  <table class="capa-tab"><thead><tr><th style="width:16%">ORDEM SEQUÊNCIA</th><th style="width:40%">AUTOR(A)</th><th style="width:22%">ARTIGO</th><th style="width:22%">ACOMPANHA OBJETO</th></tr></thead>'
            + '    <tbody><tr><td>01</td><td>TCO Nº ' + num + ' ' + autor + '</td><td>' + artigo + '</td><td>' + objCheck + '</td></tr></tbody></table>'
            + '  <p style="margin-top:34px">Respeitosamente,</p>'
            + assinatura(cmdNome, cmdPosto, cmdMat, 'Comandante da OPM')
            + (assinado ? blocoSisdoc(cmdNome, cmdPosto, cmdMat, 'Comandante da OPM') : '')
            + '</section>'
            + '<section class="capa-pagina">'
            + '  <p style="text-align:center;margin-bottom:18px"><b>TERMO CIRCUNSTANCIADO DE OCORRÊNCIA nº ' + num + '/' + ano + '</b></p>'
            + '  <p><b>OPM:</b> 10º BPM</p><p><b>Comarca:</b> ' + orgao + '</p><p><b>Autor do Fato:</b> ' + autor + '</p>'
            + '  <p><b>Vítima:</b> ' + vitima + '</p><p><b>Natureza do Fato:</b> ' + natureza + '</p>'
            + '  <p><b>DA AUDIÊNCIA:</b> ' + audiencia + '</p><p><b>Acompanha Objeto:</b> ' + objPag2 + '</p>'
            + '  <p><b>Local da Custódia:</b> ' + (custodia || '') + '</p><p><b>Responsável pelo Local da Custódia:</b> ' + (responsavel || '') + '</p>'
            + '  <p><b>Anexo(s):</b> ' + anexos + '</p>'
            + '  <p style="margin-top:34px">Respeitosamente,</p>'
            + assinatura(ofcNome, ofcPosto, ofcMat, 'Oficial Gestor do TCO')
            + (assinado ? blocoSisdoc(ofcNome, ofcPosto, ofcMat, 'Oficial Gestor do TCO') : '')
            + '</section>';

        if (assinado) {
            html += '<section class="capa-pagina">'
                + '  <div class="capa-cab"><div>SECRETARIA DE ESTADO DA SEGURANÇA PÚBLICA</div><div>POLÍCIA MILITAR DE ALAGOAS</div><div>10º BATALHÃO DE POLÍCIA MILITAR</div></div><hr class="capa-hr">'
                + '  <p style="text-align:center;margin:20px 0"><b>TERMO DE HOMOLOGAÇÃO</b></p>'
                + '  <p style="text-align:justify">Homologo o presente Termo Circunstanciado de Ocorrência nº ' + num + '/' + ano + ', lavrado por esta Organização Policial Militar, nos termos da legislação vigente, determinando a sua remessa ao Juízo competente.</p>'
                + '  <p style="text-align:right;margin-top:24px">' + cidadeData + '</p>'
                + '  <div style="margin-top:40px">' + assinatura(ofcNome, ofcPosto, ofcMat, 'Oficial Gestor do TCO') + '</div>'
                + blocoSisdoc(ofcNome, ofcPosto, ofcMat, 'Oficial Gestor do TCO')
                + '</section>';
        }
        return html;
    }

    function montarDoc(assinado) {
        const capa = montarCapaHTML(assinado);
        const visao = CAD_VISAO || PMAL_VISAO || '<p>(visão do TCO indisponível)</p>';
        const estilo = '<style>@page{size:A4;margin:16mm 18mm}'
            + 'body{font-family:"Times New Roman",Times,serif;font-size:12pt;color:#000;line-height:1.45}'
            + '.capa-pagina{page-break-after:always}'
            + '.capa-cab{text-align:center;font-weight:bold;font-size:11pt;line-height:1.25}.capa-cab div{margin:0}'
            + '.capa-hr{border:none;border-top:1px solid #000;margin:8px 0 14px}'
            + '.capa-tab{width:100%;border-collapse:collapse;margin:12px 0;font-size:11pt}'
            + '.capa-tab th{font-weight:bold;text-align:center;padding:4px 6px;vertical-align:bottom}'
            + '.capa-tab td{text-align:center;padding:6px 6px;vertical-align:top}'
            + '.capa-assin{text-align:center;margin-top:4px}.capa-assin-nome{font-weight:bold}'
            + '.sisdoc-assin{margin-top:26px;font-size:10pt;color:#222}.sisdoc-barra{border-top:1.5px solid #1a3d5d;width:100%;margin-bottom:4px}'
            + 'p{margin:7px 0}</style>';
        return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Capa TCO ' + (OPTS.numero || '') + '</title>' + estilo + '</head><body>'
            + capa + '<div style="page-break-before:always"></div>' + visao + '</body></html>';
    }

    function imprimirDoc(docHtml) {
        const ifr = $('cc-print');
        const blob = new Blob([docHtml], { type: 'text/html;charset=utf-8' });
        ifr.onload = () => { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) {} };
        ifr.src = URL.createObjectURL(blob);
    }

    // "Salvar e assinar": grava na planilha (callback) + (opcional) assina no
    // SISDOC + gera o documento assinado com a homologação.
    async function salvarEAssinar() {
        const btn = $('cc-assinar'); btn.disabled = true;
        $('cc-msg').textContent = 'Salvando…';
        const ofcNome = g('cc-oficial-nome'), ofcPosto = g('cc-oficial-posto');
        const operador = ofcNome ? ((ofcPosto ? ofcPosto + ' ' : '') + ofcNome) : '';
        const campos = {
            'Tipicidade Geral': g('cc-natureza'),
            'Material Apreendido': valRadio('cc-material'),
            'Local': g('cc-custodia'),
            'SISDOC': g('cc-oficio'),
            'OPERADOR CAPA': operador,
            'Data Envio': new Date().toLocaleDateString('pt-BR'),
        };
        try {
            if (OPTS.onSalvar) { await OPTS.onSalvar(campos); }
            $('cc-msg').textContent = '✅ Planilha atualizada.';
        } catch (e) {
            $('cc-msg').textContent = '⚠️ Erro ao salvar na planilha: ' + (e && e.message || e);
        }
        if (OPTS.assinarSisdoc) {
            try { $('cc-msg').textContent += ' Assinando no SISDOC…'; const r = await OPTS.assinarSisdoc(); $('cc-msg').textContent += (r && r.ok ? ' ✅ assinado.' : ' ⚠️ assinatura SISDOC indisponível.'); }
            catch (e) { $('cc-msg').textContent += ' ⚠️ SISDOC: ' + (e && e.message || e); }
        }
        imprimirDoc(montarDoc(true));
        btn.disabled = false;
    }

    window.CapaTCO = { gerar: gerar };
})();
