// ====================================================================
// Geração de Capa de TCO — lista TCOs do PMAL, visão TCO e (parte 2) capa.
// ====================================================================
// Exclusivo do 10º BPM (id-opm 17). Usa o atualizador local (exe) para
// falar com o PMAL (ver tools/atualizador-local/pmal.py + rotas /pmal/*).
(function () {
    'use strict';

    const OPM = '17'; // 10º BPM (fixo por enquanto)
    const BACKEND = 'http://127.0.0.1:5057';
    let TCOS = [];
    let CAPA_CAD_VISAO = ''; // visão TCO do CAD (COM imagens) para a impressão

    // Visão TCO do CAD (com imagens) pelo número do boletim:
    // consulta por número -> hashTco -> boletim-html modo=tco.
    async function obterVisaoCadTco(boletim) {
        const num = String(boletim || '').replace(/\D/g, '');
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
            const oc = ocs.find(o => String(o.numero || '').replace(/\D/g, '') === num) || ocs[0];
            const hasht = oc.hashTco || '';
            if (!hasht) return ''; // sem TCO no CAD (não tem visão TCO com imagens)
            const r2 = await fetch(BACKEND + '/cad/boletim-html', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ hash: hasht, modo: 'tco', scSession: j1.scSession || '', scInit: j1.scInit || '' })
            });
            if (!r2.ok) return '';
            const j2 = await r2.json();
            return (j2 && j2.ok !== false && j2.html) ? j2.html : '';
        } catch (e) { return ''; }
    }

    const $ = (id) => document.getElementById(id);

    function setMsg(txt, erro) {
        const el = $('ct-msg');
        if (!el) return;
        el.innerHTML = txt;
        el.classList.toggle('erro', !!erro);
    }
    function setStatus(txt) { const el = $('ct-status'); if (el) el.textContent = txt || ''; }

    async function localDisponivel() {
        try { return (typeof P3AtualizadorLocal !== 'undefined') && await P3AtualizadorLocal.disponivel(); }
        catch (e) { return false; }
    }

    // ── Lista de TCOs ──────────────────────────────────────────────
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
            // Multiusuário: garante que o backend está com ESTE usuário ativo.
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

    // ================================================================
    // GERAÇÃO DA CAPA (ofício de remessa + dados do TCO + visão)
    // ================================================================
    const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho',
        'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
    let CAPA_VISAO_HTML = '';   // visão do TCO em uso na capa
    let CAPA_T = null;          // TCO em uso

    function visaoToTexto(html) {
        const d = document.createElement('div'); d.innerHTML = html || '';
        return (d.textContent || '').replace(/ /g, ' ');
    }
    function campoApos(texto, rotulo, ate) {
        const re = new RegExp(rotulo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*(.*?)\\s*(?:' + ate + ')', 'i');
        const m = texto.match(re);
        return m ? m[1].trim() : '';
    }

    // Extrai do HTML da visão: natureza, lei, autor, vítima e material.
    function extrairDadosVisao(html) {
        const txt = visaoToTexto(html);
        const natureza = campoApos(txt, 'Fato Principal:', 'Lei:|Data/Hora|$');
        const lei = campoApos(txt, 'Lei:', 'Data/Hora|Logradouro|$');
        // envolvidos
        let autor = '', vitima = '';
        const blocos = txt.split(/Envolvido\s*-?\s*\d+\s*:/i).slice(1);
        blocos.forEach(function (b) {
            const mp = b.match(/\b(AUTOR(?:\s+DO\s+FATO)?|V[IÍ]TIMA|TESTEMUNHA|SUSPEIT[OA]|COMUNICANTE|CONDUTOR)\b/i);
            const papel = mp ? mp[1].toUpperCase() : '';
            const mn = b.match(/Nome:\s*(.*?)\s*(?:Data de Nasc|Nome Social|RG:|CPF:|$)/i);
            const nome = mn ? mn[1].trim() : '';
            if (!nome) return;
            if (papel.indexOf('AUTOR') === 0 && !autor) autor = nome;
            if (papel.indexOf('VÍTIMA') === 0 || papel.indexOf('VITIMA') === 0) { if (!vitima) vitima = nome; }
        });
        // material apreendido — seções 4 Armas / 6 Objetos / 7 Substâncias / 8 Animais
        const temMaterial = /n[ºo]\s*s[ée]rie|marca:|modelo:|objeto[s]?\s+coletado|arma de fogo|arma branca|subst[âa]ncia|entorpecente/i.test(txt)
            && !/nenhum\s+(objeto|item|registro)|n[ãa]o\s+h[áa]\s+(objeto|arma|subst)/i.test(txt);
        return { natureza: natureza, lei: lei, autor: autor, vitima: vitima, temMaterial: temMaterial };
    }

    function dataPorExtenso(d) {
        d = d || new Date();
        return d.getDate() + ' de ' + MESES[d.getMonth()] + ' de ' + d.getFullYear();
    }
    function anoDoTco(t) {
        const m = (t.data || '').match(/\d{2}\/\d{2}\/(\d{2,4})/);
        if (m) { let a = m[1]; return a.length === 2 ? ('20' + a) : a; }
        return String(new Date().getFullYear());
    }

    // ── campo de busca de pessoa no PMAL (comandante / oficial) ──────
    function montarCampoPessoa(idBase, label, valorInicial) {
        const wrap = document.createElement('div');
        wrap.className = 'ct-f full';
        wrap.innerHTML = '<label>' + label + '</label>'
            + '<input type="text" id="' + idBase + '-busca" placeholder="Digite nome, CPF ou matrícula e escolha na lista...">'
            + '<div class="ct-pessoa-lista" id="' + idBase + '-lista"></div>'
            + '<div class="hint" id="' + idBase + '-sel"></div>'
            + '<input type="hidden" id="' + idBase + '-nome"><input type="hidden" id="' + idBase + '-posto"><input type="hidden" id="' + idBase + '-mat">';
        return wrap;
    }
    function ligarCampoPessoa(idBase) {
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
            const term = inp.value.trim();
            clearTimeout(timer);
            if (term.length < 3) { lista.classList.remove('on'); return; }
            timer = setTimeout(async function () {
                try {
                    const r = await P3AtualizadorLocal.pmalBuscaPessoa(term);
                    const ps = (r && r.pessoas) || [];
                    lista.innerHTML = '';
                    ps.slice(0, 15).forEach(function (p) {
                        const it = document.createElement('div');
                        it.className = 'ct-pessoa-item'; it.textContent = p.label;
                        it.onclick = () => escolher(p);
                        lista.appendChild(it);
                    });
                    lista.classList.toggle('on', ps.length > 0);
                } catch (e) { /* ignora */ }
            }, 350);
        });
        return { escolher: escolher };
    }

    async function gerarCapa(t) {
        CAPA_T = t;
        $('ct-capa-num').textContent = t.numero || t.id;
        const cont = $('ct-capa-campos');
        cont.innerHTML = '<div class="ct-f full">Carregando dados do TCO…</div>';
        $('ct-capa-modal').classList.add('aberto');

        // garante a visão carregada (reusa a do modal se for o mesmo TCO)
        if (!CAPA_VISAO_HTML || TCO_ATUAL !== t) {
            try {
                const rv = await P3AtualizadorLocal.pmalTcoVisao(t.id, OPM);
                CAPA_VISAO_HTML = (rv && rv.ok !== false && rv.html) ? rv.html : '';
            } catch (e) { CAPA_VISAO_HTML = ''; }
        }
        const dv = extrairDadosVisao(CAPA_VISAO_HTML);
        const comarcaInfo = (window.ComarcasAL ? ComarcasAL.resolver(t.cidade) : { comarca: '', orgao: '', endereco: '' });
        const artigoSugerido = (window.ArtigosTCO ? ArtigosTCO.sugerir(dv.natureza, dv.lei) : '');

        // monta o formulário
        cont.innerHTML = '';
        function f(label, id, valor, opts) {
            opts = opts || {};
            const d = document.createElement('div');
            d.className = 'ct-f' + (opts.full ? ' full' : '');
            const campo = opts.textarea ? ('<textarea id="' + id + '">' + (valor || '') + '</textarea>')
                : ('<input type="text" id="' + id + '" value="' + String(valor || '').replace(/"/g, '&quot;') + '">');
            d.innerHTML = '<label>' + label + (opts.auto ? ' <span class="auto">• auto</span>' : '') + '</label>' + campo
                + (opts.hint ? '<div class="hint">' + opts.hint + '</div>' : '');
            cont.appendChild(d);
            return d;
        }
        function radioSimNao(label, id, valorSim, auto) {
            const d = document.createElement('div');
            d.className = 'ct-f';
            d.innerHTML = '<label>' + label + (auto ? ' <span class="auto">• auto</span>' : '') + '</label>'
                + '<div class="ct-radio">'
                + '<label><input type="radio" name="' + id + '" value="SIM"' + (valorSim ? ' checked' : '') + '> SIM</label>'
                + '<label><input type="radio" name="' + id + '" value="NÃO"' + (!valorSim ? ' checked' : '') + '> NÃO</label>'
                + '</div>';
            cont.appendChild(d);
        }

        f('Nº do Ofício', 'cp-oficio', '', { hint: 'preenchimento manual' });
        f('Cidade / Data', 'cp-cidadedata', 'Palmeira dos Índios/AL, ' + dataPorExtenso(new Date()), { full: true });
        f('TCO Nº', 'cp-num', t.numero || t.id, { auto: true });
        f('Ano', 'cp-ano', anoDoTco(t), { auto: true });
        f('Autor do Fato', 'cp-autor', dv.autor, { auto: true, full: true });
        f('Vítima', 'cp-vitima', dv.vitima, { auto: true, full: true, hint: 'automático se houver na visão' });
        f('Natureza do Fato', 'cp-natureza', dv.natureza, { auto: true, full: true });
        f('Artigo (tipificação)', 'cp-artigo', artigoSugerido, { auto: true, full: true, hint: 'identificado pela tipificação — edite se necessário' });
        f('Comarca', 'cp-comarca', comarcaInfo.comarca || '', { auto: true, hint: comarcaInfo.comarca ? '' : 'cidade não mapeada — informe a comarca' });
        f('Destinatário (órgão/juízo)', 'cp-orgao', comarcaInfo.orgao || '', { auto: true });
        f('Endereço do destinatário', 'cp-endereco', comarcaInfo.endereco || '', { full: true, hint: 'automático quando conhecido — edite/complete' });
        radioSimNao('Material Apreendido', 'cp-material', dv.temMaterial, true);
        radioSimNao('Acompanha Objeto', 'cp-objeto', dv.temMaterial, true);
        f('Local da Custódia', 'cp-custodia', '', { full: true, textarea: true, hint: 'endereço, e-mail e telefone (manual)' });
        f('Responsável pela Custódia', 'cp-responsavel', '', { full: true, textarea: true, hint: 'nome, telefone e e-mail (manual)' });
        f('DA AUDIÊNCIA', 'cp-audiencia', 'Quando intimados pela secretaria do JEcrim', { full: true });
        f('Anexo(s)', 'cp-anexos', 'Boletim de Ocorrência', { full: true });
        cont.appendChild(montarCampoPessoa('cp-comandante', 'Comandante da OPM (busca PMAL)'));
        cont.appendChild(montarCampoPessoa('cp-oficial', 'Oficial Gestor do TCO (busca PMAL)'));
        ligarCampoPessoa('cp-comandante');
        const ofc = ligarCampoPessoa('cp-oficial');

        // prefill do oficial gestor = usuário logado (busca pelo nome)
        try {
            const sessao = window.P3 && window.P3.getSession ? window.P3.getSession() : null;
            const nomeUser = sessao && (sessao.nome || sessao.nomeGuerra);
            if (nomeUser) {
                const rp = await P3AtualizadorLocal.pmalBuscaPessoa(nomeUser);
                if (rp && rp.pessoas && rp.pessoas.length === 1) ofc.escolher(rp.pessoas[0]);
            }
        } catch (e) { /* opcional */ }

        // Visão TCO do CAD (com imagens) para a impressão — em segundo plano.
        CAPA_CAD_VISAO = '';
        const stDiv = document.createElement('div');
        stDiv.className = 'ct-f full'; stDiv.innerHTML = '<div class="hint" id="cp-cadvisao-st">⏳ Buscando a visão TCO do CAD (com imagens) para anexar na impressão…</div>';
        cont.appendChild(stDiv);
        obterVisaoCadTco(t.numero || t.id).then(function (html) {
            CAPA_CAD_VISAO = html || '';
            const el = $('cp-cadvisao-st');
            if (el) el.innerHTML = CAPA_CAD_VISAO
                ? '✅ Visão TCO do CAD (com imagens) pronta — será anexada após a capa.'
                : '⚠️ Não encontrei a visão TCO no CAD (com imagens). Será anexada a visão do PMAL (sem imagens). Verifique o acesso ao CAD.';
        });
    }

    function valRadio(name) {
        const el = document.querySelector('input[name="' + name + '"]:checked');
        return el ? el.value : 'NÃO';
    }

    function assinatura(nome, posto, quadro, mat, cargo, placeholder) {
        const linha1 = nome
            ? (nome + ' - ' + (posto ? posto + ' ' : '') + (quadro ? quadro + ' ' : '') + 'PM')
            : (placeholder || '__________________________');
        const linha2 = cargo + (mat ? (' - MAT. ' + mat) : '');
        return '<div class="capa-assin"><div class="capa-assin-nome">' + linha1 + '</div><div>' + linha2 + '</div></div>';
    }

    // Monta o HTML da CAPA (ofício pág.1 + dados pág.2) idêntico ao modelo.
    function montarCapaHTML() {
        const g = (id) => ($(id) ? $(id).value : '');
        const oficio = g('cp-oficio'), cidadeData = g('cp-cidadedata'), num = g('cp-num'), ano = g('cp-ano');
        const autor = g('cp-autor'), vitima = g('cp-vitima'), natureza = g('cp-natureza'), artigo = g('cp-artigo');
        const orgao = g('cp-orgao'), endereco = g('cp-endereco');
        const material = valRadio('cp-material'), objeto = valRadio('cp-objeto');
        const custodia = g('cp-custodia'), responsavel = g('cp-responsavel');
        const audiencia = g('cp-audiencia'), anexos = g('cp-anexos');
        const cmdNome = g('cp-comandante-nome'), cmdPosto = g('cp-comandante-posto'), cmdMat = g('cp-comandante-mat');
        const ofcNome = g('cp-oficial-nome'), ofcPosto = g('cp-oficial-posto'), ofcMat = g('cp-oficial-mat');
        // Acompanha objeto: tabela = "( X ) SIM ( ) NÃO"; pág.2 = SIM vermelho/destaque.
        const objCheck = objeto === 'SIM' ? '( X ) SIM (&nbsp;&nbsp;) NÃO' : '(&nbsp;&nbsp;) SIM ( X ) NÃO';
        const objPag2 = objeto === 'SIM' ? '<b style="color:#c00;font-size:1.25em">SIM</b>' : 'NÃO';

        return ''
            + '<section class="capa-pagina">'
            + '  <div class="capa-cab">'
            + '    <div>SECRETARIA DE ESTADO DA SEGURANÇA PÚBLICA</div>'
            + '    <div>POLÍCIA MILITAR DE ALAGOAS</div>'
            + '    <div>10º BATALHÃO DE POLÍCIA MILITAR</div>'
            + '    <div>P3 do 10º BATALHÃO DE POLÍCIA MILITAR</div>'
            + '  </div><hr class="capa-hr">'
            + '  <p>Ofício nº ' + (oficio || '____') + '/10º BPM</p>'
            + '  <p style="text-align:right">' + cidadeData + '</p>'
            + '  <p style="margin-top:16px">À Sua Excelência o Senhor</p>'
            + '  <p>JUIZ DE DIREITO</p>'
            + '  <p>' + orgao + '</p>'
            + '  <p>' + endereco + '</p>'
            + '  <p style="margin-top:14px"><b>Assunto:</b> Remessa de Termo Circunstanciado de Ocorrência</p>'
            + '  <p><b>Material Apreendido:</b> ' + material + '</p>'
            + '  <p style="margin-top:16px">MM. Juiz,</p>'
            + '  <p style="text-align:justify">Saudando-o com cordialidade e seguindo as diretrizes do Provimento nº 15, datado de 02/09/2019, emitido pela Corregedoria-Geral da Justiça do Estado de Alagoas, informo a Vossa Excelência que estou encaminhando por meio do portal e-SAJ, o Termo Circunstanciado de Ocorrência listado abaixo, o qual foi realizado por nossa unidade policial militar.</p>'
            + '  <table class="capa-tab"><thead><tr><th style="width:16%">ORDEM SEQUÊNCIA</th><th style="width:40%">AUTOR(A)</th><th style="width:22%">ARTIGO</th><th style="width:22%">ACOMPANHA OBJETO</th></tr></thead>'
            + '    <tbody><tr><td>01</td><td>TCO Nº ' + num + ' ' + autor + '</td><td>' + artigo + '</td><td>' + objCheck + '</td></tr></tbody></table>'
            + '  <p style="margin-top:34px">Respeitosamente,</p>'
            + assinatura(cmdNome, cmdPosto, '', cmdMat, 'Comandante da OPM')
            + '</section>'
            + '<section class="capa-pagina">'
            + '  <p style="text-align:center;margin-bottom:18px"><b>TERMO CIRCUNSTANCIADO DE OCORRÊNCIA nº ' + num + '/' + ano + '</b></p>'
            + '  <p><b>OPM:</b> 10º BPM</p>'
            + '  <p><b>Comarca:</b> ' + orgao + '</p>'
            + '  <p><b>Autor do Fato:</b> ' + autor + '</p>'
            + '  <p><b>Vítima:</b> ' + vitima + '</p>'
            + '  <p><b>Natureza do Fato:</b> ' + natureza + '</p>'
            + '  <p><b>DA AUDIÊNCIA:</b> ' + audiencia + '</p>'
            + '  <p><b>Acompanha Objeto:</b> ' + objPag2 + '</p>'
            + '  <p><b>Local da Custódia:</b> ' + (custodia || '') + '</p>'
            + '  <p><b>Responsável pelo Local da Custódia:</b> ' + (responsavel || '') + '</p>'
            + '  <p><b>Anexo(s):</b> ' + anexos + '</p>'
            + '  <p style="margin-top:34px">Respeitosamente,</p>'
            + assinatura(ofcNome, ofcPosto, '', ofcMat, 'Oficial Gestor do TCO')
            + '</section>';
    }

    function imprimirCapa() {
        const capa = montarCapaHTML();
        const visao = CAPA_CAD_VISAO || CAPA_VISAO_HTML || '<p>(visão do TCO indisponível)</p>';
        const estilo = '<style>'
            + '@page{size:A4;margin:16mm 18mm}'
            + 'body{font-family:"Times New Roman",Times,serif;font-size:12pt;color:#000;line-height:1.45}'
            + '.capa-pagina{page-break-after:always}'
            + '.capa-cab{text-align:center;font-weight:bold;font-size:11pt;line-height:1.25}'
            + '.capa-cab div{margin:0}'
            + '.capa-hr{border:none;border-top:1px solid #000;margin:8px 0 14px}'
            + '.capa-tab{width:100%;border-collapse:collapse;margin:12px 0;font-size:11pt}'
            + '.capa-tab th{font-weight:bold;text-align:center;padding:4px 6px;vertical-align:bottom}'
            + '.capa-tab td{text-align:center;padding:6px 6px;vertical-align:top}'
            + '.capa-assin{text-align:center;margin-top:4px}'
            + '.capa-assin-nome{font-weight:bold}'
            + 'p{margin:7px 0}'
            + '</style>';
        const doc = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Capa TCO ' + (CAPA_T ? (CAPA_T.numero || CAPA_T.id) : '') + '</title>' + estilo + '</head><body>'
            + capa
            + '<div style="page-break-before:always"></div>'
            + visao
            + '</body></html>';
        const ifr = $('ct-print-frame');
        const blob = new Blob([doc], { type: 'text/html;charset=utf-8' });
        ifr.onload = () => { try { ifr.contentWindow.focus(); ifr.contentWindow.print(); } catch (e) {} };
        ifr.src = URL.createObjectURL(blob);
    }

    function fecharCapa() { $('ct-capa-modal').classList.remove('aberto'); }

    // ── Inicialização ──────────────────────────────────────────────
    document.addEventListener('DOMContentLoaded', function () {
        // Exclusivo do 10º BPM.
        const sessao = (window.P3 && window.P3.getSession) ? window.P3.getSession() : null;
        if (!sessao || sessao.unidadeId !== '10bpm') {
            setMsg('Esta página é exclusiva do 10º BPM.', true);
            const bar = document.querySelector('.ct-bar'); if (bar) bar.style.display = 'none';
            return;
        }

        $('ct-btn-config').onclick = function () { window.location.href = 'meu-perfil.html'; };
        $('ct-btn-atualizar').onclick = carregarTcos;
        $('ct-filtro').addEventListener('input', aplicarFiltro);
        $('ct-modal-fechar').onclick = fecharModal;
        $('ct-modal').addEventListener('click', (e) => { if (e.target === $('ct-modal')) fecharModal(); });
        $('ct-modal-imprimir').onclick = imprimirVisao;
        $('ct-modal-gerar').onclick = () => { if (TCO_ATUAL) { fecharModal(); gerarCapa(TCO_ATUAL); } };

        // modal da capa
        $('ct-capa-fechar').onclick = fecharCapa;
        $('ct-capa-cancelar').onclick = fecharCapa;
        $('ct-capa-modal').addEventListener('click', (e) => { if (e.target === $('ct-capa-modal')) fecharCapa(); });
        $('ct-capa-imprimir').onclick = imprimirCapa;

        // Carrega automaticamente se o PMAL já estiver configurado.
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
