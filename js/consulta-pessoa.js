// ====================================================================
// Sistema P3 — Consulta Integrada de Pessoas (page/consulta-pessoa.html)
// ====================================================================
// Fala só com o servidor Python local (tools/atualizador-local/), rotas
// /pessoa/consultar e /pessoa/ocorrencia-detalhe (ver
// js/core/atualizador-local.js:consultarPessoa/ocorrenciaDetalhe) — sem
// fallback via Apps Script (essas fontes — CAD PPE/PC/SISPOL/BNMP/IDNET,
// TJAL — nunca existiram lá).
//
// Recurso sensível — só nível P2/ADMIN, mesmo critério de
// page/busca-facial-campo.html (ver requireP2OuAdmin abaixo). O
// servidor Python também recusa (503) se não estiver rodando dentro do
// app desktop com esse nível — aqui é só a 1ª camada (nunca confiar só
// no frontend, ver app.py:_autorizado).
//
// SIMPLIFICAÇÃO MANTIDA — mãe/pai em "Vínculos" (via CAD) aparecem como
// texto, não clicáveis: o CAD não devolve o CPF da mãe/pai, só o nome.
// (29/08/2026 — a busca por NOME/MÃE/PAI em si já existe agora, ver
// modo "nome" abaixo/buscarPorNome — o que falta é achar o CPF exato
// de quem aparece só como texto dentro de uma ocorrência/vínculo já
// carregado, não a busca autônoma por nome, que já funciona.)

(function () {
    'use strict';

    let ULTIMO_RESULTADO = null;

    // Abas de consulta "estilo navegador" (29/08/2026, pedido explícito:
    // "quando faço uma consulta muito próxima da outra... quero que crie
    // uma nova aba... com a primeira pesquisa ainda visível enquanto a
    // segunda carrega, quando a segunda carregar ficará nessa segunda
    // aba, caso eu clique em outro vínculo clicável, abre outra aba").
    // Cada item: {id, cpfLimpo, titulo, resultado, carregando, erro,
    // progresso:{etapa,concluidas,total}} — ver criarAbaConsulta/
    // executarConsultaEmAba/renderizarConsultaAtiva abaixo.
    let ABAS_CONSULTA = [];
    let ABA_CONSULTA_ATIVA_ID = null;
    let PROX_ABA_CONSULTA_ID = 1;

    function esc(s) {
        return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    }

    function limparCpf(v) {
        return String(v || '').replace(/\D/g, '');
    }

    function formatarCpf(cpfLimpo) {
        if (!cpfLimpo || cpfLimpo.length !== 11) return cpfLimpo || '—';
        return cpfLimpo.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    }

    // ────────────────────────────────────────────────────────────────
    // GATE — P2/ADMIN (mesmo critério de page/busca-facial-campo.html)
    // ────────────────────────────────────────────────────────────────
    function requireP2OuAdmin() {
        const sessao = P3.requireAuth();
        if (!sessao) return null;
        if (sessao.nivel !== 'p2' && sessao.nivel !== 'admin') {
            alert('Este recurso está disponível apenas para usuários com nível P2 ou ADMIN.');
            location.href = '../index.html';
            return null;
        }
        return sessao;
    }

    // ────────────────────────────────────────────────────────────────
    // ABAS DE CONSULTA — cada consulta (CPF) vira uma aba independente,
    // igual a abas de navegador. A busca da barra principal ATIVA a aba
    // na hora (é uma ação direta do usuário); clique em vínculo/rede
    // (P3ConsultaPessoaAbrirCpf) cria a aba EM SEGUNDO PLANO — a aba
    // atual continua visível/intacta enquanto a nova carrega — e só
    // troca o foco pra ela quando terminar de carregar.
    // ────────────────────────────────────────────────────────────────
    function abaConsultaAtiva() {
        return ABAS_CONSULTA.find(a => a.id === ABA_CONSULTA_ATIVA_ID) || null;
    }

    function criarAbaConsulta(cpfLimpo) {
        const aba = {
            id: PROX_ABA_CONSULTA_ID++, tipo: 'cpf', cpfLimpo, titulo: formatarCpf(cpfLimpo),
            resultado: null, carregando: true, erro: null,
            progresso: { etapa: 'Iniciando...', concluidas: 0, total: 0 },
        };
        ABAS_CONSULTA.push(aba);
        return aba;
    }

    // Abas das OUTRAS buscas (24/10/2026, pedido explícito: "em qualquer
    // consulta feita abra o sistema de abas como as várias consultas
    // feitas pelo CPF") — tipo 'nome' | 'veiculo' | 'cnpj', conteúdo
    // desenhado em #cip-aba-generica (ver renderizarAbaGenerica). `chave`
    // evita abrir 2 abas pra mesma busca.
    function criarAbaOutra(tipo, chave, titulo) {
        const aba = { id: PROX_ABA_CONSULTA_ID++, tipo, chave, titulo, carregando: true, erro: null };
        ABAS_CONSULTA.push(aba);
        return aba;
    }

    function ativarAbaConsulta(id) {
        ABA_CONSULTA_ATIVA_ID = id;
        const aba = abaConsultaAtiva();
        if (aba && aba.tipo === 'cpf') document.getElementById('cip-input-cpf').value = formatarCpf(aba.cpfLimpo);
        renderAbasConsulta();
        renderizarConsultaAtiva();
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function fecharAbaConsulta(id) {
        const idx = ABAS_CONSULTA.findIndex(a => a.id === id);
        if (idx === -1) return;
        ABAS_CONSULTA.splice(idx, 1);
        if (ABA_CONSULTA_ATIVA_ID === id) {
            const proxima = ABAS_CONSULTA[idx] || ABAS_CONSULTA[idx - 1] || null;
            ABA_CONSULTA_ATIVA_ID = proxima ? proxima.id : null;
            const inputCpf = document.getElementById('cip-input-cpf');
            inputCpf.value = proxima && proxima.tipo === 'cpf' ? formatarCpf(proxima.cpfLimpo) : '';
        }
        renderAbasConsulta();
        renderizarConsultaAtiva();
    }

    function renderAbasConsulta() {
        const cont = document.getElementById('cip-abas-consulta');
        if (!cont) return;
        if (!ABAS_CONSULTA.length) { cont.style.display = 'none'; cont.innerHTML = ''; return; }
        cont.style.display = 'flex';
        cont.innerHTML = ABAS_CONSULTA.map(a => {
            const ativa = a.id === ABA_CONSULTA_ATIVA_ID;
            const statusIcone = a.carregando ? '<span class="cip-aba-consulta-spinner" title="Carregando..."></span>'
                : (a.erro ? '<span title="Falhou">⚠️</span>' : '');
            const dica = a.tipo === 'cpf' ? `${a.titulo} — ${formatarCpf(a.cpfLimpo)}` : (a.criterios || a.titulo);
            return `<div class="cip-aba-consulta-btn${ativa ? ' ativa' : ''}" data-id="${a.id}" title="${esc(dica)}">
                ${statusIcone}<span class="cip-aba-consulta-titulo">${esc(a.titulo)}</span>
                <button type="button" class="cip-aba-consulta-fechar" data-fechar-id="${a.id}" title="Fechar aba">✕</button>
            </div>`;
        }).join('');
        cont.querySelectorAll('.cip-aba-consulta-btn').forEach(el => {
            el.addEventListener('click', (e) => {
                if (e.target.closest('.cip-aba-consulta-fechar')) return;
                ativarAbaConsulta(Number(el.dataset.id));
            });
        });
        cont.querySelectorAll('.cip-aba-consulta-fechar').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                fecharAbaConsulta(Number(btn.dataset.fecharId));
            });
        });
    }

    // Roda a consulta de verdade pra 1 aba — atualiza só o estado DELA;
    // só mexe no DOM da consulta (progresso/cabeçalho/painéis) se essa
    // aba ainda for a ativa no momento do evento (senão outra aba que o
    // usuário esteja olhando "piscaria" com dado de uma consulta alheia).
    async function executarConsultaEmAba(aba, ativarAoTerminar) {
        // PRÉ-CHECAGEM (ideia do usuário): antes do CAD, verifica se o token do
        // enriquecimento está válido; se não, abre o webview pra reautenticar
        // AGORA. Assim NENHUMA janela abre durante/depois do CAD (era uma janela
        // de reautenticação presa que travava o progresso em 71%). Cacheado no
        // backend — na maioria das consultas é instantâneo e nem abre janela.
        let podeEnriquecer = false;
        try {
            if (window.P3AtualizadorLocal && P3AtualizadorLocal.garantirEnriquecimento) {
                aba.progresso = { etapa: '🔑 Verificando acesso à fonte complementar…', concluidas: 0, total: 0 };
                if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarConsultaAtiva();
                const g = await P3AtualizadorLocal.garantirEnriquecimento();
                podeEnriquecer = !!(g && g.ok);
            }
        } catch (e) { podeEnriquecer = false; }
        aba._podeEnriquecer = podeEnriquecer;
        try {
            // O enriquecimento roda SÓ DEPOIS do CAD e SÓ se o token foi
            // validado acima — então não abre janela durante/depois do stream.
            const r = await P3AtualizadorLocal.consultarPessoaStream(aba.cpfLimpo, function (evento) {
                if (evento.tipo === 'progresso') {
                    aba.progresso = { etapa: evento.etapa, concluidas: evento.concluidas, total: evento.total };
                } else if (evento.tipo === 'aguardando') {
                    // Outra consulta em andamento na mesma sessão do CAD —
                    // ver CAD_LOCK em cad_alcatraz.py (nunca 2 ao mesmo
                    // tempo, senão uma atropela o contexto da outra).
                    aba.progresso = { ...aba.progresso, etapa: '⏳ ' + (evento.mensagem || 'Aguardando outra consulta terminar...') };
                }
                if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarConsultaAtiva();
                renderAbasConsulta();
            });
            aba.resultado = r;
            aba.carregando = false;   // mostra o CAD IMEDIATAMENTE
            aba.titulo = (r.pessoa && r.pessoa.nome) ? r.pessoa.nome.trim().split(/\s+/).slice(0, 2).join(' ') : formatarCpf(aba.cpfLimpo);
            atualizarListaCidades();
            salvarHistorico(aba);     // guarda o CAD no histórico (atualiza depois com o complementar)
            // Enriquecimento DEPOIS do CAD, não-bloqueante — só se o token foi
            // validado na pré-checagem (senão nem tenta, pra não abrir janela).
            if (podeEnriquecer) {
                r._enriqStatus = 'carregando';
                enriquecerAbaEmSegundoPlano(aba);
            } else {
                r._enriqStatus = 'vazio';
            }
        } catch (e) {
            aba.erro = e.message;
            aba.carregando = false;
        }
        if (ativarAoTerminar) {
            ativarAbaConsulta(aba.id);
        } else {
            renderAbasConsulta();
            if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarConsultaAtiva();
        }
    }

    // ────────────────────────────────────────────────────────────────
    // ENRIQUECIMENTO CADASTRAL COMPLEMENTAR — fonte adicional que
    // completa a consulta com endereços, telefones, e-mails, parentes
    // (com CPF e foto), empregos, PIX, IR e dados cadastrais que o CAD
    // não traz. Fica guardado em r.cadastroExtra e também preenche campos
    // nativos vazios (filiação, CNH, nascimento, RG). Sem qualquer
    // identificação de origem — aparece como parte natural da consulta.
    // ────────────────────────────────────────────────────────────────
    async function enriquecerAbaEmSegundoPlano(aba) {
        if (!aba || aba.tipo !== 'cpf' || !aba.resultado) return;
        if (!window.P3AtualizadorLocal || !P3AtualizadorLocal.enriquecer) { aba.resultado._enriqStatus = 'vazio'; return; }
        aba._enriqStatus = 'carregando';
        const marcar = (st) => {
            aba._enriqStatus = st;
            if (aba.resultado) aba.resultado._enriqStatus = st;
            if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarConsultaAtiva();
            if (st !== 'carregando') salvarHistorico(aba);  // re-salva já com o complementar
        };
        try {
            const resp = await P3AtualizadorLocal.enriquecer('pessoa', aba.cpfLimpo);
            if (resp && resp.ok && resp.dados) {
                mesclarCadastroExtra(aba.resultado, resp.dados);
                marcar('ok');
            } else if (resp && resp.precisa_ativar) {
                marcar('precisa_ativar');
            } else if (resp && resp.cancelado) {
                marcar('cancelado');
            } else {
                marcar('vazio');
            }
        } catch (e) {
            marcar('erro');
        }
    }

    // Salva (ou atualiza) a consulta da aba no histórico local — nunca
    // re-salva um resultado que foi CARREGADO do histórico (aba._soLeitura).
    async function salvarHistorico(aba) {
        if (!aba || aba.tipo !== 'cpf' || !aba.resultado || aba._soLeitura) return;
        if (!window.P3AtualizadorLocal || !P3AtualizadorLocal.historicoSalvar) return;
        try {
            const resp = await P3AtualizadorLocal.historicoSalvar(aba.resultado, aba._histId || null);
            if (resp && resp.ok && resp.id) aba._histId = resp.id;
        } catch (e) { /* histórico indisponível — segue sem salvar */ }
    }

    // Reexecuta o enriquecimento da aba (após uma ativação bem-sucedida).
    async function reenriquecerAba(aba) {
        if (!aba) return;
        aba._enriqStatus = null;
        if (aba.resultado) aba.resultado._enriqStatus = null;
        await enriquecerAbaEmSegundoPlano(aba);
    }

    // Funde os dados complementares em r: guarda o bloco inteiro em
    // r.cadastroExtra (pros cards novos) e preenche o que o CAD deixou
    // vazio nos campos NATIVOS (a tela já sabe renderizar esses).
    function mesclarCadastroExtra(r, dados) {
        if (!r || !dados) return;
        r.cadastroExtra = dados;
        const p = r.pessoa = r.pessoa || {};
        const pe = dados.pessoa || {};
        if (!p.nome && pe.nome) p.nome = pe.nome;
        if (!p.mae && pe.mae) p.mae = pe.mae;
        if (!p.pai && pe.pai) p.pai = pe.pai;
        if (!p.dataNascimento && pe.nascimento) p.dataNascimento = pe.nascimento;
        if (!p.rg && pe.rg) p.rg = pe.rg;
        // CNH: se o CAD não trouxe, usa a complementar (formato de chave→valor
        // que extrairCampoEndereco/renderCnh já toleram).
        if (!r.cnh && dados.cnh) {
            r.cnh = {
                'Número': dados.cnh.numero, 'UF': dados.cnh.uf, 'Categoria': dados.cnh.categoria,
                'Primeira habilitação': dados.cnh.primeiraHabilitacao, 'Validade': dados.cnh.validade,
                'Situação': dados.cnh.situacao,
            };
        }
    }

    // Reflete o estado da aba ATIVA na tela (progresso/cabeçalho/painéis)
    // — chamada sempre que a aba ativa muda OU o estado dela muda.
    function renderizarConsultaAtiva() {
        const aba = abaConsultaAtiva();
        const msg = document.getElementById('cip-status-msg');
        const progWrap = document.getElementById('cip-progresso-wrap');
        const progFill = document.getElementById('cip-progresso-fill');
        const progEtapa = document.getElementById('cip-progresso-etapa');
        const progTexto = document.getElementById('cip-progresso-texto');
        const btnImprimir = document.getElementById('cip-btn-imprimir');
        const generica = document.getElementById('cip-aba-generica');

        if (aba && aba.tipo !== 'cpf') {
            document.getElementById('cip-shell').style.display = 'none';
            progWrap.style.display = 'none';
            msg.textContent = '';
            btnImprimir.disabled = true;
            btnImprimir.title = 'Disponível na consulta por CPF';
            generica.style.display = 'block';
            renderizarAbaGenerica();
            return;
        }
        generica.style.display = 'none';
        generica.innerHTML = '';

        if (!aba) {
            document.getElementById('cip-shell').style.display = 'none';
            progWrap.style.display = 'none';
            msg.textContent = '';
            btnImprimir.disabled = true;
            btnImprimir.title = 'Consulte uma pessoa primeiro';
            return;
        }

        if (aba.carregando) {
            document.getElementById('cip-shell').style.display = 'none';
            progWrap.style.display = 'block';
            const pct = aba.progresso.total ? Math.round((aba.progresso.concluidas / aba.progresso.total) * 100) : 0;
            progFill.style.width = pct + '%';
            progEtapa.textContent = aba.progresso.etapa || 'Iniciando...';
            progTexto.textContent = aba.progresso.total ? `${aba.progresso.concluidas}/${aba.progresso.total} (${pct}%)` : '';
            msg.style.color = 'var(--p3-text-muted)';
            msg.textContent = 'Consultando — pode levar alguns segundos, várias etapas são checadas em sequência...';
            btnImprimir.disabled = true;
            btnImprimir.title = 'Consulte uma pessoa primeiro';
            return;
        }

        if (aba.erro) {
            document.getElementById('cip-shell').style.display = 'none';
            progWrap.style.display = 'none';
            msg.style.color = 'var(--p3-danger)';
            msg.textContent = 'Erro: ' + aba.erro;
            btnImprimir.disabled = true;
            btnImprimir.title = 'Consulte uma pessoa primeiro';
            return;
        }

        progWrap.style.display = 'none';
        btnImprimir.disabled = false;
        btnImprimir.title = '';
        msg.style.color = '#1e6b34';
        const r = aba.resultado;
        ULTIMO_RESULTADO = r;
        const okCount = r.fontes.filter(f => f.ok).length;
        msg.textContent = `Consulta concluída em ${(r.tempoTotalMs / 1000).toFixed(1)}s — ${okCount}/${r.fontes.length} etapa(s) concluídas.`;
        renderizarTudo(r);
        completarCidadesCpf(r);
    }

    // ────────────────────────────────────────────────────────────────
    // CONSULTA
    // ────────────────────────────────────────────────────────────────
    async function consultar() {
        const input = document.getElementById('cip-input-cpf');
        const msg = document.getElementById('cip-status-msg');
        const cpfLimpo = limparCpf(input.value);

        if (cpfLimpo.length !== 11) {
            msg.textContent = 'Informe um CPF válido (11 dígitos).';
            msg.style.color = 'var(--p3-danger)';
            return;
        }

        if (!(await P3AtualizadorLocal.disponivel())) {
            document.getElementById('cip-aviso-servidor').style.display = 'block';
            return;
        }
        document.getElementById('cip-aviso-servidor').style.display = 'none';

        // Aba já aberta pro mesmo CPF — só troca o foco pra ela em vez
        // de duplicar/re-consultar.
        const existente = ABAS_CONSULTA.find(a => a.cpfLimpo === cpfLimpo);
        if (existente) { ativarAbaConsulta(existente.id); return; }

        // Histórico recente (≤7 dias) do mesmo CPF — oferece reaproveitar.
        try {
            const rec = (P3AtualizadorLocal.historicoRecente) ? await P3AtualizadorLocal.historicoRecente(cpfLimpo, 7) : null;
            if (rec && rec.encontrado) {
                const acao = await perguntarHistorico(rec);
                if (acao === 'cancelar') return;
                if (acao === 'usar') { await abrirDoHistorico(rec.id); return; }
                // 'nova' segue abaixo
            }
        } catch (e) { /* histórico indisponível — segue com consulta normal */ }

        const aba = criarAbaConsulta(cpfLimpo);
        ativarAbaConsulta(aba.id); // busca feita direto na barra principal = foco imediato
        executarConsultaEmAba(aba, false);
    }

    // Modal de escolha quando há consulta recente no histórico.
    function perguntarHistorico(rec) {
        return new Promise(resolve => {
            const dt = rec.consultadoEm ? new Date(rec.consultadoEm) : null;
            const quando = dt ? dt.toLocaleString('pt-BR') : '—';
            const dias = (rec.diasAtras != null) ? (rec.diasAtras < 1 ? 'hoje' : `há ${Math.round(rec.diasAtras)} dia(s)`) : '';
            const ov = document.createElement('div');
            ov.className = 'cip-hist-ov';
            ov.style.cssText = 'position:fixed;inset:0;z-index:2147483600;background:rgba(10,30,60,.55);display:flex;align-items:center;justify-content:center;padding:20px;';
            ov.innerHTML = `<div style="background:var(--p3-surface,#fff);border-radius:14px;max-width:440px;width:100%;padding:24px;box-shadow:0 20px 60px rgba(0,0,0,.4);font-family:inherit;">
                <div style="font-size:16px;font-weight:700;color:var(--p3-text);margin-bottom:6px;">🕘 Consulta recente encontrada</div>
                <div style="font-size:13px;color:var(--p3-text-muted);line-height:1.5;margin-bottom:16px;">
                    Já há uma consulta de <b>${esc(rec.nome || formatarCpf(rec.cpf))}</b> (${esc(formatarCpf(rec.cpf))})
                    feita <b>${esc(quando)}</b> (${esc(dias)}). Deseja reaproveitar os dados salvos ou fazer uma nova consulta?
                </div>
                <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end;">
                    <button data-ac="cancelar" style="padding:9px 16px;border:1px solid var(--p3-border);border-radius:8px;background:transparent;color:var(--p3-text-muted);font-size:13px;cursor:pointer;">Cancelar</button>
                    <button data-ac="nova" style="padding:9px 16px;border:1px solid var(--p3-blue-700);border-radius:8px;background:transparent;color:var(--p3-blue-700);font-size:13px;font-weight:600;cursor:pointer;">🔄 Nova consulta</button>
                    <button data-ac="usar" style="padding:9px 16px;border:none;border-radius:8px;background:var(--p3-blue-700);color:#fff;font-size:13px;font-weight:700;cursor:pointer;">📁 Usar histórico</button>
                </div>
            </div>`;
            const fechar = (ac) => { ov.remove(); resolve(ac); };
            ov.querySelectorAll('[data-ac]').forEach(b => b.addEventListener('click', () => fechar(b.dataset.ac)));
            ov.addEventListener('click', e => { if (e.target === ov) fechar('cancelar'); });
            document.body.appendChild(ov);
        });
    }

    // Carrega um registro do histórico numa aba (sem refazer a consulta).
    async function abrirDoHistorico(id) {
        try {
            const resp = await P3AtualizadorLocal.historicoObter(id);
            if (resp && resp.ok && resp.registro && resp.registro.r) {
                abrirResultadoSalvoEmAba(resp.registro.r, true);
            } else {
                alert('Não foi possível abrir o registro do histórico: ' + ((resp && resp.erro) || 'desconhecido.'));
            }
        } catch (e) { alert('Erro ao abrir do histórico: ' + e.message); }
    }

    // ────────────────────────────────────────────────────────────────
    // HISTÓRICO — lista das consultas salvas (ver/imprimir sem refazer).
    // ────────────────────────────────────────────────────────────────
    function _histItemHtml(it) {
        const dt = it.consultadoEm ? new Date(it.consultadoEm) : null;
        const quando = dt ? dt.toLocaleString('pt-BR') : '—';
        const rs = it.resumo || {};
        const badges = [
            rs.ocorrencias ? `🚓 ${rs.ocorrencias}` : '', rs.processos ? `⚖️ ${rs.processos}` : '',
            rs.veiculos ? `🚗 ${rs.veiculos}` : '', rs.mandado ? '⛓️ BNMP' : '',
            rs.complementar ? `➕ complementar${rs.parentes ? ' · 👪 ' + rs.parentes : ''}` : '',
        ].filter(Boolean).map(b => `<span style="background:var(--p3-bg);border-radius:10px;padding:2px 8px;font-size:10.5px;color:var(--p3-text-muted);">${esc(b)}</span>`).join(' ');
        return `<div class="cip-hist-item" style="display:flex;gap:12px;align-items:center;padding:11px 12px;border:1px solid var(--p3-border);border-radius:10px;margin-bottom:8px;">
            <div style="min-width:0;flex:1;">
                <div style="font-size:13.5px;font-weight:700;color:var(--p3-text);">${esc(it.nome || '(sem nome)')} <span style="font-size:11px;font-weight:400;color:var(--p3-text-muted);">${esc(formatarCpf(it.cpf))}</span></div>
                <div style="font-size:11px;color:var(--p3-text-muted);margin:3px 0;">🕘 ${esc(quando)}</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;">${badges}</div>
            </div>
            <button type="button" class="cip-hist-abrir" data-id="${esc(it.id)}" style="padding:7px 13px;border:none;border-radius:7px;background:var(--p3-blue-700);color:#fff;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;">Abrir</button>
            <button type="button" class="cip-hist-excluir" data-id="${esc(it.id)}" title="Excluir do histórico" style="padding:7px 10px;border:1px solid var(--p3-border);border-radius:7px;background:transparent;color:var(--p3-danger);font-size:12px;cursor:pointer;">🗑️</button>
        </div>`;
    }

    async function abrirHistoricoModal() {
        let ov = document.getElementById('cip-hist-modal');
        if (ov) ov.remove();
        ov = document.createElement('div');
        ov.id = 'cip-hist-modal';
        ov.style.cssText = 'position:fixed;inset:0;z-index:2147483500;background:rgba(10,30,60,.55);display:flex;align-items:flex-start;justify-content:center;padding:40px 20px;overflow:auto;';
        ov.innerHTML = `<div style="background:var(--p3-surface,#fff);border-radius:14px;max-width:680px;width:100%;padding:22px;box-shadow:0 20px 60px rgba(0,0,0,.4);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
                <div style="font-size:17px;font-weight:700;color:var(--p3-text);">🕘 Histórico de consultas</div>
                <button type="button" id="cip-hist-fechar" style="background:var(--p3-bg);border:none;width:30px;height:30px;border-radius:50%;cursor:pointer;font-size:15px;color:var(--p3-text-muted);">✕</button>
            </div>
            <p style="font-size:12px;color:var(--p3-text-muted);margin-bottom:12px;">Consultas salvas nesta máquina — abra para ver/imprimir sem gastar nova consulta.</p>
            <input type="text" id="cip-hist-filtro" placeholder="Filtrar por nome ou CPF…" style="width:100%;box-sizing:border-box;padding:9px 12px;border:1px solid var(--p3-border);border-radius:8px;margin-bottom:14px;font-size:13px;background:var(--p3-bg);color:var(--p3-text);">
            <div id="cip-hist-lista" style="max-height:52vh;overflow:auto;"><div class="cip-vazio">Carregando…</div></div>
        </div>`;
        document.body.appendChild(ov);
        const fechar = () => ov.remove();
        ov.querySelector('#cip-hist-fechar').addEventListener('click', fechar);
        ov.addEventListener('click', e => { if (e.target === ov) fechar(); });

        let itens = [];
        try { const resp = await P3AtualizadorLocal.historicoListar(); itens = (resp && resp.itens) || []; }
        catch (e) { itens = []; }
        const lista = ov.querySelector('#cip-hist-lista');
        const pintar = (arr) => {
            lista.innerHTML = arr.length ? arr.map(_histItemHtml).join('')
                : '<div class="cip-vazio" style="padding:24px 0;">Nenhuma consulta salva ainda.</div>';
            lista.querySelectorAll('.cip-hist-abrir').forEach(b => b.addEventListener('click', () => { fechar(); abrirDoHistorico(b.dataset.id); }));
            lista.querySelectorAll('.cip-hist-excluir').forEach(b => b.addEventListener('click', async () => {
                if (!confirm('Excluir esta consulta do histórico?')) return;
                try { await P3AtualizadorLocal.historicoRemover(b.dataset.id); } catch (e) {}
                itens = itens.filter(x => x.id !== b.dataset.id);
                aplicarFiltro();
            }));
        };
        const aplicarFiltro = () => {
            const q = (ov.querySelector('#cip-hist-filtro').value || '').toLowerCase().replace(/\D/g, '');
            const qt = (ov.querySelector('#cip-hist-filtro').value || '').toLowerCase();
            pintar(itens.filter(it => !qt || (it.nome || '').toLowerCase().includes(qt) || (q && String(it.cpf).includes(q))));
        };
        ov.querySelector('#cip-hist-filtro').addEventListener('input', aplicarFiltro);
        pintar(itens);
    }

    // Reaproveitada pelos cliques em "Vínculos"/rede de vínculos — abre
    // uma consulta NOVA pro CPF vinculado (autor/suspeito já cadastrado)
    // numa aba própria, EM SEGUNDO PLANO: a aba/consulta atual continua
    // visível até a nova terminar de carregar, só então o foco troca pra
    // ela — pedido explícito do usuário (29/08/2026): "quando faço uma
    // consulta muito próxima da outra... a primeira retorna com a foto,
    // a segunda não faz a consulta corretamente" / "crie uma nova aba...
    // com a primeira pesquisa ainda visível enquanto a segunda carrega".
    function consultarPorCpf(cpfLimpo) {
        alternarModoBusca('cpf');
        const existente = ABAS_CONSULTA.find(a => a.cpfLimpo === cpfLimpo);
        if (existente) { ativarAbaConsulta(existente.id); return; }
        const aba = criarAbaConsulta(cpfLimpo);
        renderAbasConsulta(); // mostra a aba nova (com spinner) sem tirar o foco da atual
        executarConsultaEmAba(aba, true);
    }
    window.P3ConsultaPessoaAbrirCpf = consultarPorCpf;

    // Abre uma aba com um resultado JÁ salvo (não roda o CAD de novo) —
    // 01/09/2026, pedido explícito do usuário: "ao clicar em detalhes
    // virá todo o cruzamento CAD/IDNET, SUPABASE detalhado como uma
    // ficha do alvo, semelhante à impressão da consulta detalhada".
    // Usado pela "🔍 Detalhes" de page/denunciasRecorrentes.html — o
    // resultado completo já foi salvo na Hostinger na varredura, então
    // só precisa ser EXIBIDO, reaproveitando 100% da mesma
    // renderização/impressão desta tela (ver
    // criarAbaConsulta/renderizarTudo/imprimirConsultaCompleta), sem
    // gastar uma nova consulta real no CAD.
    function abrirResultadoSalvoEmAba(resultado, soLeitura) {
        const cpfLimpo = limparCpf(resultado.cpf);
        const existente = ABAS_CONSULTA.find(a => a.cpfLimpo === cpfLimpo);
        if (existente) { existente.resultado = resultado; existente.erro = null; existente.carregando = false; existente._soLeitura = !!soLeitura; ativarAbaConsulta(existente.id); return; }
        const aba = criarAbaConsulta(cpfLimpo);
        aba.resultado = resultado;
        aba.carregando = false;
        aba._soLeitura = !!soLeitura;   // veio do histórico — não re-salvar
        aba.titulo = (resultado.pessoa && resultado.pessoa.nome)
            ? resultado.pessoa.nome.trim().split(/\s+/).slice(0, 2).join(' ') : formatarCpf(cpfLimpo);
        ativarAbaConsulta(aba.id);
    }
    window.P3ConsultaPessoaAbrirResultadoSalvo = abrirResultadoSalvoEmAba;

    // ────────────────────────────────────────────────────────────────
    // MODO DE BUSCA — CPF | Nome/Mãe/Pai | Veículo (29/08/2026, pedido
    // explícito: "faça a consulta também por NOME... igual ao CAD" e
    // "pesquisar Veículos por PLACA, RENAVAM ou CHASSI... igual ao CAD").
    // RENAVAM confirmado (via HAR real veiculos.al.gov.br.har) que NÃO
    // é aceito como critério de busca pelo CAD — só placa/chassi — por
    // isso não tem campo de RENAVAM aqui (só apareceria no resultado).
    // ────────────────────────────────────────────────────────────────
    function alternarModoBusca(modo) {
        document.querySelectorAll('.cip-modo-btn').forEach(b => b.classList.toggle('cip-modo-ativo', b.dataset.modo === modo));
        document.getElementById('cip-busca-cpf').style.display = modo === 'cpf' ? 'flex' : 'none';
        document.getElementById('cip-busca-nome').style.display = modo === 'nome' ? 'flex' : 'none';
        document.getElementById('cip-busca-veiculo').style.display = modo === 'veiculo' ? 'flex' : 'none';
        document.getElementById('cip-busca-cnpj').style.display = modo === 'cnpj' ? 'flex' : 'none';
        document.getElementById('cip-lista-nome').style.display = 'none';
        document.getElementById('cip-resultado-veiculo').style.display = 'none';
        document.getElementById('cip-resultado-cnpj').style.display = 'none';
        document.getElementById('cip-status-msg').textContent = '';
    }

    // Renderiza a lista de resultados de uma busca por nome (usada tanto
    // pelo formulário "Nome / Mãe / Pai" quanto pelo clique num nome de
    // mãe/pai dentro da aba Vínculos — ver buscarEAbrirPorNome abaixo).
    function exibirResultadosNome(pessoas) {
        const lista = document.getElementById('cip-lista-nome');
        lista.innerHTML = pessoas.map((p, i) => {
            const cpfLimpo = limparCpf(p.cpf);
            const detalhes = [
                cpfLimpo ? 'CPF: ' + formatarCpf(cpfLimpo) : 'CPF não informado no CAD',
                p.dataNascimento ? 'Nasc.: ' + p.dataNascimento : '',
                p.mae ? 'Mãe: ' + p.mae : '',
                p.pai ? 'Pai: ' + p.pai : '',
            ].filter(Boolean).join(' · ');
            return `<div class="cip-lista-resultado-item" data-idx="${i}">
                <b>${esc(p.nome || 'Sem nome')}</b>
                <span>${esc(detalhes)}</span>
            </div>`;
        }).join('');
        lista.style.display = 'block';
        lista.querySelectorAll('.cip-lista-resultado-item').forEach(item => {
            item.addEventListener('click', () => {
                const p = pessoas[Number(item.dataset.idx)];
                const cpfLimpo = limparCpf(p.cpf);
                if (!cpfLimpo) {
                    const msg = document.getElementById('cip-status-msg');
                    msg.style.color = 'var(--p3-danger)';
                    msg.textContent = 'Essa pessoa não tem CPF cadastrado no CAD — não é possível abrir a consulta completa.';
                    return;
                }
                consultarPorCpf(cpfLimpo);
            });
        });
    }

    // Clique num nome de MÃE/PAI dentro da aba Vínculos (ver renderVinculos)
    // — o CAD não devolve o CPF da mãe/pai, só o nome (ver nota de
    // simplificação no topo do arquivo), mas já existe busca por nome
    // (ver buscarPorNome/exibirResultadosNome acima), então dá pra
    // aproveitar: busca essa pessoa PELO PRÓPRIO NOME dela (não como
    // "mãe de"/"pai de" ninguém) e já abre direto se achar 1 resultado
    // só com CPF; se achar mais de 1 (homônimos), muda pro modo "Nome"
    // e mostra a lista pra escolher — pedido explícito do usuário
    // (30/08/2026): "os vínculos de pai e mãe... todos clicáveis para
    // novas consultas se possível".
    async function buscarEAbrirPorNome(nome) {
        const msg = document.getElementById('cip-status-msg');
        if (!(await P3AtualizadorLocal.disponivel())) {
            document.getElementById('cip-aviso-servidor').style.display = 'block';
            return;
        }
        document.getElementById('cip-aviso-servidor').style.display = 'none';
        alternarModoBusca('nome');
        document.getElementById('cip-input-nome').value = nome;
        msg.style.color = 'var(--p3-text-muted)';
        msg.textContent = `Buscando "${nome}"...`;
        window.scrollTo({ top: 0, behavior: 'smooth' });
        try {
            const r = await P3AtualizadorLocal.buscarPessoaPorNome(nome, '', '');
            if (!r.ok) {
                msg.style.color = 'var(--p3-danger)';
                msg.textContent = 'Erro: ' + (r.erro || 'falha desconhecida.');
                return;
            }
            const pessoas = r.pessoas || [];
            if (pessoas.length === 0) {
                msg.style.color = 'var(--p3-text-muted)';
                msg.textContent = `Nenhuma pessoa encontrada no CAD com o nome "${nome}".`;
                return;
            }
            if (pessoas.length === 1 && limparCpf(pessoas[0].cpf)) {
                consultarPorCpf(limparCpf(pessoas[0].cpf));
                return;
            }
            msg.textContent = '';
            abrirAbaBuscaNome({ nome, vulgo: '', mae: '', pai: '' }, pessoas);
        } catch (e) {
            msg.style.color = 'var(--p3-danger)';
            msg.textContent = 'Erro: ' + e.message;
        }
    }
    window.P3ConsultaPessoaAbrirPorNome = buscarEAbrirPorNome;

    async function buscarPorNome() {
        const nome = document.getElementById('cip-input-nome').value.trim();
        const vulgo = document.getElementById('cip-input-vulgo').value.trim();
        const mae = document.getElementById('cip-input-mae').value.trim();
        const pai = document.getElementById('cip-input-pai').value.trim();
        const msg = document.getElementById('cip-status-msg');

        if (!nome && !vulgo && !mae && !pai) {
            msg.style.color = 'var(--p3-danger)';
            msg.textContent = 'Informe ao menos o nome, o vulgo, o nome da mãe ou o nome do pai.';
            return;
        }
        if (!(await P3AtualizadorLocal.disponivel())) {
            document.getElementById('cip-aviso-servidor').style.display = 'block';
            return;
        }
        document.getElementById('cip-aviso-servidor').style.display = 'none';
        msg.textContent = '';
        abrirAbaBuscaNome({ nome, vulgo, mae, pai }, null);
    }

    // Aba de resultado da busca por nome/vulgo/mãe/pai (24/10/2026, pedido
    // explícito: "se a consulta por nome retornar mais de um resultado quero
    // que faça o sistema de expansão das informações ao clicar, mostrando a
    // foto da pessoa (QUIMERA/ALCATRAZ) e demais informações das
    // ocorrências"). `pessoas` já buscadas (clique em mãe/pai) ou null.
    async function abrirAbaBuscaNome(c, pessoas) {
        const chave = 'nome:' + normTxt([c.nome, c.vulgo, c.mae, c.pai].join('|'));
        const existente = ABAS_CONSULTA.find(a => a.chave === chave);
        if (existente && !existente.erro) { ativarAbaConsulta(existente.id); return; }
        if (existente) fecharAbaConsulta(existente.id);
        const principal = c.nome || c.vulgo || c.mae || c.pai;
        const aba = criarAbaOutra('nome', chave, '🔎 ' + (c.vulgo && !c.nome ? '"' + c.vulgo + '"' : principal.split(/\s+/).slice(0, 2).join(' ')));
        aba.criterios = [c.nome && `nome "${c.nome}"`, c.vulgo && `vulgo "${c.vulgo}"`, c.mae && `mãe "${c.mae}"`, c.pai && `pai "${c.pai}"`].filter(Boolean).join(', ');
        Object.assign(aba, { pessoas: [], resumos: {}, abertos: new Set(), soFiltro: false });
        ativarAbaConsulta(aba.id);
        try {
            if (!pessoas) {
                const r = await P3AtualizadorLocal.buscarPessoaPorNome(c.nome, c.mae, c.pai, c.vulgo);
                if (!r.ok) throw new Error(r.erro || 'falha desconhecida.');
                pessoas = r.pessoas || [];
                aba.fonte = r.fonte;
                aba.avisoIdseg = r.avisoIdseg;
            }
            aba.pessoas = pessoas;
        } catch (e) {
            aba.erro = e.message;
        }
        aba.carregando = false;
        // 1 resultado só: já expande (foto + ocorrências) sem precisar clicar.
        if (!aba.erro && aba.pessoas.length === 1) {
            aba.abertos.add(0);
            carregarResumoNome(aba, 0);
        }
        renderAbasConsulta();
        if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarConsultaAtiva();
    }

    function renderSeAbaAtiva(aba) {
        if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarAbaGenerica();
    }

    // Resumo (fotos Alcatraz/Quimera + ocorrências) de 1 pessoa da lista —
    // rota /pessoa/resumo do atualizador local, bem mais leve que a consulta
    // completa por CPF.
    async function carregarResumoNome(aba, i) {
        const cpf = limparCpf((aba.pessoas[i] || {}).cpf);
        if (!cpf || aba.resumos[i]) return aba.resumos[i];
        const st = aba.resumos[i] = { carregando: true };
        renderSeAbaAtiva(aba);
        renderAbasConsulta();
        try {
            const resp = await P3AtualizadorLocal.resumoPessoa(cpf);
            if (!resp.ok) throw new Error(resp.erro || 'falha desconhecida.');
            st.r = resp.resumo;
        } catch (e) {
            st.erro = e.message;
        }
        st.carregando = false;
        atualizarListaCidades();
        renderSeAbaAtiva(aba);
        if (st.r && aba.abertos.has(i)) carregarProcessosNome(aba, i);
        if (st.r && FILTROS.cidade) completarCidadesNome(aba, i);
        return st;
    }

    // Processos do TJAL (1º grau) pelo nome completo + CPF da pessoa — só
    // quando ela é aberta (não no "carregar todos", pra não martelar o TJAL).
    async function carregarProcessosNome(aba, i) {
        const st = aba.resumos[i], p = aba.pessoas[i];
        if (!st || !st.r || st.proc) return;
        st.proc = { carregando: true };
        renderSeAbaAtiva(aba);
        const nomeCompleto = (st.r.pessoa && st.r.pessoa.nome) || p.nome || '';
        try {
            const resp = await P3AtualizadorLocal.processosTjal(nomeCompleto, limparCpf(p.cpf));
            if (!resp.ok) throw new Error(resp.erro || 'falha desconhecida.');
            st.proc = { lista: resp.processos || [], avisos: resp.avisos || [] };
        } catch (e) {
            st.proc = { erro: e.message };
        }
        renderSeAbaAtiva(aba);
    }

    function processosTjalHtml(i, proc) {
        let h = '<div class="cip-card-titulo" style="margin-top:16px;">⚖️ Processos — TJAL 1º grau</div>';
        if (!proc || proc.carregando) return h + '<div class="cip-nome-aviso"><span class="cip-aba-consulta-spinner"></span> Consultando o TJAL pelo nome completo e CPF...</div>';
        if (proc.erro) return h + `<div class="cip-nome-aviso erro">Erro: ${esc(proc.erro)} <button type="button" class="cip-btn-sec" data-acao="tentar-proc" data-idx="${i}">↻ Tentar de novo</button></div>`;
        (proc.avisos || []).forEach(a => { h += `<div class="cip-nome-aviso">⚠️ ${esc(a)}</div>`; });
        if (!proc.lista.length) return h + '<div class="cip-vazio" style="padding:12px 0;">Nenhum processo encontrado no 1º grau do TJAL.</div>';
        proc.lista.forEach(p => {
            const mov = (p.movimentacoes || [])[0];
            const outras = (p.partes || []).filter(pt => pt.tipo !== p.participacao).map(pt => `${pt.tipo} ${pt.nome}`).slice(0, 3).join(' · ');
            h += `<div class="cip-proc${p.criminal ? ' criminal' : ''}">
                <div class="cip-proc-topo">
                    <a href="${esc(p.url)}" target="_blank" rel="noopener"><b>${esc(p.numeroProcesso || '—')}</b></a>
                    ${p.criminal ? '<span class="cip-env cip-env-autor">CRIMINAL</span>' : '<span class="cip-env cip-env-outros">CÍVEL / OUTROS</span>'}
                    ${p.situacao ? `<span class="cip-chip">${esc(p.situacao)}</span>` : ''}
                    ${p.confirmacao === 'cpf' ? '<span class="cip-chip ok">confirmado pelo CPF</span>' : '<span class="cip-chip" title="Achado pelo nome — o TJAL não mostrou CPF neste processo">⚠️ pelo nome — confirmar homônimo</span>'}
                </div>
                <div class="cip-proc-trata"><b>Do que se trata:</b> ${esc(p.resumo || '—')}</div>
                <div class="cip-proc-meta">${esc([p.vara || p.foro, p.juiz && 'Juiz(a) ' + p.juiz, p.distribuicao && 'Distribuído em ' + p.distribuicao].filter(Boolean).join(' · '))}</div>
                ${outras ? `<div class="cip-proc-meta">Outras partes: ${esc(outras)}</div>` : ''}
                ${mov ? `<div class="cip-proc-meta">Última movimentação: ${esc(mov.data)} — ${esc(mov.descricao)}</div>` : ''}
            </div>`;
        });
        return h;
    }

    // Filtro de cidade ativo: busca no CAD a cidade das ocorrências que ainda
    // não têm (as do despacho já vêm do resumo; aqui sobram PPE/registros).
    async function completarCidadesNome(aba, i) {
        const st = aba.resumos[i];
        if (!st || !st.r || st.buscandoCidades) return;
        const lista = filtrarOcorrencias(st.r).semCidade;
        if (!lista.length) return;
        st.buscandoCidades = '0/' + lista.length;
        await carregarCidadesFaltantes(st.r, lista, (k, n) => { st.buscandoCidades = `${k + 1}/${n}`; renderSeAbaAtiva(aba); });
        st.buscandoCidades = null;
        atualizarListaCidades();
        renderSeAbaAtiva(aba);
    }

    async function carregarTodosNome(aba) {
        if (aba.carregandoTodos) return;
        aba.carregandoTodos = true;
        renderSeAbaAtiva(aba);
        for (let i = 0; i < aba.pessoas.length; i++) {
            if (!ABAS_CONSULTA.includes(aba)) break; // aba fechada no meio
            if (limparCpf(aba.pessoas[i].cpf) && !aba.resumos[i]) await carregarResumoNome(aba, i);
        }
        aba.carregandoTodos = false;
        renderSeAbaAtiva(aba);
    }

    function corpoPessoaNome(aba, i, p) {
        const cpf = limparCpf(p.cpf), st = aba.resumos[i], r = st && st.r;
        const pe = (r && r.pessoa) || {};
        const dados = '<div class="cip-kv">' + Object.entries({
            'Nome': pe.nome || p.nome, 'Vulgo': pe.alcunha || p.alcunha, 'Mãe': pe.mae || p.mae, 'Pai': pe.pai || p.pai,
            'Nascimento': pe.dataNascimento || p.dataNascimento, 'RG': pe.rg || p.rg, 'CPF': cpf ? formatarCpf(cpf) : '',
        }).filter(([, v]) => v).map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('') + '</div>';
        if (!cpf) return dados + '<div class="cip-nome-aviso">Sem CPF cadastrado no CAD — não é possível buscar foto e ocorrências desta pessoa.</div>';

        let fotos, ocorr = '';
        if (!st || st.carregando) {
            fotos = '<div class="cip-nome-aviso"><span class="cip-aba-consulta-spinner"></span> Buscando foto (Alcatraz / Quimera) e ocorrências...</div>';
        } else if (st.erro) {
            fotos = `<div class="cip-nome-aviso erro">Erro: ${esc(st.erro)}<br><button type="button" class="cip-btn-sec" data-acao="tentar" data-idx="${i}" style="margin-top:6px;">↻ Tentar de novo</button></div>`;
        } else {
            const lista = r.fotos || [];
            const galeria = lista.length
                ? lista.map((src, k) => `<div class="cip-foto-thumb" style="width:120px;height:120px;" data-acao="foto" data-idx="${i}" data-foto="${k}"><img src="${src}" alt="Foto ${k + 1}"></div>`).join('')
                : montarGaleriaFotosHtml([], 120);
            const q = r.fotoQuimera;
            const erroQ = (r.fontes || []).find(x => x.fonte === 'Foto (2ª fonte)' && !x.ok);
            const nota = erroQ ? 'Quimera: ' + erroQ.erro
                : (q && q.consultado && !q.temFoto ? 'Quimera: sem foto registrada' + (q.motivo ? ' (' + q.motivo + ')' : '') : '');
            fotos = `<div class="cip-nome-fotos">${galeria}</div>${nota ? `<div class="cip-nome-nota">${esc(nota)}</div>` : ''}`;
            const f = filtrarOcorrencias(r);
            ocorr = `<div class="cip-card-titulo" style="margin-top:14px;">🚓 Ocorrências — ${f.todas.length}</div>` + resumoFiltroHtml(f, i, st.buscandoCidades) +
                (f.ok.length ? tabelaOcorrenciasUnificadas(f.ok)
                    : `<div class="cip-vazio" style="padding:14px 0;">${f.todas.length ? 'Nenhuma ocorrência atende ao filtro.' : 'Nenhuma ocorrência encontrada.'}</div>`);
        }
        const btn = `<button type="button" class="cip-btn-pri" data-acao="completa" data-idx="${i}">🔎 Abrir consulta completa (nova aba)</button>`;
        const proc = r ? processosTjalHtml(i, st.proc) : '';
        return `<div class="cip-nome-grade"><div>${fotos}</div><div>${dados}<div style="margin-top:12px;">${btn}</div></div></div>${ocorr}${proc}`;
    }

    // Fonte da busca por nome: IDSEG (nome completo, já com foto/CPF) ou
    // CAD (parcial/fallback). Ver app.py rota /pessoa/buscar-por-nome.
    function fonteBuscaNomeHtml(aba) {
        if (aba.fonte === 'idseg') return '<div class="cip-filtro-resumo" style="border-left-color:#2e7d32;">🛰️ <b>Fonte: Quimera / IDSEG</b> <span>— pessoas por nome completo, com CPF e foto; a consulta integrada roda a partir de cada CPF.</span></div>';
        if (aba.fonte === 'cad') return `<div class="cip-filtro-resumo">🗂️ <b>Fonte: CAD</b>${aba.avisoIdseg ? ` <span>— ${esc(aba.avisoIdseg)}</span>` : ''}</div>`;
        return '';
    }

    function renderAbaNome(aba) {
        const ps = aba.pessoas || [];
        if (!ps.length) return fonteBuscaNomeHtml(aba) + `<div class="cip-vazio">Nenhuma pessoa encontrada para ${esc(aba.criterios)}.</div>`;
        const comCpf = ps.filter(p => limparCpf(p.cpf)).length;
        const prontos = Object.values(aba.resumos).filter(x => x.r || x.erro).length;
        const fa = filtrosAtivos();
        let h = fonteBuscaNomeHtml(aba) + `<div class="cip-nome-topo"><div><b>${ps.length} pessoa(s)</b> para ${esc(aba.criterios)} — clique numa para ver foto e ocorrências.</div>
            <div class="cip-nome-acoes">
                ${fa ? `<label style="cursor:pointer;"><input type="checkbox" data-acao="so-filtro"${aba.soFiltro ? ' checked' : ''}> só quem tem ocorrência no filtro</label>` : ''}
                ${ps.length > 1 ? `<button type="button" class="cip-btn-sec" data-acao="carregar-todos"${aba.carregandoTodos || prontos >= comCpf ? ' disabled' : ''}>${aba.carregandoTodos ? `⏳ Carregando ${prontos}/${comCpf}...` : `⬇️ Carregar foto e ocorrências de todos (${prontos}/${comCpf})`}</button>` : ''}
            </div></div>`;
        let ocultos = 0;
        ps.forEach((p, i) => {
            const st = aba.resumos[i], r = st && st.r, cpf = limparCpf(p.cpf), aberto = aba.abertos.has(i);
            let chip = '', fora = false;
            if (r) {
                const f = filtrarOcorrencias(r);
                fora = fa && !f.ok.length;
                if (fora && aba.soFiltro) { ocultos++; return; }
                chip = fa ? `<span class="cip-chip${f.ok.length ? ' ok' : ''}">${f.ok.length}/${f.todas.length} no filtro${f.semCidade.length ? ` · ${f.semCidade.length} sem cidade` : ''}</span>`
                    : `<span class="cip-chip">${f.todas.length} ocorrência(s)</span>`;
            } else if (st && st.carregando) {
                chip = '<span class="cip-aba-consulta-spinner"></span>';
            } else if (st && st.erro) {
                chip = '<span class="cip-chip" title="' + esc(st.erro) + '">⚠️ erro</span>';
            }
            const foto = r && r.fotos && r.fotos[0];
            const sub = [cpf ? 'CPF ' + formatarCpf(cpf) : 'sem CPF no CAD', p.alcunha ? 'Vulgo: ' + p.alcunha : '',
                p.dataNascimento ? 'Nasc.: ' + p.dataNascimento : '', p.mae ? 'Mãe: ' + p.mae : ''].filter(Boolean).join(' · ');
            h += `<div class="cip-nome-item${aberto ? ' aberto' : ''}${fora ? ' fora-filtro' : ''}">
                <div class="cip-nome-cab" data-acao="alternar" data-idx="${i}">
                    <div class="cip-nome-mini">${foto ? `<img src="${foto}" alt="">` : '👤'}</div>
                    <div class="cip-nome-info"><b>${esc(p.nome || 'Sem nome')}</b><span>${esc(sub)}</span></div>
                    ${chip}<span class="cip-nome-seta">▸</span>
                </div>
                ${aberto ? `<div class="cip-nome-corpo">${corpoPessoaNome(aba, i, p)}</div>` : ''}
            </div>`;
        });
        if (ocultos) h += `<div class="cip-nome-aviso">${ocultos} pessoa(s) sem ocorrência no filtro foram ocultadas.</div>`;
        return h;
    }

    function renderizarAbaGenerica() {
        const aba = abaConsultaAtiva(), cont = document.getElementById('cip-aba-generica');
        if (!aba || aba.tipo === 'cpf') return;
        if (aba.carregando) {
            cont.innerHTML = '<div class="cip-nome-aviso"><span class="cip-aba-consulta-spinner"></span> Buscando...</div>';
        } else if (aba.erro) {
            cont.innerHTML = `<div class="cip-nome-aviso erro">Erro: ${esc(aba.erro)}</div>`;
        } else if (aba.tipo === 'nome') {
            cont.innerHTML = renderAbaNome(aba);
        } else {
            cont.innerHTML = aba.html || '';
        }
    }

    // Cliques dentro das abas de busca por nome (delegado — o conteúdo é
    // redesenhado a cada mudança de estado).
    async function aoClicarAbaGenerica(e) {
        const aba = abaConsultaAtiva();
        const alvo = e.target.closest('[data-acao]');
        if (!aba || aba.tipo !== 'nome' || !alvo) return;
        const i = Number(alvo.dataset.idx);
        const st = aba.resumos[i];
        switch (alvo.dataset.acao) {
            case 'alternar':
                if (aba.abertos.has(i)) aba.abertos.delete(i);
                else {
                    aba.abertos.add(i);
                    if (st && st.r) carregarProcessosNome(aba, i); else carregarResumoNome(aba, i);
                }
                renderizarAbaGenerica();
                break;
            case 'tentar-proc':
                if (st) { st.proc = null; carregarProcessosNome(aba, i); }
                break;
            case 'tentar':
                delete aba.resumos[i];
                carregarResumoNome(aba, i);
                break;
            case 'completa':
                consultarPorCpf(limparCpf(aba.pessoas[i].cpf));
                break;
            case 'carregar-todos':
                carregarTodosNome(aba);
                break;
            case 'so-filtro':
                aba.soFiltro = alvo.checked;
                renderizarAbaGenerica();
                break;
            case 'foto':
                if (st && st.r) { LIGHTBOX_FOTOS = st.r.fotos || []; abrirLightbox(Number(alvo.dataset.foto)); }
                break;
            case 'cidades':
                if (!st || !st.r || st.buscandoCidades) return;
                await carregarCidadesFaltantes(st.r, filtrarOcorrencias(st.r).semCidade, (k, n) => {
                    st.buscandoCidades = `${k + 1}/${n}`;
                    renderSeAbaAtiva(aba);
                });
                st.buscandoCidades = null;
                atualizarListaCidades();
                renderSeAbaAtiva(aba);
                break;
        }
    }

    // Veículo e CNPJ também abrem aba (o resultado vira o HTML da aba).
    async function executarBuscaEmAba(tipo, chave, titulo, fn) {
        const existente = ABAS_CONSULTA.find(a => a.chave === chave);
        if (existente && !existente.erro) { ativarAbaConsulta(existente.id); return; }
        if (existente) fecharAbaConsulta(existente.id);
        const aba = criarAbaOutra(tipo, chave, titulo);
        ativarAbaConsulta(aba.id);
        try {
            aba.html = await fn();
        } catch (e) {
            aba.erro = e.message;
        }
        aba.carregando = false;
        renderAbasConsulta();
        if (ABA_CONSULTA_ATIVA_ID === aba.id) renderizarConsultaAtiva();
    }

    async function buscarVeiculoAcao() {
        const placa = document.getElementById('cip-input-placa').value.trim();
        const chassi = document.getElementById('cip-input-chassi').value.trim();
        const msg = document.getElementById('cip-status-msg');
        const resultado = document.getElementById('cip-resultado-veiculo');

        if (!placa && !chassi) {
            msg.style.color = 'var(--p3-danger)';
            msg.textContent = 'Informe a placa ou o chassi (o CAD não aceita busca de veículo por RENAVAM).';
            return;
        }
        if (!(await P3AtualizadorLocal.disponivel())) {
            document.getElementById('cip-aviso-servidor').style.display = 'block';
            return;
        }
        document.getElementById('cip-aviso-servidor').style.display = 'none';
        resultado.style.display = 'none';
        msg.textContent = '';
        const rotulo = (placa || chassi).toUpperCase();
        executarBuscaEmAba('veiculo', 'veiculo:' + rotulo, '🚗 ' + rotulo, async () => {
            const r = await P3AtualizadorLocal.buscarVeiculo(placa, chassi);
            // Enriquecimento complementar (não revela origem) — roda em paralelo.
            let extraHtml = '';
            try {
                const ex = await P3AtualizadorLocal.enriquecer('veiculo', placa || chassi);
                if (ex && ex.ok && ex.dados) extraHtml = montarVeiculoComplementarHtml(ex.dados);
            } catch (e) { /* silencioso */ }
            if (!r.ok && !extraHtml) throw new Error(r.erro || 'falha desconhecida.');
            if ((!r.ok || !r.encontrado) && !extraHtml) return '<div class="cip-vazio">Nenhum veículo encontrado com esses critérios.</div>';
            let html = '';
            if (r.ok && r.encontrado) {
                const v = r.veiculo || {};
                html = `<div class="cip-card"><div class="cip-card-titulo">🚗 Veículo — ${esc(rotulo)}</div><div class="cip-kv">` +
                    Object.entries(v).map(([k, val]) => `<div><b>${esc(k)}:</b> ${esc(val)}</div>`).join('') + '</div></div>';
            }
            return html + extraHtml;
        });
    }

    // Dados complementares do veículo (fonte adicional) — mostra os campos
    // conhecidos e varre o bruto por qualquer campo escalar extra, sem
    // perder informação e sem identificar a origem.
    function montarVeiculoComplementarHtml(d) {
        if (!d) return '';
        const kv = [];
        const add = (rot, val) => { if (val != null && String(val).trim() && String(val) !== 'null') kv.push([rot, val]); };
        add('Placa', d.placa); add('Chassi', d.chassi); add('RENAVAM', d.renavam);
        add('Marca/Modelo', d.marcaModelo); add('Ano', d.ano); add('Cor', d.cor);
        add('Município', d.municipio); add('UF', d.uf);
        // Campos escalares extras do bruto que ainda não entraram acima.
        const vistos = new Set(['placa', 'chassi', 'renavam', 'marca_modelo', 'modelo', 'ano', 'ano_modelo', 'cor', 'municipio', 'uf', 'restricoes', 'proprietarios', 'veiculo', 'bruto']);
        const bruto = d.bruto || {};
        Object.entries(bruto).forEach(([k, val]) => {
            if (vistos.has(k)) return;
            if (val == null || typeof val === 'object') return;
            add(k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' '), val);
        });
        let h = '';
        if (kv.length) {
            h += '<div class="cip-card"><div class="cip-card-titulo">Dados complementares do veículo</div><div class="cip-kv">'
                + kv.map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('') + '</div></div>';
        }
        const rest = d.restricoes || [];
        if (rest.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Restrições — ${rest.length}</div>`
                + rest.map(x => `<div style="font-size:12.5px;padding:3px 0;">⚠️ ${esc(typeof x === 'string' ? x : JSON.stringify(x))}</div>`).join('') + '</div>';
        }
        const props = d.proprietarios || [];
        if (props.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Proprietários / histórico — ${props.length}</div>`;
            props.forEach((p, i) => {
                const temCpf = p.cpf && String(p.cpf).replace(/\D/g, '').length === 11;
                const nome = p.nome || p.proprietario || '—';
                const linha = temCpf
                    ? `<span class="cip-pessoa-link" onclick="P3ConsultaPessoaAbrirCpf('${String(p.cpf).replace(/\D/g, '')}')">${esc(nome)}</span>`
                    : esc(nome);
                h += `<div style="font-size:12.5px;padding:4px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">👤 ${linha}${p.periodo ? ' · ' + esc(p.periodo) : ''}</div>`;
            });
            h += '</div>';
        }
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // CNPJ — 31/08/2026, pedido explícito do usuário: "módulo de consulta
    // de cnpj devolvendo todos os dados... através do Brasilapi". API
    // pública/gratuita, sem CAD envolvido (ver brasilapi_cnpj.py) — por
    // isso não passa pela verificação de credenciais do CAD que os outros
    // modos fazem. Mostra TODOS os campos que a BrasilAPI devolve,
    // organizados em grupos (não é um resumo — é o dado completo, só
    // agrupado pra não virar uma parede de texto).
    // ────────────────────────────────────────────────────────────────
    function _cnpjFormatar(cnpj) {
        const d = String(cnpj || '').replace(/\D/g, '');
        return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : (cnpj || '—');
    }
    function _cnpjTelefone(numero) {
        const d = String(numero || '').replace(/\D/g, '');
        if (!d) return null;
        return d.length > 8 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : d;
    }
    function montarResultadoCnpjHtml(d) {
        let h = '<div class="cip-card">';
        h += `<div style="font-size:16px;font-weight:700;color:var(--p3-text);">${esc(d.razao_social || 'Sem razão social')}</div>`;
        if (d.nome_fantasia) h += `<div style="font-size:13px;color:var(--p3-text-muted);margin-top:2px;">${esc(d.nome_fantasia)}</div>`;
        h += `<div style="font-size:12.5px;color:var(--p3-text-muted);margin-top:6px;">CNPJ ${esc(_cnpjFormatar(d.cnpj))}${d.descricao_identificador_matriz_filial ? ' · ' + esc(d.descricao_identificador_matriz_filial) : ''}</div>`;
        h += '</div>';

        const corSituacao = (d.descricao_situacao_cadastral || '').toUpperCase() === 'ATIVA' ? '#1e6b34' : 'var(--p3-danger)';
        h += `<div class="cip-card"><div class="cip-card-titulo">Situação cadastral</div><div class="cip-kv">` +
            Object.entries({
                'Situação': `<span style="color:${corSituacao};font-weight:700;">${esc(d.descricao_situacao_cadastral || '—')}</span>`,
                'Data da situação': d.data_situacao_cadastral,
                'Motivo': d.descricao_motivo_situacao_cadastral,
                'Natureza jurídica': d.natureza_juridica,
                'Porte': d.porte,
                'Capital social': (d.capital_social || d.capital_social === 0) ? 'R$ ' + Number(d.capital_social).toLocaleString('pt-BR') : null,
                'Início de atividade': d.data_inicio_atividade,
                'Optante pelo Simples': d.opcao_pelo_simples === true ? 'Sim' : (d.opcao_pelo_simples === false ? 'Não' : null),
                'Optante pelo MEI': d.opcao_pelo_mei === true ? 'Sim' : (d.opcao_pelo_mei === false ? 'Não' : null),
            }).filter(([, v]) => v).map(([k, v]) => `<div><b>${esc(k)}:</b> ${v.startsWith && v.startsWith('<span') ? v : esc(v)}</div>`).join('')
            + '</div></div>';

        h += `<div class="cip-card"><div class="cip-card-titulo">Atividade econômica (CNAE)</div>
            <div style="font-size:13px;color:var(--p3-text);"><b>${esc(d.cnae_fiscal || '—')}</b> — ${esc(d.cnae_fiscal_descricao || '—')} <span class="cip-fonte-tag">principal</span></div>`;
        (d.cnaes_secundarios || []).forEach(c => {
            h += `<div style="font-size:12.5px;color:var(--p3-text-muted);margin-top:4px;">${esc(c.codigo)} — ${esc(c.descricao)}</div>`;
        });
        h += '</div>';

        const endereco = [d.descricao_tipo_de_logradouro, d.logradouro].filter(Boolean).join(' ') +
            (d.numero ? ', ' + d.numero : '') + (d.complemento ? ' (' + d.complemento + ')' : '');
        h += `<div class="cip-card"><div class="cip-card-titulo">Endereço e contato</div><div class="cip-kv">` +
            Object.entries({
                'Endereço': endereco || null,
                'Bairro': d.bairro,
                'Município/UF': [d.municipio, d.uf].filter(Boolean).join('/'),
                'CEP': d.cep,
                'Telefone 1': _cnpjTelefone(d.ddd_telefone_1),
                'Telefone 2': _cnpjTelefone(d.ddd_telefone_2),
                'Fax': _cnpjTelefone(d.ddd_fax),
                'E-mail': d.email,
            }).filter(([, v]) => v).map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('')
            + '</div></div>';

        const qsa = d.qsa || [];
        if (qsa.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Sócios (QSA) — ${qsa.length}</div>
                <div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Nome</th><th>Qualificação</th><th>Entrada</th><th>Faixa etária</th></tr></thead><tbody>`;
            qsa.forEach(s => {
                h += `<tr style="cursor:default;"><td>${esc(s.nome_socio || '—')}</td><td>${esc(s.qualificacao_socio || '—')}</td>
                    <td style="white-space:nowrap;">${esc(s.data_entrada_sociedade || '—')}</td><td>${esc(s.faixa_etaria || '—')}</td></tr>`;
            });
            h += '</tbody></table></div></div>';
        }

        const regimes = d.regime_tributario || [];
        if (regimes.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Regime tributário por ano</div>
                <div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Ano</th><th>Forma de tributação</th></tr></thead><tbody>`;
            regimes.slice().sort((a, b) => (b.ano || 0) - (a.ano || 0)).forEach(rt => {
                h += `<tr style="cursor:default;"><td>${esc(rt.ano)}</td><td>${esc(rt.forma_de_tributacao || '—')}</td></tr>`;
            });
            h += '</tbody></table></div></div>';
        }

        h += `<div style="font-size:11px;color:var(--p3-text-muted);padding:0 4px;">Fonte: BrasilAPI (dados públicos da Receita Federal).</div>`;
        return h;
    }
    async function buscarCnpjAcao() {
        const cnpj = document.getElementById('cip-input-cnpj').value.trim();
        const msg = document.getElementById('cip-status-msg');
        const resultado = document.getElementById('cip-resultado-cnpj');

        if (!cnpj) {
            msg.style.color = 'var(--p3-danger)';
            msg.textContent = 'Informe o CNPJ.';
            return;
        }
        if (!(await P3AtualizadorLocal.disponivel())) {
            document.getElementById('cip-aviso-servidor').style.display = 'block';
            return;
        }
        document.getElementById('cip-aviso-servidor').style.display = 'none';
        resultado.style.display = 'none';
        msg.textContent = '';
        executarBuscaEmAba('cnpj', 'cnpj:' + cnpj.replace(/\D/g, ''), '🏢 ' + _cnpjFormatar(cnpj), async () => {
            const r = await P3AtualizadorLocal.consultarCnpj(cnpj);
            if (!r.ok) throw new Error(r.erro || 'falha desconhecida.');
            if (!r.encontrado) return '<div class="cip-vazio">Nenhum CNPJ encontrado com esse número.</div>';
            return montarResultadoCnpjHtml(r.dados || {});
        });
    }

    // ────────────────────────────────────────────────────────────────
    // CABEÇALHO DA PESSOA
    // ────────────────────────────────────────────────────────────────
    // ────────────────────────────────────────────────────────────────
    // GALERIA DE FOTOS + LIGHTBOX — mostra TODAS as fotos encontradas
    // (não só a 1ª), cada uma clicável pra ampliar. Reaproveitada no
    // cabeçalho e na Visão Geral (mesmo HTML, tamanhos diferentes).
    // ────────────────────────────────────────────────────────────────
    function montarGaleriaFotosHtml(fotos, tamanhoPx) {
        if (!fotos || !fotos.length) {
            const fs = Math.round(tamanhoPx * 0.37);
            return `<div class="cip-foto-thumb" style="width:${tamanhoPx}px;height:${tamanhoPx}px;display:flex;align-items:center;justify-content:center;font-size:${fs}px;opacity:.4;cursor:default;">👤</div>`;
        }
        return fotos.map((f, i) => `<div class="cip-foto-thumb" style="width:${tamanhoPx}px;height:${tamanhoPx}px;" onclick="P3ConsultaPessoaAbrirFoto(${i})"><img src="${f}" alt="Foto ${i + 1}"></div>`).join('');
    }

    let LIGHTBOX_INDICE = 0;
    // Fotos de uma pessoa expandida na busca por nome; null = fotos da consulta ativa.
    let LIGHTBOX_FOTOS = null;
    function fotosLightbox() {
        return LIGHTBOX_FOTOS || (ULTIMO_RESULTADO && ULTIMO_RESULTADO.fotos) || [];
    }
    function atualizarLightbox() {
        const fotos = fotosLightbox();
        if (!fotos.length) return;
        document.getElementById('cip-lightbox-img').src = fotos[LIGHTBOX_INDICE];
        document.getElementById('cip-lightbox-contador').textContent = fotos.length > 1 ? `${LIGHTBOX_INDICE + 1} / ${fotos.length}` : '';
        const mostraNav = fotos.length > 1 ? 'flex' : 'none';
        document.getElementById('cip-lightbox-prev').style.display = mostraNav;
        document.getElementById('cip-lightbox-next').style.display = mostraNav;
    }
    function abrirLightbox(idx) {
        const fotos = fotosLightbox();
        if (!fotos.length) return;
        LIGHTBOX_INDICE = ((idx % fotos.length) + fotos.length) % fotos.length;
        atualizarLightbox();
        document.getElementById('cip-lightbox').classList.add('aberto');
    }
    function fecharLightbox() {
        document.getElementById('cip-lightbox').classList.remove('aberto');
    }
    function navegarLightbox(delta) {
        const fotos = fotosLightbox();
        if (!fotos.length) return;
        LIGHTBOX_INDICE = ((LIGHTBOX_INDICE + delta) % fotos.length + fotos.length) % fotos.length;
        atualizarLightbox();
    }
    document.addEventListener('keydown', function (e) {
        const lb = document.getElementById('cip-lightbox');
        if (!lb || !lb.classList.contains('aberto')) return;
        if (e.key === 'Escape') fecharLightbox();
        else if (e.key === 'ArrowLeft') navegarLightbox(-1);
        else if (e.key === 'ArrowRight') navegarLightbox(1);
    });
    window.P3ConsultaPessoaAbrirFoto = function (idx) { LIGHTBOX_FOTOS = null; abrirLightbox(idx); };
    // Abre uma foto avulsa (ex.: foto de parente da fonte complementar) no
    // mesmo lightbox — recebe a data URL já carregada.
    window.P3ConsultaPessoaAbrirFotoURL = function (url) { if (!url) return; LIGHTBOX_FOTOS = [url]; abrirLightbox(0); };
    window.P3ConsultaPessoaFecharLightbox = fecharLightbox;
    window.P3ConsultaPessoaNavegarLightbox = navegarLightbox;

    // ────────────────────────────────────────────────────────────────
    // LAYOUT — "ficha lateral" (30/08/2026, escolha do usuário entre 3
    // opções apresentadas: sidebar fixa com identidade+navegação à
    // esquerda, todas as seções empilhadas e ancoradas à direita — ver
    // artefato "Layouts da Ficha Policial"). Sem abas escondendo
    // conteúdo: tudo fica no DOM ao mesmo tempo, a navegação lateral só
    // rola até a âncora (por isso ligarEventosPainelAtivo/
    // inicializarMapaOcorrencias agora rodam sempre, não só "se a aba X
    // estiver ativa" — não existe mais aba ativa).
    // ────────────────────────────────────────────────────────────────
    function renderizarHeader(r) {
        const p = r.pessoa;
        document.getElementById('cip-side-nome').textContent = (p && p.nome) || '(nome não encontrado)';
        document.getElementById('cip-side-cpf').textContent = 'CPF ' + formatarCpf(r.cpf);
        document.getElementById('cip-side-foto').innerHTML = montarGaleriaFotosHtml((r.fotos || []).slice(0, 1), 96);

        const factsEl = document.getElementById('cip-side-facts');
        const linhas = [
            ['Nascimento', (p && p.dataNascimento) || '—'],
            ['Mãe', (p && p.mae) || '—'],
            ['Pai', (p && p.pai) || '—'],
            ['RG', (p && p.rg) || '—'],
            ['Alcunha', (p && p.alcunha) || '—'],
        ];
        factsEl.innerHTML = linhas.map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('');

        const alertasEl = document.getElementById('cip-side-alertas');
        const alertas = [];
        if (r.mandados && r.mandados.possuiMandado) alertas.push('🚨 Mandado de prisão ativo');
        if (r.pessoasEncontradas && r.pessoasEncontradas.length > 1) {
            alertas.push(`⚠️ ${r.pessoasEncontradas.length} registros — possível duplicidade`);
        }
        alertasEl.innerHTML = alertas.map(a => `<div class="cip-side-alerta">${esc(a)}</div>`).join('');
    }

    // ────────────────────────────────────────────────────────────────
    // SEÇÕES — cada item vira 1 link na navegação lateral + 1 bloco
    // ancorado na coluna principal (ver renderizarTudo abaixo).
    // ────────────────────────────────────────────────────────────────
    const DEFINICAO_ABAS = [
        { id: 'visaogeral', label: '📊 Visão Geral', contar: r => null },
        { id: 'cnh', label: '🪪 CNH', contar: r => r.cnh ? 1 : 0 },
        { id: 'vinculos', label: '👪 Vínculos', contar: r => ((r.pessoa && (r.pessoa.mae || r.pessoa.pai)) ? 1 : 0) + (r.vinculosOcorrencia || []).length + ((r.inteligencia && r.inteligencia.vinculos) || []).length + ((r.cadastroExtra && r.cadastroExtra.parentes) || []).length + ((r.cadastroExtra && r.cadastroExtra.colegas) || []).length },
        { id: 'arvore', label: '🌳 Árvore', contar: r => r.cadastroExtra ? (((r.cadastroExtra.parentes) || []).length + ((r.cadastroExtra.enderecos) || []).length + ((r.cadastroExtra.telefones) || []).length) : null },
        { id: 'enderecos', label: '📍 Endereços', contar: r => montarEnderecos(r).length },
        { id: 'ocorrencias', label: '🚓 Ocorrências', contar: r => (r.ocorrenciasPpe || []).length + (r.ocorrenciasPcAntigo || []).length + (r.ocorrenciasDespacho || []).length },
        { id: 'mandados', label: '⛓️ BNMP', contar: r => (r.mandados && r.mandados.possuiMandado) ? 1 : 0 },
        { id: 'processos', label: '⚖️ Processos', contar: r => (r.processos || []).length },
        { id: 'veiculos', label: '🚗 Veículos', contar: r => (r.veiculos || []).length },
        { id: 'inteligencia', label: '🕵️ Inteligência', contar: r => r.inteligencia ? 1 : 0 },
        { id: 'orcrim', label: '🎯 ORCRIM', contar: r => ((r.inteligencia && r.inteligencia.orcrim) || []).length },
        { id: 'relint', label: '📋 RELINT', contar: r => ((r.inteligencia && r.inteligencia.relint) || []).length },
        { id: 'timeline', label: '🕐 Linha do Tempo', contar: r => null },
        { id: 'fontes', label: '🔌 Fontes', contar: r => r.fontes.length },
    ];

    function renderizarTudo(r) {
        document.getElementById('cip-shell').style.display = 'flex';
        renderizarHeader(r);

        const navEl = document.getElementById('cip-side-nav');
        const mainEl = document.getElementById('cip-main');

        navEl.innerHTML = DEFINICAO_ABAS.map(a => {
            const n = a.contar(r);
            const badge = (n !== null) ? `<span class="cip-side-nav-badge">${n}</span>` : '';
            return `<a href="#cip-sec-${a.id}">${a.label}${badge}</a>`;
        }).join('');

        const renderers = {
            visaogeral: renderVisaoGeral, cnh: renderCnh, vinculos: renderVinculos,
            arvore: montarArvoreVinculosHtml,
            enderecos: renderEnderecos, ocorrencias: renderOcorrencias, mandados: renderMandados,
            processos: renderProcessos, veiculos: renderVeiculos, inteligencia: renderInteligencia,
            orcrim: renderOrcrim, relint: renderRelint,
            timeline: renderTimeline, fontes: renderFontes,
        };
        mainEl.innerHTML = DEFINICAO_ABAS.map(a => `
            <section class="cip-sec" id="cip-sec-${a.id}">
                <h3 class="cip-sec-header">${a.label}</h3>
                ${(renderers[a.id] || (() => ''))(r)}
            </section>
        `).join('');

        // Religa os cliques de detalhe/expand depois de re-renderizar (o innerHTML acima apaga listeners antigos)
        // — agora sempre, pra TODAS as seções (não existe mais "só a aba ativa": tudo está no DOM ao mesmo tempo).
        ligarEventosPainelAtivo(r);
        inicializarMapaOcorrencias(r);
    }

    // Devolve a mensagem de erro da etapa (ver r.fontes — "fonte" bate
    // com o nome usado em consulta_pessoa_service.py), ou null se ela
    // não rodou/deu certo. Usado pra avisar na tela QUANDO/POR QUE a 2ª
    // fonte de foto (Quimera) não trouxe nada, em vez de só sumir sem
    // explicação (pedido explícito do usuário, 29/08/2026: "verifique a
    // questão da limitação de busca da imagem do idseg").
    function _cipErroDaFonte(r, nomeFonte) {
        const f = (r.fontes || []).find(x => x.fonte === nomeFonte);
        return (f && !f.ok) ? (f.erro || 'falha desconhecida') : null;
    }

    // ────────────────────────────────────────────────────────────────
    // VISÃO GERAL
    // ────────────────────────────────────────────────────────────────
    function renderVisaoGeral(r) {
        const p = r.pessoa || {};
        const totalOcor = (r.ocorrenciasPpe || []).length + (r.ocorrenciasPcAntigo || []).length + (r.ocorrenciasDespacho || []).length;

        // Foto(s) + nome completo (pedido explícito do usuário) — TODAS
        // as fotos encontradas (não só a 1ª), cada uma clicável pra
        // ampliar (ver montarGaleriaFotosHtml/lightbox); sem foto
        // nenhuma, fica um espaço reservado em vez de não mostrar nada.
        let h = '<div class="cip-card" style="display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap;">';
        h += `<div style="display:flex;gap:8px;flex-wrap:wrap;max-width:460px;">${montarGaleriaFotosHtml(r.fotos, 140)}</div>`;
        h += `<div><div style="font-size:17px;font-weight:700;color:var(--p3-text);">${esc(p.nome || '(nome não encontrado)')}</div>
              <div style="font-size:12px;color:var(--p3-text-muted);margin-top:3px;">CPF ${esc(formatarCpf(r.cpf))}${p.dataNascimento ? ' · Nascimento ' + esc(p.dataNascimento) : ''}</div>
              ${r.fotos && r.fotos.length > 1 ? `<div style="font-size:11px;color:var(--p3-text-muted);margin-top:6px;">${r.fotos.length} fotos encontradas — clique pra ampliar</div>` : ''}</div>`;
        h += '</div>';

        const erroIdseg = _cipErroDaFonte(r, 'Foto (2ª fonte)');
        if (erroIdseg) {
            h += `<div class="cip-card" style="border-color:#f0d98a;background:#fff8e6;color:#8a6100;font-size:12px;">
                ⚠️ <b>2ª fonte de foto (Quimera) indisponível:</b> ${esc(erroIdseg)}
                <div style="margin-top:4px;">Renove o código de 6 dígitos em <b>🔑 Configurar acesso</b> — ele expira em poucas horas.</div>
            </div>`;
        } else if (r.fotoQuimera && r.fotoQuimera.consultado && !r.fotoQuimera.temFoto) {
            // INFORMA explicitamente quando não há foto (31/08/2026,
            // pedido explícito do usuário: "caso não haja foto registrada
            // informe") — antes disso, esse caso era IDÊNTICO na tela a
            // "nem consultou" (as duas situações mostravam nada). O
            // resultado final da consulta SÓ chega aqui depois que o
            // Quimera já respondeu (a consulta inteira é 1 stream que só
            // resolve no fim — ver consultarPessoaStream em
            // atualizador-local.js), então nunca mostra a tela "cedo
            // demais", antes do Quimera terminar de responder.
            const motivo = r.fotoQuimera.motivo === 'pessoa_nao_encontrada'
                ? 'esta pessoa não foi encontrada no cadastro do Quimera.'
                : 'a pessoa foi encontrada no Quimera, mas não tem foto cadastrada lá.';
            h += `<div class="cip-card" style="font-size:12px;color:var(--p3-text-muted);">
                ℹ️ <b>2ª fonte de foto (Quimera) consultada:</b> ${motivo}
            </div>`;
        }

        const kpis = [
            ['🚓', totalOcor, 'Ocorrências'],
            ['⚖️', (r.processos || []).length, 'Processos'],
            ['🚗', (r.veiculos || []).length, 'Veículos (via ocorrências)'],
            ['📍', montarEnderecos(r).length, 'Endereços'],
            ['🔌', r.fontes.filter(f => f.ok).length + '/' + r.fontes.length, 'Etapas concluídas'],
        ];
        h += '<div class="cip-card"><div class="cip-card-titulo">Resumo</div>';
        h += '<div style="display:flex;gap:14px;flex-wrap:wrap;">';
        kpis.forEach(([ic, n, l]) => {
            h += `<div style="flex:1;min-width:140px;background:var(--p3-bg);border-radius:8px;padding:12px 16px;">
                <div style="font-size:22px;">${ic}</div>
                <div style="font-size:22px;font-weight:800;color:var(--p3-blue-700);">${n}</div>
                <div style="font-size:11px;color:var(--p3-text-muted);text-transform:uppercase;">${esc(l)}</div>
            </div>`;
        });
        h += '</div></div>';
        if (r._enriqStatus === 'carregando') {
            h += `<div class="cip-card" style="border-color:#bcd3f0;background:#eef5ff;color:#1c4e86;font-size:12.5px;">
                🔎 <b>Buscando dados cadastrais complementares…</b> aparecem aqui (e em Vínculos/Endereços) assim que ficarem prontos — pode levar alguns segundos.
            </div>`;
        }
        if (r._enriqStatus === 'precisa_ativar') {
            h += `<div class="cip-card" id="cip-card-ativar" style="border-color:#f0d98a;background:#fff8e6;color:#8a6100;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
                    <div>
                        <div style="font-weight:700;">Dados cadastrais complementares — ativação necessária</div>
                        <div style="font-size:11.5px;margin-top:3px;">A fonte complementar precisa de uma autorização (abre uma janela de login só desta vez). Depois as próximas consultas trazem os dados automaticamente.</div>
                    </div>
                    <button type="button" id="cip-btn-ativar-enriq" style="padding:8px 16px;border:none;border-radius:6px;background:var(--p3-blue-700);color:#fff;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;">🔓 Ativar</button>
                </div>
            </div>`;
        }
        h += montarCadastroComplementarHtml(r);
        h += `<div class="cip-card" style="font-size:12.5px;color:var(--p3-text-muted);">
            Este painel é <strong>informativo e investigativo</strong> — mostra quantidade de ocorrências e
            relações encontradas, não representa risco/culpabilidade nem conclusão automática.
        </div>`;
        return h;
    }

    // Dados cadastrais complementares (fonte adicional) — aparecem como
    // parte natural da Visão Geral, sem identificação de origem.
    function montarCadastroComplementarHtml(r) {
        const ex = r.cadastroExtra;
        if (!ex) return '';
        const p = ex.pessoa || {};
        const linhas = [];
        const kv = (rot, val) => { if (val != null && String(val).trim() && String(val) !== 'null') linhas.push([rot, val]); };
        kv('Nome da mãe', p.mae); kv('Nome do pai', p.pai);
        kv('Situação cadastral (CPF)', p.situacaoCadastral);
        kv('Sexo', p.sexo === 'M' ? 'Masculino' : p.sexo === 'F' ? 'Feminino' : p.sexo);
        kv('RG', p.rg); kv('Título de eleitor', p.tituloEleitor);
        kv('Estado civil', p.estadoCivil); kv('Nacionalidade', p.nacionalidade);
        kv('Escolaridade', p.escolaridade); kv('Profissão', p.profissao);
        kv('Renda estimada', p.rendaEstimada);
        kv('PEP (pessoa exposta politicamente)', p.pep === true ? 'Sim' : (p.pep === false ? 'Não' : null));
        if (ex.documentos) { kv('PIS/PASEP', ex.documentos.pis); kv('NIS', ex.documentos.nis); kv('CTPS', ex.documentos.ctps); }
        if (ex.obito && ex.obito.falecido) kv('Óbito', '† Falecido' + (ex.obito.data ? ' em ' + ex.obito.data : ''));

        let h = '';
        if (linhas.length) {
            h += '<div class="cip-card"><div class="cip-card-titulo">Dados cadastrais complementares</div><div class="cip-kv">'
                + linhas.map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('') + '</div></div>';
        }

        // Acompanhamento de alterações cadastrais (monitoramento periódico).
        const cpfAcomp = String(r.cpf || '').replace(/\D/g, '');
        if (cpfAcomp.length === 11) {
            h += `<div class="cip-card" style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
                <div>
                    <div class="cip-card-titulo" style="margin:0;">Acompanhar alterações cadastrais</div>
                    <div style="font-size:11.5px;color:var(--p3-text-muted);margin-top:3px;">Reverifica este CPF periodicamente e avisa quando algo mudar (endereço, telefone, vínculos…).</div>
                </div>
                <button type="button" id="cip-btn-acompanhar" data-cpf="${cpfAcomp}" style="padding:8px 14px;border:none;border-radius:6px;background:var(--p3-blue-700);color:#fff;font-size:12px;font-weight:600;cursor:pointer;white-space:nowrap;">🔔 Acompanhar</button>
            </div>`;
        }

        // Contatos — telefones (com WhatsApp) e e-mails.
        const tels = ex.telefones || [], mails = ex.emails || [];
        if (tels.length || mails.length) {
            h += '<div class="cip-card"><div class="cip-card-titulo">Contatos</div>';
            if (tels.length) {
                h += '<div style="margin-bottom:' + (mails.length ? '10px' : '0') + ';">';
                tels.forEach(t => {
                    const extras = [t.tipo, t.operadora, t.whatsapp ? '🟢 WhatsApp' : '', t.bloqueado ? 'bloqueado' : ''].filter(Boolean).map(esc).join(' · ');
                    h += `<div style="font-size:13px;padding:3px 0;">📞 <b>${esc(t.numero)}</b>${extras ? ` <span style="font-size:11px;color:var(--p3-text-muted);">${extras}</span>` : ''}</div>`;
                });
                h += '</div>';
            }
            if (mails.length) {
                mails.forEach(m => {
                    h += `<div style="font-size:13px;padding:3px 0;">✉️ ${esc(m.email)}${m.score != null ? ` <span style="font-size:11px;color:var(--p3-text-muted);">confiança ${esc(m.score)}</span>` : ''}</div>`;
                });
            }
            h += '</div>';
        }

        // Vínculos empregatícios (RAIS).
        const emps = ex.empregos || [];
        if (emps.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Vínculos empregatícios — ${emps.length}</div>`;
            emps.forEach((e, i) => {
                const periodo = [e.admissao ? 'desde ' + e.admissao : '', e.desligamento ? 'até ' + e.desligamento : (e.ativo ? '(ativo)' : '')].filter(Boolean).join(' ');
                h += `<div style="padding:7px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                    <div style="font-size:13px;">🏢 <b>${esc(e.empregador || '—')}</b>${e.cargo ? ' — ' + esc(e.cargo) : ''}</div>
                    <div style="font-size:11px;color:var(--p3-text-muted);">${esc(periodo)}${e.cnpj ? ' · CNPJ ' + esc(e.cnpj) : ''}</div>
                </div>`;
            });
            h += '</div>';
        }

        // PIX / contas bancárias.
        const pix = (ex.pix || []).filter(k => k.banco || k.chave);
        if (pix.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Chaves PIX / bancos — ${pix.length}</div>`;
            pix.forEach((k, i) => {
                const d = [k.banco, k.agencia ? 'ag. ' + k.agencia : '', k.conta ? 'conta ' + k.conta : '', k.chave ? 'chave ' + k.chave : '', k.tipo].filter(Boolean).map(esc).join(' · ');
                h += `<div style="font-size:12.5px;padding:4px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">🏦 ${d}</div>`;
            });
            h += '</div>';
        }

        // Declarações de Imposto de Renda.
        const ir = ex.ir || [];
        if (ir.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Declarações de IR — ${ir.length}</div>`;
            ir.forEach((d, i) => {
                h += `<div style="font-size:12.5px;padding:4px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}"><b>${esc(d.ano)}:</b> ${esc(d.situacao || '—')}${d.banco ? ' · ' + esc(d.banco) : ''}</div>`;
            });
            h += '</div>';
        }

        // Servidor público.
        const serv = ex.servidor || [];
        if (serv.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Vínculo com o serviço público — ${serv.length}</div>`;
            serv.forEach((s, i) => {
                const d = s.detalhes || {};
                const resumo = [d['Cargo'] || d['Funcao'], d['Org lotacao'], d['Situacao'], d['Uf']].filter(Boolean).map(esc).join(' · ');
                h += `<div style="font-size:12.5px;padding:4px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">👮 ${resumo}</div>`;
            });
            h += '</div>';
        }
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // CNH
    // ────────────────────────────────────────────────────────────────
    function renderCnh(r) {
        if (!r.cnh) return '<div class="cip-vazio">Nenhum dado de CNH encontrado pra este CPF.</div>';
        const h = Object.entries(r.cnh).map(([k, v]) =>
            `<div><b>${esc(k)}:</b> ${esc(v || '—')}</div>`).join('');
        return `<div class="cip-card"><div class="cip-card-titulo">CNH</div>
            <div class="cip-kv">${h}</div></div>`;
    }

    // Diagrama de rede simples (SVG puro, sem biblioteca externa) —
    // pessoa consultada no centro, vínculos cadastrados no Supabase ao
    // redor, ligados por linha com o tipo do vínculo. Pedido explícito
    // do usuário (29/08/2026): "vínculos... em modelo de rede".
    //
    // CORREÇÃO (29/08/2026, relatado pelo usuário: "não está clicável e
    // não consigo ver os detalhes que eu pedi como estava anteriormente.
    // ao invés de arvore faça como uma rede"):
    //   1) Espaçamento angular UNIFORME (2π/n) fazia 2 vínculos caírem
    //      exatamente em lados opostos (linha reta vertical) — visual de
    //      "árvore"/organograma, não de rede. Trocado pelo ÂNGULO DE
    //      OURO (~137,5°), técnica de distribuição orgânica (mesma usada
    //      em phyllotaxis) que nunca cai em posições simétricas/opostas,
    //      não importa o total de nós.
    //   2) Só nós com CPF eram clicáveis (iam direto pra outra consulta,
    //      sem mostrar nada antes) — agora TODOS os nós são clicáveis e
    //      abrem um cartão de detalhe (nome completo, CPF, RG, data de
    //      nasc., mãe, pai, tipo/subtipo do vínculo, nível de confiança,
    //      observação — ver buscar_vinculos_pessoa em supabase_intel.py,
    //      que agora devolve todos esses campos, não só nome/cpf/tipo).
    //      Consultar o CPF vira uma ação EXPLÍCITA dentro do cartão (botão
    //      "🔍 Consultar este CPF"), só quando há CPF.
    function primeiroNome(nomeCompleto) {
        return String(nomeCompleto || '').trim().split(/\s+/)[0] || '?';
    }
    const _CIP_ANGULO_OURO = 2.399963229728653; // ~137,5° em radianos
    function montarRedeVinculosHtml(nomeCentral, vinculos) {
        if (!vinculos || !vinculos.length) return '';
        const n = vinculos.length;
        const W = 640, H = Math.max(340, 130 + n * 42);
        const cx = W / 2, cy = H / 2;
        const R = Math.min(W, H) / 2 - 90;
        let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;max-height:520px;display:block;" xmlns="http://www.w3.org/2000/svg">`;
        vinculos.forEach((v, i) => {
            const ang = i * _CIP_ANGULO_OURO;
            const x = cx + R * Math.cos(ang), y = cy + R * Math.sin(ang);
            const mx = cx + (R * 0.55) * Math.cos(ang), my = cy + (R * 0.55) * Math.sin(ang);
            svg += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="var(--p3-border)" stroke-width="1.5" />`;
            svg += `<rect x="${mx - 36}" y="${my - 9}" width="72" height="18" rx="9" fill="var(--p3-bg)" />`;
            svg += `<text x="${mx}" y="${my + 4}" text-anchor="middle" font-size="9" fill="var(--p3-text-muted)">${esc((v.tipo || 'vínculo').slice(0, 14))}</text>`;
        });
        svg += `<circle cx="${cx}" cy="${cy}" r="34" fill="var(--p3-blue-700)" /><text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="10" font-weight="700" fill="#fff">${esc(primeiroNome(nomeCentral))}</text>`;
        vinculos.forEach((v, i) => {
            const ang = i * _CIP_ANGULO_OURO;
            const x = cx + R * Math.cos(ang), y = cy + R * Math.sin(ang);
            svg += `<g class="cip-rede-no" data-idx="${i}" style="cursor:pointer;">
                <title>${esc(v.nome)} — clique pra ver os detalhes</title>
                <circle cx="${x}" cy="${y}" r="26" fill="var(--p3-surface)" stroke="var(--p3-border)" stroke-width="1.5" />
                <text x="${x}" y="${y + 4}" text-anchor="middle" font-size="9" fill="var(--p3-text)">${esc(primeiroNome(v.nome).slice(0, 10))}</text>
            </g>`;
        });
        svg += '</svg>';
        return `<div>${svg}<div id="cip-rede-detalhe" style="margin-top:8px;padding:12px 14px;border:1px dashed var(--p3-border);border-radius:8px;font-size:12px;color:var(--p3-text-muted);">👆 Clique num nome do diagrama pra ver os detalhes do vínculo.</div></div>`;
    }

    // Cartão de detalhe mostrado abaixo do diagrama ao clicar num nó —
    // ver montarRedeVinculosHtml acima e a religação de clique em
    // ligarEventosPainelAtivo.
    function montarDetalheNoRedeHtml(v) {
        const cpfLimpo = limparCpf(v.cpf);
        let h = '<div>';
        h += `<div style="font-weight:700;font-size:14px;color:var(--p3-text);margin-bottom:6px;">${esc(v.nome || 'Sem nome')}</div>`;
        h += montarHtmlDetalheCampos({
            'CPF': cpfLimpo ? formatarCpf(cpfLimpo) : 'Não informado',
            'RG': v.rg,
            'Data de nascimento': v.dataNascimento,
            'Mãe': v.mae,
            'Pai': v.pai,
            'Tipo de vínculo': [v.tipo, v.subtipo].filter(Boolean).join(' — '),
            'Nível de confiança': v.nivelConfianca,
            'Observação': v.observacao,
        });
        if (cpfLimpo) {
            h += `<button type="button" class="cip-rede-btn-consultar" data-cpf="${esc(cpfLimpo)}"
                style="margin-top:10px;padding:7px 14px;border:none;border-radius:6px;background:var(--p3-blue-700);color:#fff;font-size:12.5px;font-weight:600;cursor:pointer;">
                🔍 Consultar este CPF
            </button>`;
        } else {
            h += '<div style="font-size:11px;color:var(--p3-text-muted);margin-top:8px;">Sem CPF cadastrado — não é possível abrir a consulta completa dessa pessoa.</div>';
        }
        h += '</div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // MODAL DE ENDEREÇO — mapa + rede de pessoas (30/08/2026, pedido
    // explícito do usuário: "crie... um mapa em modal com o endereço e
    // todas as pessoas vinculadas em nós", depois ajustado pra incluir
    // TODAS as pessoas que bateram no mesmo endereço aproximado, não só
    // a pessoa consultada — ver buscar_enderecos_aproximados_pessoa em
    // supabase_intel.py. Reaproveita o MESMO padrão de rede (ângulo de
    // ouro) de montarRedeVinculosHtml acima, só que o nó central é o
    // 📍 endereço em vez da pessoa, e o mapa é o mesmo Leaflet da aba
    // Ocorrências (ver carregarLeafletSeNecessario/inicializarMapaOcorrencias
    // mais abaixo no arquivo).
    // ────────────────────────────────────────────────────────────────
    let CIP_ENDERECO_MODAL_ATUAL = null;
    function montarRedeEnderecoHtml(pessoas) {
        if (!pessoas || !pessoas.length) {
            return '<div style="font-size:12px;color:var(--p3-text-muted);">Nenhuma pessoa encontrada nesse endereço.</div>';
        }
        const n = pessoas.length;
        const W = 640, H = Math.max(320, 120 + n * 40);
        const cx = W / 2, cy = H / 2;
        const R = Math.min(W, H) / 2 - 80;
        let svg = `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;max-height:460px;display:block;" xmlns="http://www.w3.org/2000/svg">`;
        pessoas.forEach((p, i) => {
            const ang = i * _CIP_ANGULO_OURO;
            const x = cx + R * Math.cos(ang), y = cy + R * Math.sin(ang);
            svg += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="var(--p3-border)" stroke-width="1.5" />`;
        });
        svg += `<circle cx="${cx}" cy="${cy}" r="30" fill="var(--p3-blue-700)" /><text x="${cx}" y="${cy + 6}" text-anchor="middle" font-size="18">📍</text>`;
        pessoas.forEach((p, i) => {
            const ang = i * _CIP_ANGULO_OURO;
            const x = cx + R * Math.cos(ang), y = cy + R * Math.sin(ang);
            svg += `<g class="cip-rede-no cip-rede-endereco-no" data-idx="${i}" style="cursor:pointer;">
                <title>${esc(p.nome)} — clique pra ver os detalhes</title>
                <circle cx="${x}" cy="${y}" r="26" fill="var(--p3-surface)" stroke="var(--p3-border)" stroke-width="1.5" />
                <text x="${x}" y="${y + 4}" text-anchor="middle" font-size="9" fill="var(--p3-text)">${esc(primeiroNome(p.nome).slice(0, 10))}</text>
            </g>`;
        });
        svg += '</svg>';
        return `<div>${svg}<div id="cip-me-detalhe" style="margin-top:8px;padding:12px 14px;border:1px dashed var(--p3-border);border-radius:8px;font-size:12px;color:var(--p3-text-muted);">👆 Clique num nome do diagrama pra ver os detalhes.</div></div>`;
    }

    function _cipMontarDetalhePessoaEndereco(p) {
        const cpfLimpo = limparCpf(p.cpf);
        let h = `<div style="font-weight:700;font-size:14px;color:var(--p3-text);margin-bottom:6px;">${esc(p.nome || 'Sem nome')}</div>`;
        h += montarHtmlDetalheCampos({
            'CPF': cpfLimpo ? formatarCpf(cpfLimpo) : 'Não informado',
            'Encontrado por': p.correspondenciaPor,
            'Tipo de denúncia': p.tipoDenuncia,
            'Data da denúncia': p.dataDenuncia,
        });
        if (cpfLimpo) {
            h += `<button type="button" class="cip-rede-btn-consultar" data-cpf="${esc(cpfLimpo)}"
                style="margin-top:10px;padding:7px 14px;border:none;border-radius:6px;background:var(--p3-blue-700);color:#fff;font-size:12.5px;font-weight:600;cursor:pointer;">
                🔍 Consultar este CPF
            </button>`;
        } else {
            h += '<div style="font-size:11px;color:var(--p3-text-muted);margin-top:8px;">Sem CPF cadastrado — não é possível abrir a consulta completa dessa pessoa.</div>';
        }
        return h;
    }

    function abrirModalEndereco(e) {
        CIP_ENDERECO_MODAL_ATUAL = e;
        document.getElementById('cip-me-titulo').textContent = e.endereco || 'Endereço';
        document.getElementById('cip-me-rede').innerHTML = montarRedeEnderecoHtml(e.pessoas);
        document.getElementById('cip-modal-endereco').classList.add('aberto');

        const mapaEl = document.getElementById('cip-me-mapa');
        const lat = _parseCoordBr(e.latitude), lng = _parseCoordBr(e.longitude);
        if (lat !== null && lng !== null) {
            mapaEl.style.cssText = 'height:280px;border-radius:10px;margin-bottom:14px;';
            carregarLeafletSeNecessario(() => {
                mapaEl.innerHTML = '';
                const mapa = L.map('cip-me-mapa').setView([lat, lng], 16);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution: '© OpenStreetMap' }).addTo(mapa);
                L.marker([lat, lng]).addTo(mapa).bindPopup(esc(e.endereco)).openPopup();
                setTimeout(() => mapa.invalidateSize(), 80); // modal recém aberto — tamanho pode vir errado sem isso
            });
        } else {
            mapaEl.innerHTML = 'Sem coordenadas cadastradas pra este endereço.';
            mapaEl.style.cssText = 'height:120px;border-radius:10px;margin-bottom:14px;display:flex;align-items:center;justify-content:center;background:var(--p3-bg);color:var(--p3-text-muted);font-size:12.5px;text-align:center;padding:0 20px;';
        }

        document.querySelectorAll('.cip-rede-endereco-no').forEach(no => {
            no.addEventListener('click', () => {
                const i = Number(no.dataset.idx);
                const p = ((CIP_ENDERECO_MODAL_ATUAL && CIP_ENDERECO_MODAL_ATUAL.pessoas) || [])[i];
                const detalheEl = document.getElementById('cip-me-detalhe');
                if (!detalheEl || !p) return;
                detalheEl.style.border = 'none';
                detalheEl.innerHTML = _cipMontarDetalhePessoaEndereco(p);
                const btnConsultar = detalheEl.querySelector('.cip-rede-btn-consultar');
                if (btnConsultar) btnConsultar.addEventListener('click', () => P3ConsultaPessoaAbrirCpf(btnConsultar.dataset.cpf));
            });
        });
    }
    function fecharModalEndereco() {
        document.getElementById('cip-modal-endereco').classList.remove('aberto');
    }
    window.P3ConsultaPessoaFecharModalEndereco = fecharModalEndereco;

    // Agrupa vínculos de ocorrência pelo papel (campo "Envolvimento" do
    // próprio CAD) — 01/09/2026, pedido explícito do usuário: "vinculos
    // (ocorrências) esses vinculos são os descritos nas ocorrências:
    // vítima, testemunha, autor, outros, condutor do veiculo". O CAD não
    // garante que o texto exato seja sempre uma dessas 5 palavras (pode
    // vir "Autor(a)", "Condutor do Veículo", etc.), então a ordenação
    // abaixo só usa essa lista como PRIORIDADE de exibição (por
    // correspondência parcial, sem acento) — o rótulo original do CAD é
    // sempre preservado no título do grupo, nunca reescrito/adivinhado.
    const _PRIORIDADE_ENVOLVIMENTO = ['VITIMA', 'TESTEMUNHA', 'AUTOR', 'CONDUTOR', 'OUTROS'];
    function _cipSemAcento(s) {
        return String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
    }
    function _cipPrioridadeEnvolvimento(tipo) {
        const norm = _cipSemAcento(tipo) || 'OUTROS';
        const idx = _PRIORIDADE_ENVOLVIMENTO.findIndex(p => norm.includes(p));
        return idx === -1 ? _PRIORIDADE_ENVOLVIMENTO.length : idx;
    }
    function montarVinculosOcorrenciaAgrupadosHtml(vinculosOc) {
        const grupos = new Map(); // rótulo original do CAD -> [vínculos]
        vinculosOc.forEach(v => {
            const rotulo = v.tipoEnvolvimento || 'Outros';
            if (!grupos.has(rotulo)) grupos.set(rotulo, []);
            grupos.get(rotulo).push(v);
        });
        const rotulosOrdenados = Array.from(grupos.keys()).sort((a, b) => {
            const dif = _cipPrioridadeEnvolvimento(a) - _cipPrioridadeEnvolvimento(b);
            return dif !== 0 ? dif : a.localeCompare(b, 'pt-BR');
        });
        let h = '';
        rotulosOrdenados.forEach(rotulo => {
            const lista = grupos.get(rotulo);
            h += `<div class="cip-vinculos-grupo" style="margin-bottom:14px;">
                <div style="font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;color:var(--p3-text-muted);margin-bottom:6px;">${esc(rotulo)} — ${lista.length}</div>
                <div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Nome completo</th><th>CPF</th><th>Nº COP</th><th>Data</th><th>Tipificação</th></tr></thead><tbody>`;
            lista.forEach(v => {
                const clicavel = !!v.cpf;
                h += `<tr ${clicavel ? `onclick="P3ConsultaPessoaAbrirCpf('${v.cpf}')" title="Clique pra consultar essa pessoa"` : 'style="cursor:default;" title="CPF não disponível"'}>
                    <td>${clicavel ? `<span class="cip-pessoa-link">${esc(v.nome)}</span>` : esc(v.nome)}</td>
                    <td style="white-space:nowrap;">${v.cpf ? esc(formatarCpf(limparCpf(v.cpf))) : '—'}</td>
                    <td>${esc(v.numeroOcorrencia || '—')}</td>
                    <td style="white-space:nowrap;">${esc(v.data || '—')}</td>
                    <td>${esc(v.tipificacao || '—')}</td>
                </tr>`;
            });
            h += '</tbody></table></div></div>';
        });
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // VÍNCULOS — filiação (mãe/pai, ver nota de simplificação no topo do
    // arquivo — sem CPF, não clicável) + vínculos por OCORRÊNCIA (outras
    // pessoas na(s) mesma(s) ocorrência(s), com CPF — essas sim
    // clicáveis, ver P3ConsultaPessoaAbrirCpf), agrupados por papel
    // (Vítima/Testemunha/Autor/Condutor/Outros, ver
    // montarVinculosOcorrenciaAgrupadosHtml) + vínculos CADASTRADOS no
    // Supabase (rede/árvore, ver montarRedeVinculosHtml).
    // ────────────────────────────────────────────────────────────────
    function renderVinculos(r) {
        const p = r.pessoa;
        const vinculosOc = r.vinculosOcorrencia || [];
        let h = '';

        if (p && (p.mae || p.pai)) {
            // Mãe/pai clicáveis (30/08/2026, pedido explícito do usuário)
            // — o CAD não devolve o CPF deles, só o nome, então o clique
            // busca essa pessoa PELO NOME (ver buscarEAbrirPorNome) em vez
            // de abrir direto por CPF — se achar 1 só com CPF, já abre a
            // consulta completa; se achar mais de 1 (homônimos), mostra a
            // lista pra escolher.
            h += '<div class="cip-card"><div class="cip-card-titulo">Filiação</div><div class="cip-kv">';
            if (p.mae) h += `<div><b>Mãe:</b> <span class="cip-pessoa-link" onclick="P3ConsultaPessoaAbrirPorNome('${esc(p.mae).replace(/'/g, "\\'")}')" title="Buscar essa pessoa pelo nome">${esc(p.mae)}</span></div>`;
            if (p.pai) h += `<div><b>Pai:</b> <span class="cip-pessoa-link" onclick="P3ConsultaPessoaAbrirPorNome('${esc(p.pai).replace(/'/g, "\\'")}')" title="Buscar essa pessoa pelo nome">${esc(p.pai)}</span></div>`;
            h += '</div><p style="font-size:11.5px;color:var(--p3-text-muted);margin-top:10px;">O CAD não devolve o CPF da mãe/pai — clicar no nome faz uma busca por nome (pode haver homônimos).</p></div>';
        }

        if (vinculosOc.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Vínculos por ocorrência — ${vinculosOc.length}</div>
                <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                    Pessoas que apareceram na(s) mesma(s) ocorrência(s) que esta, agrupadas pelo papel que tiveram
                    (Envolvimento, campo do próprio CAD) — linhas com CPF são clicáveis pra consultar a pessoa
                    diretamente. Só cobre as ocorrências que já tiveram o detalhe carregado automaticamente (as
                    mais recentes).
                </p>`;
            h += montarVinculosOcorrenciaAgrupadosHtml(vinculosOc);
            h += '</div>';
        }

        const vinculosSb = (r.inteligencia && r.inteligencia.vinculos) || [];
        if (vinculosSb.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Vínculos cadastrados — ${vinculosSb.length}</div>
                <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                    Já investigados e registrados pela própria unidade — clique num nome com CPF pra consultar essa
                    pessoa.
                </p>
                ${montarRedeVinculosHtml((r.pessoa && r.pessoa.nome) || esc(formatarCpf(r.cpf)), vinculosSb)}
            </div>`;
        }

        h += montarParentesHtml(r);
        h += montarColegasHtml(r);

        if (!h) return '<div class="cip-vazio">Nenhum vínculo encontrado.</div>';
        return h;
    }

    // Parentes/vínculos familiares da fonte complementar — com CPF
    // clicável (abre a consulta da pessoa) e foto (abre no lightbox).
    // ────────────────────────────────────────────────────────────────
    // ÁRVORE DE VÍNCULOS — grafo horizontal (pessoa central → categorias →
    // nós), no estilo da fonte complementar. Dimensões em pixels + canvas
    // rolável (scroll horizontal/vertical), cards em HTML (foreignObject).
    // ────────────────────────────────────────────────────────────────
    function montarArvoreVinculosHtml(r) {
        const ex = r.cadastroExtra;
        if (!ex) {
            if (r._enriqStatus === 'carregando') return '<div class="cip-vazio">🔎 Montando a árvore assim que os dados complementares chegarem…</div>';
            return '<div class="cip-vazio">Sem dados complementares para montar a árvore.</div>';
        }
        // Monta as categorias com seus nós (só as que têm dados).
        const cats = [];
        const parentes = (ex.parentes || []).map(p => ({
            titulo: p.nome || '(sem nome)',
            sub: ((p.descricao || p.tipo || 'vínculo')) + (p.inferido ? ' (inferido)' : ''),
            info: p.cpf ? formatarCpf(String(p.cpf).replace(/\D/g, '')) : '',
            foto: p.foto, cpf: p.cpf && String(p.cpf).replace(/\D/g, '').length === 11 ? String(p.cpf).replace(/\D/g, '') : '',
        }));
        if (parentes.length) cats.push({ nome: 'Família e domicílio', cor: '#2e6be6', itens: parentes });
        const ends = (ex.enderecos || []).map(e => ({ titulo: e.endereco, sub: e.principal ? 'principal' : '', info: e.data ? ('atualizado ' + e.data) : '' }));
        if (ends.length) cats.push({ nome: 'Endereços', cor: '#0b7285', itens: ends });
        const tels = (ex.telefones || []).map(t => ({ titulo: t.numero, sub: [t.tipo, t.whatsapp ? 'WhatsApp' : ''].filter(Boolean).join(' · '), info: t.operadora || '' }));
        if (tels.length) cats.push({ nome: 'Telefones', cor: '#2b8a3e', itens: tels });
        const mails = (ex.emails || []).map(m => ({ titulo: m.email, sub: '', info: '' }));
        if (mails.length) cats.push({ nome: 'E-mails', cor: '#862e9c', itens: mails });
        const trab = [].concat(
            (ex.colegas || []).map(c => ({ titulo: c.nome || '—', sub: c.relacao || 'colega', info: c.empresa || '', cpf: c.cpf && String(c.cpf).replace(/\D/g, '').length === 11 ? String(c.cpf).replace(/\D/g, '') : '' })),
            (ex.empregos || []).map(e => ({ titulo: e.empregador || '—', sub: 'emprego', info: [e.admissao, e.desligamento].filter(Boolean).join(' → ') }))
        );
        if (trab.length) cats.push({ nome: 'Trabalho', cor: '#e8590c', itens: trab });
        const pix = (ex.pix || []).filter(k => k.banco || k.chave).map(k => ({ titulo: k.banco || 'PIX', sub: k.agencia ? ('ag. ' + k.agencia) : '', info: k.chave || '' }));
        if (pix.length) cats.push({ nome: 'Bancos / PIX', cor: '#5f3dc4', itens: pix });

        if (!cats.length) return '<div class="cip-vazio">Sem vínculos complementares para montar a árvore.</div>';

        // Layout em pixels.
        const CARDW = 210, CARDH = 50, GAPY = 14, CATX = 300, LEAFX = 560, CENTERX = 24;
        const TOT = cats.reduce((s, c) => s + c.itens.length, 0);
        const H = Math.max(360, TOT * (CARDH + GAPY) + 40);
        const W = LEAFX + CARDW + 40;
        let y = 30;
        const posCats = [];
        let svg = '';
        cats.forEach(cat => {
            const ys = [];
            cat.itens.forEach(it => {
                const cy = y + CARDH / 2;
                ys.push(cy);
                it._y = cy;
                y += CARDH + GAPY;
            });
            cat._y = ys.reduce((a, b) => a + b, 0) / ys.length;
            y += 10;
            posCats.push(cat);
        });
        const centerY = H / 2;
        const curva = (x1, y1, x2, y2, cor) => `<path d="M ${x1} ${y1} C ${(x1 + x2) / 2} ${y1}, ${(x1 + x2) / 2} ${y2}, ${x2} ${y2}" fill="none" stroke="${cor}" stroke-width="1.5" opacity="0.5" />`;
        // conectores centro→categoria e categoria→folhas
        cats.forEach(cat => {
            svg += curva(CENTERX + 150, centerY, CATX, cat._y, cat.cor);
            cat.itens.forEach(it => { svg += curva(CATX + 150, cat._y, LEAFX, it._y, cat.cor); });
        });
        // card central
        svg += `<foreignObject x="${CENTERX}" y="${centerY - 34}" width="170" height="68">
            <div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;height:100%;background:#0f2742;color:#fff;border-radius:10px;padding:8px 10px;font:600 12px/1.25 Arial,sans-serif;display:flex;flex-direction:column;justify-content:center;">
                <div style="font-size:10px;opacity:.7;">Consultado</div>
                <div style="font-weight:700;">${esc(primeiroNome((r.pessoa && r.pessoa.nome) || '').slice(0, 22) || formatarCpf(r.cpf))}</div>
                <div style="font-size:10px;opacity:.8;">${esc(formatarCpf(r.cpf))}</div>
            </div></foreignObject>`;
        // pills de categoria
        cats.forEach(cat => {
            svg += `<foreignObject x="${CATX}" y="${cat._y - 16}" width="150" height="32">
                <div xmlns="http://www.w3.org/1999/xhtml" style="box-sizing:border-box;height:100%;background:${cat.cor}1a;border:1px solid ${cat.cor}55;color:${cat.cor};border-radius:16px;padding:0 12px;font:700 11px/1 Arial,sans-serif;display:flex;align-items:center;justify-content:space-between;gap:6px;">
                    <span>${esc(cat.nome)}</span><span style="background:${cat.cor};color:#fff;border-radius:10px;padding:1px 7px;font-size:10px;">${cat.itens.length}</span>
                </div></foreignObject>`;
        });
        // cards folha
        cats.forEach(cat => {
            cat.itens.forEach(it => {
                const click = it.cpf ? `onclick=\"P3ConsultaPessoaAbrirCpf('${it.cpf}')\" style=\"cursor:pointer;\"` : '';
                const fotoHtml = it.foto ? `<img src=\"${it.foto}\" style=\"width:34px;height:34px;border-radius:6px;object-fit:cover;flex:0 0 auto;\"/>` : '';
                svg += `<foreignObject x="${LEAFX}" y="${it._y - CARDH / 2}" width="${CARDW}" height="${CARDH}">
                    <div xmlns="http://www.w3.org/1999/xhtml" ${click} title="${esc(it.titulo)}" style="box-sizing:border-box;height:100%;background:var(--p3-surface,#fff);border:1px solid ${cat.cor}55;border-left:3px solid ${cat.cor};border-radius:8px;padding:5px 9px;font:400 11px/1.2 Arial,sans-serif;display:flex;align-items:center;gap:8px;overflow:hidden;">
                        ${fotoHtml}
                        <div style="min-width:0;flex:1;">
                            <div style="font-weight:700;color:#1b3350;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(it.titulo)}</div>
                            <div style="font-size:10px;color:#6b7684;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc([it.sub, it.info].filter(Boolean).join(' · '))}</div>
                        </div>
                    </div></foreignObject>`;
            });
        });
        return `<div class="cip-card">
            <div style="display:flex;gap:14px;flex-wrap:wrap;margin-bottom:8px;font-size:11px;color:var(--p3-text-muted);">
                ${cats.map(c => `<span style="display:inline-flex;align-items:center;gap:5px;"><span style="width:10px;height:10px;border-radius:50%;background:${c.cor};display:inline-block;"></span>${esc(c.nome)}</span>`).join('')}
            </div>
            <div style="overflow:auto;max-height:600px;border:1px solid var(--p3-border);border-radius:8px;background:var(--p3-bg);">
                <svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg" style="display:block;">${svg}</svg>
            </div>
            <p style="font-size:11px;color:var(--p3-text-muted);margin-top:8px;">Arraste/role para navegar. Cards com CPF são clicáveis — abrem a consulta da pessoa.</p>
        </div>`;
    }

    function montarParentesHtml(r) {
        const lista = (r.cadastroExtra && r.cadastroExtra.parentes) || [];
        if (!lista.length) return '';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Parentes e familiares — ${lista.length}</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                Vínculos familiares identificados — linhas com CPF são clicáveis pra consultar a pessoa diretamente.
            </p>`;
        lista.forEach((p, i) => {
            const temCpf = p.cpf && String(p.cpf).replace(/\D/g, '').length === 11;
            const cpfLimpo = temCpf ? String(p.cpf).replace(/\D/g, '') : '';
            const foto = p.foto ? `<img src="${p.foto}" alt="" title="Ampliar" style="width:44px;height:44px;border-radius:6px;object-fit:cover;cursor:pointer;flex:0 0 auto;" onclick="P3ConsultaPessoaAbrirFotoURL('${(p.foto || '').replace(/'/g, "\\'")}')">` : '<div style="width:44px;height:44px;border-radius:6px;background:var(--p3-bg);flex:0 0 auto;"></div>';
            const descr = (p.descricao || p.tipo || '') + (p.inferido ? ' (inferido)' : '');
            const sub = [descr, p.nascimento ? 'nasc. ' + p.nascimento : '', (p.idade != null ? p.idade + ' anos' : ''), p.falecido ? '† falecido' : ''].filter(Boolean).join(' · ');
            const nomeHtml = temCpf
                ? `<span class="cip-pessoa-link" onclick="P3ConsultaPessoaAbrirCpf('${cpfLimpo}')" title="Consultar essa pessoa">${esc(p.nome || '—')}</span>`
                : esc(p.nome || '—');
            const tels = (p.telefones || []).length ? `<div style="font-size:11px;color:var(--p3-text-muted);">📞 ${(p.telefones || []).map(esc).join(' · ')}</div>` : '';
            const endr = p.endereco ? `<div style="font-size:11px;color:var(--p3-text-muted);">📍 ${esc(p.endereco)}</div>` : '';
            const indic = (p.indicios && p.indicios.length) ? `<div style="font-size:10.5px;color:#8a6100;">🔎 indícios: ${(p.indicios || []).map(esc).join('; ')}</div>` : '';
            h += `<div style="display:flex;gap:10px;align-items:flex-start;padding:8px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                ${foto}
                <div style="min-width:0;">
                    <div style="font-size:13px;color:var(--p3-text);">${nomeHtml}${temCpf ? ` <span style="font-size:11px;color:var(--p3-text-muted);">${esc(formatarCpf(cpfLimpo))}</span>` : ''}</div>
                    <div style="font-size:11px;color:var(--p3-text-muted);">${esc(sub)}</div>
                    ${tels}${endr}${indic}
                </div>
            </div>`;
        });
        return h + '</div>';
    }

    // Possíveis colegas de trabalho / mesma lotação.
    function montarColegasHtml(r) {
        const lista = (r.cadastroExtra && r.cadastroExtra.colegas) || [];
        if (!lista.length) return '';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Relações de trabalho — ${lista.length}</div>`;
        lista.forEach((c, i) => {
            const temCpf = c.cpf && String(c.cpf).replace(/\D/g, '').length === 11;
            const cpfLimpo = temCpf ? String(c.cpf).replace(/\D/g, '') : '';
            const nomeHtml = temCpf
                ? `<span class="cip-pessoa-link" onclick="P3ConsultaPessoaAbrirCpf('${cpfLimpo}')" title="Consultar essa pessoa">${esc(c.nome || '—')}</span>`
                : esc(c.nome || '—');
            const sub = [c.relacao, c.empresa].filter(Boolean).map(esc).join(' · ');
            const tels = (c.telefones || []).length ? `<div style="font-size:11px;color:var(--p3-text-muted);">📞 ${(c.telefones || []).map(esc).join(' · ')}</div>` : '';
            h += `<div style="padding:8px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                <div style="font-size:13px;">${nomeHtml}${temCpf ? ` <span style="font-size:11px;color:var(--p3-text-muted);">${esc(formatarCpf(cpfLimpo))}</span>` : ''}</div>
                <div style="font-size:11px;color:var(--p3-text-muted);">${esc(sub)}</div>${tels}
            </div>`;
        });
        return h + '</div>';
    }

    // ────────────────────────────────────────────────────────────────
    // ENDEREÇOS — consolidados de TODAS as fontes que trazem campo de
    // endereço: identificação civil (com data — a mais completa) e CNH.
    // Busca a CHAVE do campo por regex (contém "endere") em vez de um
    // nome fixo — mais tolerante a variações de acento/grafia entre as
    // fontes (ex.: "Endereço" vs "Endereco") do que comparar string
    // exata. Dedup por texto normalizado.
    // ────────────────────────────────────────────────────────────────
    function normalizarEndereco(s) {
        return String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
    }
    function extrairCampoEndereco(obj) {
        if (!obj) return null;
        const chave = Object.keys(obj).find(k => /endere/i.test(k));
        return chave ? obj[chave] : null;
    }
    function montarEnderecos(r) {
        const vistos = new Set();
        const lista = [];
        function adicionar(end, data, extra) {
            if (!end) return;
            const chave = normalizarEndereco(end);
            if (vistos.has(chave)) return;
            vistos.add(chave);
            lista.push(Object.assign({ endereco: end, data: data || null }, extra || {}));
        }
        (r.idnet || []).forEach(reg => adicionar(extrairCampoEndereco(reg), reg['Data de Atendimento no IC']));
        adicionar(extrairCampoEndereco(r.cnh), null);
        // Equatorial Alagoas (30/08/2026, ver buscarEquatorialAcao) — só
        // populado depois que o usuário usa o botão "Buscar unidade
        // consumidora" nessa mesma aba, então normalmente vem vazio.
        (r.enderecosEquatorial || []).forEach(e => adicionar(e.endereco, null, { origem: 'Equatorial', uc: e.uc, pontoReferencia: e.pontoReferencia }));
        // Endereços da fonte cadastral complementar (com data e coordenadas).
        ((r.cadastroExtra && r.cadastroExtra.enderecos) || []).forEach(e => adicionar(
            e.endereco, e.data, { principal: e.principal, lat: e.lat, lng: e.lng }));
        return lista;
    }
    // Endereços APROXIMADOS (Supabase, ver buscar_enderecos_aproximados_pessoa
    // em supabase_intel.py) — correspondência por TEXTO entre o nome/apelido
    // desta pessoa e denúncias que citam um endereço catalogado, nunca uma
    // FK direta (o schema não tem uma). Cada item abre o modal de mapa+rede
    // (ver abrirModalEndereco acima) com TODAS as pessoas encontradas nesse
    // MESMO endereço — pedido explícito do usuário (30/08/2026): "lembrando
    // de colocar também nesse mesmo mapa os vínculos, ou seja, outras
    // pessoas que tenham o endereço aproximado também tenham aparecido."
    function renderEnderecosAproximados(r) {
        const lista = (r.inteligencia && r.inteligencia.enderecosAproximados) || [];
        if (!lista.length) return '';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Endereços aproximados (Supabase) — ${lista.length}</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                Correspondência POR TEXTO entre o nome/apelido desta pessoa e denúncias que citam um endereço — não é
                um vínculo formal no banco. Clique num endereço pra ver o mapa e as outras pessoas encontradas na(s)
                mesma(s) denúncia(s).
            </p>`;
        lista.forEach((e, i) => {
            h += `<div class="cip-endereco-aprox" data-idx="${i}" style="padding:10px 12px;border-radius:8px;cursor:pointer;background:var(--p3-bg);${i > 0 ? 'margin-top:6px;' : ''}" title="Clique pra ver no mapa">
                <div style="font-size:13px;color:var(--p3-blue-700);font-weight:600;">📍 ${esc(e.endereco)}</div>
                <div style="font-size:11px;color:var(--p3-text-muted);margin-top:2px;">${e.pessoas.length} pessoa(s) encontrada(s) nesse endereço</div>
            </div>`;
        });
        h += '</div>';
        return h;
    }

    function renderEnderecos(r) {
        const lista = montarEnderecos(r);
        // Mais recente primeiro — data no formato DD/MM/AAAA HH:MM:SS
        lista.sort((a, b) => {
            const da = a.data ? a.data.split(' ')[0].split('/').reverse().join('') : '';
            const db = b.data ? b.data.split(' ')[0].split('/').reverse().join('') : '';
            return db.localeCompare(da);
        });

        let h = '<div class="cip-card">';
        h += `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:${lista.length ? '12px' : '0'};">
            <div class="cip-card-titulo" style="margin:0;">Endereços</div>
            <div>
                <button type="button" id="cip-btn-equatorial" style="padding:7px 14px;border:none;border-radius:6px;background:var(--p3-blue-700);color:#fff;font-size:12px;font-weight:600;cursor:pointer;">🔌 Buscar unidade consumidora (Equatorial)</button>
                <div id="cip-equatorial-status" style="font-size:11px;color:var(--p3-text-muted);margin-top:5px;text-align:right;"></div>
            </div>
        </div>`;
        if (!lista.length) {
            h += '<div class="cip-vazio" style="padding:14px 0;">Nenhum endereço encontrado.</div>';
        }
        lista.forEach((e, i) => {
            let rodape;
            if (e.origem === 'Equatorial') {
                rodape = 'Fonte: Equatorial Alagoas' + (e.uc ? ' · UC ' + esc(e.uc) : '') + (e.pontoReferencia ? ' · Ref.: ' + esc(e.pontoReferencia) : '');
            } else {
                rodape = e.data ? 'Identificado em ' + esc(e.data) : 'Sem data';
            }
            h += `<div style="padding:8px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                <div style="font-size:13px;color:var(--p3-text);">${esc(e.endereco)}</div>
                <div style="font-size:11px;color:var(--p3-text-muted);margin-top:2px;">${rodape}</div>
            </div>`;
        });
        h += '</div>';
        h += renderEnderecosAproximados(r);
        return h;
    }

    // Botão "Buscar unidade consumidora (Equatorial)" na aba Endereços
    // (30/08/2026) — SÓ manual, de propósito: um disparo automático a
    // cada consulta chegou a deixar uma janela presa/invisível numa
    // sessão real (travando a trava global do lado do Python — ver
    // _LOCK_JANELA em equatorial_popup.py — sem nenhuma janela visível
    // pra fechar), pedido explícito do usuário: "não abra
    // automaticamente, deixe somente quando clicar". Abre uma janela de
    // navegador de VERDADE (só funciona dentro do app desktop) já com
    // CPF/data de nascimento preenchidos; o próprio usuário clica em
    // "Entrar" na janela e resolve o captcha lá se aparecer — esta
    // função só espera o resultado (pode levar minutos) e soma os
    // endereços encontrados à lista já existente.
    async function buscarEquatorialAcao(r) {
        const btn = document.getElementById('cip-btn-equatorial');
        const status = document.getElementById('cip-equatorial-status');
        if (!btn || !status) return;
        btn.disabled = true;
        status.style.color = 'var(--p3-text-muted)';
        status.textContent = '🪟 Abrindo janela da Equatorial — clique em "Entrar" lá quando estiver pronto...';
        try {
            const dataNasc = (r.pessoa && r.pessoa.dataNascimento) || '';
            const resp = await P3AtualizadorLocal.equatorialConsultar(r.cpf, dataNasc);
            if (!resp.ok) {
                btn.disabled = false;
                status.style.color = 'var(--p3-danger)';
                status.textContent = 'Erro: ' + (resp.erro || 'falha desconhecida.');
                return;
            }
            r.enderecosEquatorial = (r.enderecosEquatorial || []).concat(resp.enderecos || []);
            renderizarTudo(r); // reconstrói a seção já com os endereços novos na lista
        } catch (e) {
            btn.disabled = false;
            status.style.color = 'var(--p3-danger)';
            status.textContent = 'Erro de conexão: ' + e.message;
        }
    }

    // ────────────────────────────────────────────────────────────────
    // MAPA DAS OCORRÊNCIAS — Leaflet + OpenStreetMap (mesma biblioteca
    // já usada em page/mapaInteligencia.html — grátis, sem chave de
    // API). Coordenadas vêm do detalhe já carregado automaticamente
    // (r.detalhesOcorrencias[i].campos — "Latitude"/"Longitude", com
    // fallback pras coordenadas "...pelo Quimera" quando as
    // principais vêm vazias, confirmado em captura real).
    // ────────────────────────────────────────────────────────────────
    // ────────────────────────────────────────────────────────────────
    // FILTROS DAS OCORRÊNCIAS (24/10/2026, pedido explícito: "mais
    // mecanismos de filtros... CIDADE, Tipo de Envolvimento (VÍTIMA,
    // AUTOR, COMUNICANTE, TESTEMUNHA, OUTROS); VULGO; TIPIFICAÇÃO").
    // VULGO é critério de busca de verdade no CAD (attr_apelido — ver
    // buscarPorNome); os outros 3 o CAD não aceita na busca de pessoa,
    // então filtram as ocorrências já trazidas, em TODAS as abas (CPF e
    // nome). Cidade vem do detalhe da ocorrência (campo Município/Cidade)
    // — a que ainda não tem detalhe é buscada sob demanda
    // (carregarCidadesFaltantes) e guardada em r._extra.
    // ────────────────────────────────────────────────────────────────
    const FILTROS = { cidade: '', env: '', tip: '' };
    const ROTULO_ENV = { vitima: 'Vítima', autor: 'Autor', comunicante: 'Comunicante', testemunha: 'Testemunha', outros: 'Outros' };
    const ROTULO_FONTE = { despc: 'Ocorrência', ppe: 'Policial', pc: 'Registro anterior' };

    function normTxt(s) {
        return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
    }
    function filtrosAtivos() {
        return !!(FILTROS.cidade || FILTROS.env || FILTROS.tip);
    }
    function classeEnvolvimento(txt) {
        const t = normTxt(txt);
        if (!t) return '';
        if (/VITIMA|OFENDID/.test(t)) return 'vitima';
        if (/AUTOR|SUSPEIT|INFRATOR|AGRESSOR|CONDUZID|ACUSAD|INDICIAD|INVESTIGAD|FLAGRANTEAD|\bPRES[OA]\b|CAPTURAD|FORAGID|DETID/.test(t)) return 'autor';
        if (/COMUNICANTE|SOLICITANTE|NOTICIANTE|DENUNCIANTE|REQUERENTE/.test(t)) return 'comunicante';
        if (/TESTEMUNHA/.test(t)) return 'testemunha';
        return 'outros';
    }
    function tagEnvolvimento(txt) {
        const c = classeEnvolvimento(txt);
        return c ? `<span class="cip-env cip-env-${c}" title="${esc(ROTULO_ENV[c])}">${esc(txt)}</span>` : '—';
    }
    function cidadeDeCampos(c) {
        if (!c) return '';
        const k = Object.keys(c).find(k => /munic[ií]pio|cidade/i.test(k) && !/quimera/i.test(k) && String(c[k] || '').trim());
        return k ? String(c[k]).trim() : '';
    }
    function tipificacaoDeCampos(c) {
        if (!c) return '';
        const k = Object.keys(c).find(k => /natureza|tipifica|delito|infra[cç][aã]o/i.test(k) && !/data|hora/i.test(k) && String(c[k] || '').trim());
        return k ? String(c[k]).trim() : '';
    }

    // As 3 fontes numa forma só: {fonte, chave, o, numero, data, tip, env, situacao, cidade}
    function ocorrenciasUnificadas(r) {
        const det = {};
        (r.detalhesOcorrencias || []).forEach(d => { det[d.idOcorrencia] = d; });
        const ex = r._extra || {};
        const out = [];
        (r.ocorrenciasDespacho || []).forEach(o => {
            const chave = 'd:' + (o._id_ocor || '');
            out.push({ fonte: 'despc', chave, o, numero: o.id_ocor_fk || o._id_ocor || '', data: o.dt_ocor || '',
                tip: o.ds_ocor_sgrup || '', env: o.ds_oco_despc_tipo_envl || '', situacao: o.ds_ocor_despc_envl_pess_sitc || '',
                cidade: (det[o._id_ocor] && cidadeDeCampos(det[o._id_ocor].campos)) || (ex[chave] || {}).cidade || '' });
        });
        (r.ocorrenciasPpe || []).forEach(o => {
            const chave = 'p:' + (o._id || '');
            out.push({ fonte: 'ppe', chave, o, numero: '', data: o.dt_ocorrencia || '', tip: o.no_natureza_ocorrencia || '',
                env: o.tipo_envolvimento || '', situacao: '', cidade: (ex[chave] || {}).cidade || '' });
        });
        (r.ocorrenciasPcAntigo || []).forEach(o => {
            const chave = 'a:' + (o._env || o.attr_numero_bo || '');
            out.push({ fonte: 'pc', chave, o, numero: o.attr_numero_bo || '', data: o.data_hora_registro || '',
                tip: (ex[chave] || {}).tip || '', env: '', situacao: '', cidade: (ex[chave] || {}).cidade || '' });
        });
        return out;
    }
    function avaliarFiltro(u) {
        if (FILTROS.tip && !normTxt(u.tip).includes(normTxt(FILTROS.tip))) return 'nao';
        if (FILTROS.env && classeEnvolvimento(u.env) !== FILTROS.env) return 'nao';
        if (FILTROS.cidade) {
            if (!u.cidade) return 'sem-cidade';
            if (!normTxt(u.cidade).includes(normTxt(FILTROS.cidade))) return 'nao';
        }
        return 'sim';
    }
    // {todas, ok, semCidade, despc, ppe, pcAntigo} — as 3 últimas no formato original (já filtradas)
    function filtrarOcorrencias(r) {
        const todas = ocorrenciasUnificadas(r);
        const f = { todas, ok: [], semCidade: [] };
        todas.forEach(u => {
            const a = avaliarFiltro(u);
            if (a === 'sim') f.ok.push(u);
            else if (a === 'sem-cidade') f.semCidade.push(u);
        });
        f.despc = f.ok.filter(u => u.fonte === 'despc').map(u => u.o);
        f.ppe = f.ok.filter(u => u.fonte === 'ppe').map(u => u.o);
        f.pcAntigo = f.ok.filter(u => u.fonte === 'pc').map(u => u.o);
        return f;
    }
    function descricaoFiltros() {
        return [FILTROS.cidade && 'cidade: ' + FILTROS.cidade, FILTROS.env && 'envolvimento: ' + ROTULO_ENV[FILTROS.env],
            FILTROS.tip && 'tipificação: ' + FILTROS.tip].filter(Boolean).join(' · ');
    }
    function resumoFiltroHtml(f, idx, progresso) {
        if (!filtrosAtivos()) return '';
        let h = `<div class="cip-filtro-resumo">🔎 <b>${f.ok.length}</b> de ${f.todas.length} ocorrência(s) no filtro <span>(${esc(descricaoFiltros())})</span>`;
        if (f.semCidade.length) {
            h += `<span>· ${f.semCidade.length} ainda sem cidade carregada</span>
                <button type="button" class="cip-btn-sec cip-btn-cidades" data-acao="cidades"${idx != null ? ` data-idx="${idx}"` : ''}${progresso ? ' disabled' : ''}>${progresso ? '📍 Buscando ' + progresso + '...' : '📍 Buscar a cidade dessas ' + f.semCidade.length}</button>`;
        }
        return h + '</div>';
    }
    function _chaveData(s) {
        const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
        if (m) return m[3] + m[2] + m[1];
        const n = String(s || '').match(/(\d{4})-(\d{2})-(\d{2})/);
        return n ? n[1] + n[2] + n[3] : '';
    }
    function tabelaOcorrenciasUnificadas(lista) {
        const ord = lista.slice().sort((a, b) => _chaveData(b.data).localeCompare(_chaveData(a.data)));
        let h = '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Data</th><th>Nº</th><th>Tipificação</th><th>Envolvimento</th><th>Situação</th><th>Cidade</th><th>Tipo</th></tr></thead><tbody>';
        ord.forEach(u => {
            h += `<tr style="cursor:default;"><td style="white-space:nowrap;">${esc(u.data || '—')}</td><td>${esc(u.numero || '—')}</td>
                <td>${esc(u.tip || '—')}</td><td>${tagEnvolvimento(u.env)}</td><td>${esc(u.situacao || '—')}</td>
                <td>${esc(u.cidade || '—')}</td><td><span class="cip-fonte-tag">${ROTULO_FONTE[u.fonte]}</span></td></tr>`;
        });
        return h + '</tbody></table></div>';
    }

    // Busca (1 por vez — o servidor serializa no CAD_LOCK) o detalhe das
    // ocorrências sem cidade conhecida e guarda cidade/tipificação em r._extra.
    async function carregarCidadesFaltantes(r, lista, aoProgresso) {
        r._extra = r._extra || {};
        for (let k = 0; k < lista.length; k++) {
            const u = lista[k];
            if (aoProgresso) aoProgresso(k, lista.length);
            let campos = null;
            try {
                if (u.fonte === 'despc') {
                    const resp = await P3AtualizadorLocal.ocorrenciaDetalhe({ tipo: 'despacho', idOcor: u.o._id_ocor });
                    if (resp.ok && resp.detalhe) {
                        campos = resp.detalhe.campos || {};
                        (r.detalhesOcorrencias = r.detalhesOcorrencias || []).push({ idOcorrencia: u.o._id_ocor, campos });
                    }
                } else if (u.fonte === 'ppe') {
                    const resp = await P3AtualizadorLocal.ocorrenciaDetalhe({ tipo: 'ppe', id: u.o._id || '', hash: u.o._hash || '' });
                    if (resp.ok) campos = resp.detalhe || {};
                } else {
                    const resp = await P3AtualizadorLocal.ocorrenciaDetalhe({ tipo: 'pc_antigo', numeroBo: u.o._env || u.o.attr_numero_bo || '' });
                    if (resp.ok) campos = Object.assign({}, ...(Array.isArray(resp.detalhe) ? resp.detalhe : [resp.detalhe]).filter(Boolean));
                }
            } catch (e) { /* segue pras próximas — uma falha isolada não para a busca */ }
            if (campos) r._extra[u.chave] = { cidade: cidadeDeCampos(campos) || '(não informada)', tip: tipificacaoDeCampos(campos) };
        }
    }

    // Sugestões do campo Cidade: todas as cidades já vistas nas abas abertas.
    function atualizarListaCidades() {
        const set = new Set();
        const juntar = r => r && ocorrenciasUnificadas(r).forEach(u => { if (u.cidade && u.cidade[0] !== '(') set.add(u.cidade); });
        ABAS_CONSULTA.forEach(a => {
            if (a.tipo === 'cpf') juntar(a.resultado);
            else if (a.tipo === 'nome') Object.values(a.resumos || {}).forEach(st => juntar(st.r));
        });
        const dl = document.getElementById('cip-f-cidades');
        if (dl) dl.innerHTML = [...set].sort().map(c => `<option value="${esc(c)}"></option>`).join('');
    }

    function aplicarFiltros() {
        document.getElementById('cip-filtros').classList.toggle('ativo', filtrosAtivos());
        const aba = abaConsultaAtiva();
        if (!aba || aba.carregando || aba.erro) return;
        if (aba.tipo === 'nome') {
            renderizarAbaGenerica();
            if (FILTROS.cidade) Object.keys(aba.resumos).forEach(i => completarCidadesNome(aba, Number(i)));
        } else if (aba.tipo === 'cpf') {
            rerenderizarOcorrenciasCpf();
            completarCidadesCpf(aba.resultado);
        }
    }

    // Mesmo que completarCidadesNome, pra aba de CPF ativa.
    async function completarCidadesCpf(r) {
        if (!FILTROS.cidade || !r || r._buscandoCidades) return;
        const lista = filtrarOcorrencias(r).semCidade;
        if (!lista.length) return;
        r._buscandoCidades = true;
        await carregarCidadesFaltantes(r, lista, (k, n) => {
            const b = document.querySelector('#cip-sec-ocorrencias .cip-btn-cidades');
            if (b && ULTIMO_RESULTADO === r) { b.disabled = true; b.textContent = `📍 Buscando cidade ${k + 1}/${n} no CAD...`; }
        });
        r._buscandoCidades = false;
        atualizarListaCidades();
        if (ULTIMO_RESULTADO === r) rerenderizarOcorrenciasCpf();
    }

    function _parseCoordBr(s) {
        const n = parseFloat(String(s || '').replace(',', '.').trim());
        return isFinite(n) && n !== 0 ? n : null;
    }
    function extrairCoordenadasOcorrencias(r) {
        const despc = filtrarOcorrencias(r).despc;
        const detalhesPorId = {};
        (r.detalhesOcorrencias || []).forEach(d => { detalhesPorId[d.idOcorrencia] = d; });
        const pontos = [];
        despc.forEach(o => {
            const det = detalhesPorId[o._id_ocor];
            if (!det || !det.campos) return;
            const c = det.campos;
            const lat = _parseCoordBr(c['Latitude']) || _parseCoordBr(c['Latitude pelo Quimera']);
            const lng = _parseCoordBr(c['Longitude']) || _parseCoordBr(c['Longitude pelo Quimera']);
            if (lat === null || lng === null) return;
            pontos.push({
                lat, lng,
                numero: o.id_ocor_fk || o._id_ocor || '—',
                natureza: o.ds_ocor_sgrup || '—',
                data: o.dt_ocor || '—',
            });
        });
        return pontos;
    }

    let _mapaOcorrenciasCarregando = null;
    function carregarLeafletSeNecessario(callback) {
        if (window.L) { callback(); return; }
        if (_mapaOcorrenciasCarregando) { _mapaOcorrenciasCarregando.then(callback); return; }
        _mapaOcorrenciasCarregando = new Promise(resolve => {
            const link = document.createElement('link');
            link.rel = 'stylesheet';
            link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
            document.head.appendChild(link);
            const script = document.createElement('script');
            script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
            script.onload = resolve;
            document.head.appendChild(script);
        });
        _mapaOcorrenciasCarregando.then(callback);
    }
    function inicializarMapaOcorrencias(r) {
        const container = document.getElementById('cip-mapa-ocorrencias');
        if (!container) return;
        const pontos = extrairCoordenadasOcorrencias(r);
        if (!pontos.length) return;
        carregarLeafletSeNecessario(() => {
            // A aba pode ter mudado enquanto o Leaflet carregava — confere de novo.
            if (!document.getElementById('cip-mapa-ocorrencias')) return;
            const mapa = L.map('cip-mapa-ocorrencias').setView([pontos[0].lat, pontos[0].lng], 12);
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '© OpenStreetMap',
            }).addTo(mapa);
            const grupo = [];
            pontos.forEach(p => {
                const marcador = L.marker([p.lat, p.lng]).addTo(mapa);
                marcador.bindPopup(`<b>${esc(p.numero)}</b><br>${esc(p.natureza)}<br><span style="color:#888;font-size:11px;">${esc(p.data)}</span>`);
                grupo.push(marcador);
            });
            if (grupo.length > 1) mapa.fitBounds(L.featureGroup(grupo).getBounds().pad(0.2));
        });
    }

    // ────────────────────────────────────────────────────────────────
    // OCORRÊNCIAS — 3 fontes juntas, cada linha clicável (detalhe sob
    // demanda pra PPE/PC-antigo; SISPOL já tem detalhe pronto pras N
    // mais recentes — ver LIMITE_DETALHE_AUTOMATICO no Python).
    // ────────────────────────────────────────────────────────────────
    function renderOcorrencias(r) {
        const f = filtrarOcorrencias(r);
        const ppe = f.ppe;
        const pcAntigo = f.pcAntigo;
        const despc = f.despc;
        if (!f.todas.length) {
            return '<div class="cip-vazio">Nenhuma ocorrência encontrada.</div>';
        }

        let h = resumoFiltroHtml(f, null, null);
        if (!f.ok.length) return h + '<div class="cip-vazio">Nenhuma ocorrência atende ao filtro.</div>';
        const pontosMapa = extrairCoordenadasOcorrencias(r);
        if (pontosMapa.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Mapa das ocorrências — ${pontosMapa.length} com localização</div>
                <div id="cip-mapa-ocorrencias" style="height:320px;border-radius:10px;"></div></div>`;
        }
        if (despc.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Ocorrências — ${despc.length}</div>${tabelaOcorrenciasDespc(r, despc)}</div>`;
        }
        if (ppe.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Ocorrências policiais — ${ppe.length}</div>${tabelaOcorrenciasPpe(ppe)}</div>`;
        }
        if (pcAntigo.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Registros anteriores — ${pcAntigo.length} boletim(ns)</div>${tabelaOcorrenciasPcAntigo(pcAntigo)}</div>`;
        }
        return h;
    }

    function tabelaOcorrenciasDespc(r, lista) {
        const detalhesPorId = {};
        (r.detalhesOcorrencias || []).forEach(d => { detalhesPorId[d.idOcorrencia] = d; });
        const extra = r._extra || {};
        let h = '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Nº Ocorrência</th><th>Data</th><th>Natureza</th><th>Envolvimento</th><th>Situação</th><th>Cidade</th></tr></thead><tbody>';
        lista.forEach((o, i) => {
            const idOcor = o._id_ocor || '';
            const jaTemDetalhe = !!detalhesPorId[idOcor];
            const cidade = (jaTemDetalhe && cidadeDeCampos(detalhesPorId[idOcor].campos)) || (extra['d:' + idOcor] || {}).cidade || '—';
            h += `<tr class="cip-linha-despc" data-idx="${i}" data-id-ocor="${esc(idOcor)}" data-ja-tem="${jaTemDetalhe ? '1' : '0'}">
                <td>${esc(o.id_ocor_fk || idOcor || '—')}</td>
                <td style="white-space:nowrap;">${esc(o.dt_ocor || '—')}</td>
                <td>${esc(o.ds_ocor_sgrup || '—')}</td>
                <td>${tagEnvolvimento(o.ds_oco_despc_tipo_envl)}</td>
                <td>${esc(o.ds_ocor_despc_envl_pess_sitc || '—')}</td>
                <td>${esc(cidade)}</td>
            </tr><tr class="cip-detalhe-linha" id="cip-det-despc-${i}"><td colspan="6"></td></tr>`;
        });
        h += '</tbody></table></div>';
        return h;
    }

    function tabelaOcorrenciasPpe(lista) {
        let h = '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Data</th><th>Natureza</th><th>Envolvimento</th><th>Sexo</th></tr></thead><tbody>';
        lista.forEach((o, i) => {
            h += `<tr class="cip-linha-ppe" data-idx="${i}" data-id="${esc(o._id || '')}" data-hash="${esc(o._hash || '')}">
                <td style="white-space:nowrap;">${esc(o.dt_ocorrencia || '—')}</td>
                <td>${esc(o.no_natureza_ocorrencia || '—')}</td>
                <td>${tagEnvolvimento(o.tipo_envolvimento)}</td>
                <td>${esc(o.sexo || '—')}</td>
            </tr><tr class="cip-detalhe-linha" id="cip-det-ppe-${i}"><td colspan="4"></td></tr>`;
        });
        h += '</tbody></table></div>';
        return h;
    }

    function tabelaOcorrenciasPcAntigo(lista) {
        let h = '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Nº BO</th><th>Data</th><th>Nome</th><th>Mãe</th></tr></thead><tbody>';
        lista.forEach((o, i) => {
            h += `<tr class="cip-linha-pcantigo" data-idx="${i}" data-env="${esc(o._env || o.attr_numero_bo || '')}">
                <td>${esc(o.attr_numero_bo || '—')}</td>
                <td style="white-space:nowrap;">${esc(o.data_hora_registro || '—')}</td>
                <td>${esc(o.nome || '—')}</td>
                <td>${esc(o.mae || '—')}</td>
            </tr><tr class="cip-detalhe-linha" id="cip-det-pcantigo-${i}"><td colspan="4"></td></tr>`;
        });
        h += '</tbody></table></div>';
        return h;
    }

    function montarHtmlDetalheCampos(campos) {
        if (!campos || !Object.keys(campos).length) return '<div style="font-size:12px;color:var(--p3-text-muted);">Sem detalhe disponível.</div>';
        return '<div class="cip-kv">' + Object.entries(campos)
            .filter(([, v]) => v)
            .map(([k, v]) => `<div><b>${esc(k)}:</b> ${esc(v)}</div>`).join('') + '</div>';
    }

    async function abrirDetalheLinha(tr, linhaDetalheId, buscarFn) {
        const detalheEl = document.getElementById(linhaDetalheId);
        if (!detalheEl) return;
        const aberto = detalheEl.classList.contains('visivel');
        document.querySelectorAll('.cip-detalhe-linha.visivel').forEach(d => d.classList.remove('visivel'));
        if (aberto) return;
        detalheEl.classList.add('visivel');
        const td = detalheEl.querySelector('td');
        if (td.dataset.carregado) return; // já buscado antes — não repete a chamada
        td.innerHTML = '<div style="font-size:12px;color:var(--p3-text-muted);">Carregando...</div>';
        try {
            const campos = await buscarFn();
            td.innerHTML = montarHtmlDetalheCampos(campos);
            td.dataset.carregado = '1';
        } catch (e) {
            td.innerHTML = `<div style="font-size:12px;color:var(--p3-danger);">Erro ao carregar: ${esc(e.message)}</div>`;
        }
    }

    // Linhas clicáveis (detalhe) das tabelas de ocorrências + botão de buscar
    // cidade — separado pra poder redesenhar SÓ a seção de ocorrências quando
    // o filtro muda (rerenderizarOcorrenciasCpf), sem religar o resto 2x.
    function ligarEventosOcorrencias(raiz, r) {
        raiz.querySelectorAll('.cip-linha-ppe').forEach(tr => {
            tr.addEventListener('click', () => {
                const i = tr.dataset.idx;
                abrirDetalheLinha(tr, 'cip-det-ppe-' + i, async () => {
                    const resp = await P3AtualizadorLocal.ocorrenciaDetalhe({ tipo: 'ppe', id: tr.dataset.id, hash: tr.dataset.hash });
                    if (!resp.ok) throw new Error(resp.erro || 'falha');
                    return resp.detalhe;
                });
            });
        });
        raiz.querySelectorAll('.cip-linha-pcantigo').forEach(tr => {
            tr.addEventListener('click', () => {
                const i = tr.dataset.idx;
                abrirDetalheLinha(tr, 'cip-det-pcantigo-' + i, async () => {
                    const resp = await P3AtualizadorLocal.ocorrenciaDetalhe({ tipo: 'pc_antigo', numeroBo: tr.dataset.env });
                    if (!resp.ok) throw new Error(resp.erro || 'falha');
                    // Detalhe do PC antigo pode ter VÁRIOS envolvidos (array) — junta todos num só bloco.
                    const lista = Array.isArray(resp.detalhe) ? resp.detalhe : [resp.detalhe];
                    return lista.reduce((acc, bloco, idx) => {
                        Object.entries(bloco || {}).forEach(([k, v]) => { acc[`${k} (envolvido ${idx + 1})`] = v; });
                        return acc;
                    }, {});
                });
            });
        });
        raiz.querySelectorAll('.cip-linha-despc').forEach(tr => {
            tr.addEventListener('click', () => {
                const i = tr.dataset.idx;
                const idOcor = tr.dataset.idOcor;
                abrirDetalheLinha(tr, 'cip-det-despc-' + i, async () => {
                    const detalhesPorId = {};
                    (ULTIMO_RESULTADO.detalhesOcorrencias || []).forEach(d => { detalhesPorId[d.idOcorrencia] = d; });
                    if (detalhesPorId[idOcor]) return detalhesPorId[idOcor].campos;
                    const resp = await P3AtualizadorLocal.ocorrenciaDetalhe({ tipo: 'despacho', idOcor: idOcor });
                    if (!resp.ok) throw new Error(resp.erro || 'falha');
                    return resp.detalhe.campos;
                });
            });
        });
        const btnCidades = raiz.querySelector('.cip-btn-cidades');
        if (btnCidades) btnCidades.addEventListener('click', async () => {
            btnCidades.disabled = true;
            await carregarCidadesFaltantes(r, filtrarOcorrencias(r).semCidade, (k, n) => { btnCidades.textContent = `📍 Buscando ${k + 1}/${n}...`; });
            atualizarListaCidades();
            if (ULTIMO_RESULTADO === r) rerenderizarOcorrenciasCpf();
        });
    }

    function rerenderizarOcorrenciasCpf() {
        const r = ULTIMO_RESULTADO, sec = document.getElementById('cip-sec-ocorrencias');
        if (!r || !sec) return;
        const def = DEFINICAO_ABAS.find(a => a.id === 'ocorrencias');
        sec.innerHTML = `<h3 class="cip-sec-header">${def.label}</h3>` + renderOcorrencias(r);
        ligarEventosOcorrencias(sec, r);
        inicializarMapaOcorrencias(r);
    }

    function ligarEventosPainelAtivo(r) {
        ligarEventosOcorrencias(document, r);
        document.querySelectorAll('.cip-linha-relint').forEach(tr => {
            tr.addEventListener('click', () => {
                const i = Number(tr.dataset.idx);
                const detalheEl = document.getElementById('cip-det-relint-' + i);
                if (!detalheEl) return;
                const aberto = detalheEl.classList.contains('visivel');
                document.querySelectorAll('.cip-detalhe-linha.visivel').forEach(d => d.classList.remove('visivel'));
                if (aberto) return;
                detalheEl.classList.add('visivel');
                const rel = ((r.inteligencia && r.inteligencia.relint) || [])[i];
                detalheEl.querySelector('td').innerHTML = rel ? montarCamposDetalheRelint(rel) : '';
            });
        });
        // Escopado a #cip-sec-vinculos (não só ".cip-rede-no") DE PROPÓSITO —
        // os nós do modal de endereço (abrirModalEndereco) usam a MESMA
        // classe só pra herdar o hover do CSS (.cip-rede-no:hover circle),
        // mas têm seu próprio listener (.cip-rede-endereco-no, ligado direto
        // em abrirModalEndereco) — sem esse escopo, reabrir esta seção
        // (ligarEventosPainelAtivo roda de novo a cada renderizarTudo, ex.:
        // depois de buscar endereço na Equatorial) ligaria os nós do modal
        // de endereço (se já tiver sido aberto antes) neste handler também,
        // lendo o índice errado de r.inteligencia.vinculos.
        document.querySelectorAll('#cip-sec-vinculos .cip-rede-no').forEach(no => {
            no.addEventListener('click', () => {
                const i = Number(no.dataset.idx);
                const v = ((r.inteligencia && r.inteligencia.vinculos) || [])[i];
                const detalheEl = document.getElementById('cip-rede-detalhe');
                if (!detalheEl || !v) return;
                detalheEl.style.border = 'none';
                detalheEl.style.color = '';
                detalheEl.innerHTML = montarDetalheNoRedeHtml(v);
                const btnConsultar = detalheEl.querySelector('.cip-rede-btn-consultar');
                if (btnConsultar) btnConsultar.addEventListener('click', () => P3ConsultaPessoaAbrirCpf(btnConsultar.dataset.cpf));
            });
        });
        const btnEquatorial = document.getElementById('cip-btn-equatorial');
        if (btnEquatorial) {
            btnEquatorial.addEventListener('click', () => buscarEquatorialAcao(r));
        }
        const btnAtivar = document.getElementById('cip-btn-ativar-enriq');
        if (btnAtivar) {
            btnAtivar.addEventListener('click', async () => {
                btnAtivar.disabled = true;
                const txt = btnAtivar.textContent;
                btnAtivar.textContent = '🪟 Abrindo login… conclua na janela';
                try {
                    const resp = await P3AtualizadorLocal.ativarEnriquecimento();
                    if (resp && resp.ok) {
                        btnAtivar.textContent = '✅ Ativado — buscando dados…';
                        const aba = abaConsultaAtiva();
                        if (aba) await reenriquecerAba(aba);
                    } else {
                        btnAtivar.disabled = false;
                        btnAtivar.textContent = txt;
                        alert('Não foi possível ativar: ' + ((resp && resp.erro) || 'tente novamente.'));
                    }
                } catch (e) {
                    btnAtivar.disabled = false;
                    btnAtivar.textContent = txt;
                    alert('Erro: ' + e.message);
                }
            });
        }
        const btnAcompanhar = document.getElementById('cip-btn-acompanhar');
        if (btnAcompanhar) {
            btnAcompanhar.addEventListener('click', async () => {
                const cpf = btnAcompanhar.dataset.cpf;
                btnAcompanhar.disabled = true;
                const txt = btnAcompanhar.textContent;
                btnAcompanhar.textContent = '⏳ Ativando…';
                try {
                    const resp = await P3AtualizadorLocal.acompanhar(cpf, 'pessoas', 7);
                    if (resp && resp.ok) {
                        btnAcompanhar.textContent = '✅ Em acompanhamento';
                        btnAcompanhar.style.background = '#1e6b34';
                    } else {
                        btnAcompanhar.disabled = false;
                        btnAcompanhar.textContent = txt;
                        alert('Não foi possível ativar o acompanhamento: ' + ((resp && resp.erro) || 'tente novamente.'));
                    }
                } catch (e) {
                    btnAcompanhar.disabled = false;
                    btnAcompanhar.textContent = txt;
                    alert('Erro: ' + e.message);
                }
            });
        }
        document.querySelectorAll('.cip-denuncia-vermais').forEach(btn => {
            btn.addEventListener('click', () => {
                const i = Number(btn.dataset.idx);
                const d = ((r.inteligencia && r.inteligencia.denuncias) || [])[i];
                if (!d) return;
                const resumoEl = document.getElementById('cip-denuncia-resumo-' + i);
                if (resumoEl) resumoEl.textContent = d.resumoBreve || d.narrativa || '';
                btn.remove();
            });
        });
        document.querySelectorAll('.cip-endereco-aprox').forEach(div => {
            div.addEventListener('click', () => {
                const i = Number(div.dataset.idx);
                const e = ((r.inteligencia && r.inteligencia.enderecosAproximados) || [])[i];
                if (e) abrirModalEndereco(e);
            });
        });
    }

    // ────────────────────────────────────────────────────────────────
    // BNMP
    // ────────────────────────────────────────────────────────────────
    function renderMandados(r) {
        const m = r.mandados;
        if (!m || !m.possuiMandado) {
            // Estado 'indeterminado': o CAD/BNMP respondeu fora do padrão
            // (sessão/contexto/erro) — NÃO é um "nada consta" confiável nem
            // um mandado. Avisa em âmbar pra reconsultar, em vez de cravar.
            if (m && m.indeterminado) {
                return `<div class="cip-card" style="color:#8a6d00;border-color:rgba(255,160,40,.4);background:rgba(255,160,40,.08);">
                    ⚠️ Não foi possível confirmar mandado na Central Nacional (BNMP) agora — a tela respondeu fora do padrão
                    (sessão/contexto). Consulte novamente em alguns segundos.
                    ${m.erro ? `<div style="font-size:11px;opacity:.7;margin-top:4px;">${esc(m.erro)}</div>` : ''}</div>`;
            }
            return '<div class="cip-card" style="color:#1e6b34;">✓ Nenhuma informação de mandado de prisão ativo encontrada na Central Nacional (BNMP) pra este CPF.</div>';
        }
        // Pode haver mais de um mandado (m.mandados = lista de tabelas).
        const lista = (Array.isArray(m.mandados) && m.mandados.length) ? m.mandados : [m.detalhe];
        const blocos = lista.map((det, i) => `
            ${lista.length > 1 ? `<div style="font-weight:700;margin:8px 0 2px;color:var(--p3-danger);">Mandado ${i + 1} de ${lista.length}</div>` : ''}
            ${montarHtmlDetalheCampos(det)}`).join('');
        return `<div class="cip-card"><div class="cip-card-titulo" style="color:var(--p3-danger);">🚨 Mandado de prisão — BNMP${lista.length > 1 ? ` (${lista.length})` : ''}</div>
            ${blocos}</div>`;
    }

    // ────────────────────────────────────────────────────────────────
    // PROCESSOS — TJAL (busca por nome) + TJSP (busca direta por CPF)
    // ────────────────────────────────────────────────────────────────
    const DOMINIO_ESAJ_POR_TRIBUNAL = { TJAL: 'www2.tjal.jus.br', TJSP: 'esaj.tjsp.jus.br' };
    const ORIGEM_LABEL = { nome_unico: 'Nome único', cpf_confirmado: 'CPF confirmado', cpf_direto: 'CPF direto' };
    function renderProcessos(r) {
        const lista = r.processos || [];
        if (!lista.length) return '<div class="cip-vazio">Nenhum processo encontrado (TJAL e TJSP) pra esta pessoa.</div>';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Processos judiciais</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                TJAL (por nome) e TJSP (direto por CPF) — classe/assunto/último andamento, quando disponíveis, vêm
                do DataJud (CNJ), checado também em tribunais vizinhos, federal (TRF5) e militar.
            </p>`;
        h += '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Tribunal</th><th>Nº Processo</th><th>Origem do vínculo</th><th>Classe / Assunto</th><th>Último andamento</th><th></th></tr></thead><tbody>';
        lista.forEach(p => {
            const dominio = DOMINIO_ESAJ_POR_TRIBUNAL[p.tribunal] || DOMINIO_ESAJ_POR_TRIBUNAL.TJAL;
            const link = `https://${dominio}/cpopg/search.do?cbPesquisa=NUMPROC&dadosConsulta.valorConsultaNuUnificado=${encodeURIComponent(p.numeroProcesso)}&dadosConsulta.tipoNuProcesso=UNIFICADO`;
            const classeAssunto = [p.classe, p.assunto].filter(Boolean).join(' — ') || '—';
            const mov = p.ultimoMovimento;
            const movTexto = mov ? `${esc(mov.textoCompleto || mov.nome || '—')}${mov.dataHora ? ' <span style="color:var(--p3-text-muted);">(' + esc(new Date(mov.dataHora).toLocaleDateString('pt-BR')) + ')</span>' : ''}` : '—';
            h += `<tr><td><b>${esc(p.tribunal || 'TJAL')}</b></td><td>${esc(p.numeroProcesso)}</td><td>${esc(ORIGEM_LABEL[p.origem] || p.origem || '—')}</td>
                <td>${esc(classeAssunto)}</td><td>${movTexto}</td>
                <td><a href="${link}" target="_blank" rel="noopener" style="color:var(--p3-blue-700);">Abrir no e-SAJ ↗</a></td></tr>`;
        });
        h += '</tbody></table></div></div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // VEÍCULOS
    // ────────────────────────────────────────────────────────────────
    function renderVeiculos(r) {
        const lista = r.veiculos || [];
        if (!lista.length) return '<div class="cip-vazio">Nenhum veículo encontrado nas ocorrências desta pessoa.</div>';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Veículos</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                Descobertos a partir das ocorrências desta pessoa — a relação PROPRIETÁRIO só é atribuída quando o
                CPF do proprietário bate com o CPF pesquisado.
            </p>`;
        h += '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Placa</th><th>Modelo</th><th>Cor</th><th>Ano</th><th>Relação</th><th>Situação na ocorrência</th></tr></thead><tbody>';
        lista.forEach(v => {
            const d = v.detran || {};
            const corRelacao = v.relacao === 'PROPRIETARIO' ? '#1e6b34' : '#8a6100';
            h += `<tr>
                <td><b>${esc(v.placa)}</b></td>
                <td>${esc(d['Modelo'] || '—')}</td>
                <td>${esc(d['Cor'] || '—')}</td>
                <td>${esc(d['Ano'] || '—')}</td>
                <td><span style="color:${corRelacao};font-weight:700;">${v.relacao === 'PROPRIETARIO' ? 'PROPRIETÁRIO' : 'ENVOLVIDO'}</span></td>
                <td>${esc(v.situacaoNaOcorrencia || '—')}</td>
            </tr>`;
        });
        h += '</tbody></table></div></div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // INTELIGÊNCIA — apelidos e observações já cadastrados pela própria
    // unidade no Supabase (ver supabase_intel.py). Vínculos cadastrados
    // ficam na aba Vínculos (rede/árvore, ver montarRedeVinculosHtml) —
    // aqui só o que é específico da pessoa: apelido(s) e texto livre.
    // ────────────────────────────────────────────────────────────────
    function renderInteligencia(r, paraImpressao) {
        const inteligencia = r.inteligencia;
        if (!inteligencia) {
            return '<div class="cip-vazio">Nenhum registro de inteligência cadastrado pra este CPF.</div>';
        }
        let h = '<div class="cip-card"><div class="cip-card-titulo">Informações de Inteligência</div>';
        if (inteligencia.apelidos && inteligencia.apelidos.length) {
            h += `<div style="margin-bottom:10px;"><b>Apelido(s):</b> ${esc(inteligencia.apelidos.join(', '))}</div>`;
        }
        if (inteligencia.observacao) {
            h += `<div style="font-size:13px;color:var(--p3-text);white-space:pre-wrap;">${esc(inteligencia.observacao)}</div>`;
        } else if (!inteligencia.apelidos || !inteligencia.apelidos.length) {
            h += '<div style="font-size:12.5px;color:var(--p3-text-muted);">Pessoa cadastrada, mas sem apelido nem observação registrados.</div>';
        }
        h += `<div style="font-size:11px;color:var(--p3-text-muted);margin-top:10px;">Vínculos cadastrados desta pessoa ficam na aba <b>Vínculos</b>, facção/organização criminosa na aba <b>ORCRIM</b> — relatórios de inteligência (RELINT), na aba <b>RELINT</b>.</div>`;
        h += '</div>';
        h += montarDenunciasHtml(inteligencia.denuncias, !!paraImpressao);
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // ORCRIM/FACÇÃO — 30/08/2026, pedido explícito do usuário: "crie o
    // campo ORCRIM". Dado vem de tb_faccao_pessoas (ver comentário
    // grande em supabase_intel.py:buscar_orcrim_pessoa sobre por que não
    // é tb_orcrim_pessoas, que está vazia no banco).
    // ────────────────────────────────────────────────────────────────
    function renderOrcrim(r) {
        const lista = (r.inteligencia && r.inteligencia.orcrim) || [];
        if (!lista.length) return '<div class="cip-vazio">Nenhum vínculo com organização criminosa/facção cadastrado pra este CPF.</div>';
        let h = `<div class="cip-card"><div class="cip-card-titulo">ORCRIM / Facção — ${lista.length}</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                Vínculo cadastrado pela própria unidade — não representa condenação nem confirmação judicial.
            </p>`;
        lista.forEach((v, i) => {
            const corAtiva = v.ativa ? '#8f1f1f' : 'var(--p3-text-muted)';
            h += `<div style="padding:10px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                    <span style="font-weight:700;font-size:14px;color:${corAtiva};">${esc(v.faccao || '—')}</span>
                    ${v.ativa ? '<span class="cip-fonte-tag" style="background:#f6d3d3;color:#8f1f1f;">ATIVO</span>' : '<span class="cip-fonte-tag">inativo/encerrado</span>'}
                </div>
                <div style="font-size:12px;color:var(--p3-text-muted);margin-top:3px;">
                    ${esc(v.funcao || 'Função não definida')}${v.dataInicio ? ' · desde ' + esc(v.dataInicio) : ''}${v.dataFim ? ' até ' + esc(v.dataFim) : ''}
                </div>
                ${v.observacao ? `<div style="font-size:12.5px;color:var(--p3-text);white-space:pre-wrap;margin-top:6px;">${esc(v.observacao)}</div>` : ''}
            </div>`;
        });
        h += '</div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // BUSCA WEB (Webmii) — 30/08/2026, pedido explícito do usuário:
    // "após a consulta do CPF, utilize o nome completo e faça essa busca
    // web e mostre junto aos dados." Ver webmii_busca.py — os resultados
    // vêm do MESMO Google CSE que o Webmii usa (não é um cadastro
    // verificado, é busca aberta na web pelo nome completo).
    // ────────────────────────────────────────────────────────────────
    function renderWebmii(r) {
        const w = r.webmii;
        if (!w) {
            // CORREÇÃO (31/08/2026, achado testando no .exe de verdade) —
            // r.webmii fica null tanto quando não tinha nome pra buscar
            // QUANTO quando a etapa deu erro (exceção capturada em
            // consulta_pessoa_service.py) — os dois casos pareciam a MESMA
            // mensagem genérica antes, escondendo o motivo real (que já
            // ficava certinho em r.fontes, só não era mostrado aqui).
            const erroFonte = _cipErroDaFonte(r, 'Busca web (nome)');
            if (erroFonte) {
                return `<div class="cip-card" style="border-color:#f0d98a;background:#fff8e6;color:#8a6100;font-size:12.5px;">
                    ⚠️ Busca na web indisponível: ${esc(erroFonte)}
                </div>`;
            }
            return '<div class="cip-vazio">Busca na web não foi executada pra este CPF (sem nome completo consolidado).</div>';
        }
        if (!w.ok) {
            return `<div class="cip-card" style="border-color:#f0d98a;background:#fff8e6;color:#8a6100;font-size:12.5px;">
                ⚠️ Busca na web indisponível: ${esc(w.erro || 'falha desconhecida')}
            </div>`;
        }
        const lista = w.resultados || [];
        if (!lista.length) return '<div class="cip-vazio">Nenhum resultado encontrado na web pra este nome.</div>';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Busca na web — ${lista.length} resultado(s)${w.totalResultados ? ' de ' + esc(String(w.totalResultados)) : ''}</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">
                Páginas públicas que mencionam este nome completo (editais, diários oficiais, redes sociais,
                notícias) — busca aberta na web, não é um cadastro verificado.
            </p>`;
        lista.forEach((item, i) => {
            h += `<div style="padding:10px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                <a href="${esc(item.url || '')}" target="_blank" rel="noopener" style="color:var(--p3-blue-700);font-weight:600;font-size:13px;">${esc(item.titulo || item.url || 'Sem título')}</a>
                <div style="font-size:11px;color:var(--p3-text-muted);margin:2px 0 4px;">${esc(item.urlVisivel || item.url || '')}</div>
                <div style="font-size:12.5px;color:var(--p3-text);">${esc(item.resumo || '')}</div>
            </div>`;
        });
        h += '</div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // DISQUE DENÚNCIA — tb_denuncias no Supabase, ligada direto por
    // pessoa_id (sem tabela de junção, diferente de RELINT). Pedido
    // explícito do usuário (29/08/2026): "também quero que mostre o
    // disk denúncia para a pessoa consultada caso tenha. tb_denuncias."
    // Resumo vem truncado com "Ver mais" (pode ser um texto bem longo —
    // ver dado real testado) — link pro PDF anexado usa URL ASSINADA
    // (o bucket "denuncias" no Storage é privado, ver
    // supabase_intel.py:_sb_storage_sign_url), gerada só na hora da
    // consulta e válida por 1h.
    // ────────────────────────────────────────────────────────────────
    function _cipTruncar(s, n) {
        s = String(s || '');
        return s.length > n ? s.slice(0, n).trim() + '…' : s;
    }
    function montarDenunciasHtml(denuncias, paraImpressao) {
        if (!denuncias || !denuncias.length) return '';
        const STATUS_COR = { concluido: '#1e6b34', pendente: '#8a6100' };
        let h = `<div class="cip-card"><div class="cip-card-titulo">📞 Disque Denúncia — ${denuncias.length}</div>`;
        denuncias.forEach((d, i) => {
            const statusCor = STATUS_COR[d.statusOperacional] || 'var(--p3-text-muted)';
            const resumo = d.resumoBreve || d.narrativa || '';
            const resumoCurto = paraImpressao ? resumo : _cipTruncar(resumo, 260);
            const temMais = !paraImpressao && resumo.length > resumoCurto.length;
            const dataFmt = d.dataDenuncia ? new Date(d.dataDenuncia + 'T00:00:00').toLocaleDateString('pt-BR') : '—';
            h += `<div style="padding:10px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap;font-size:12.5px;">
                    <div><b>${esc(d.tipo || 'Denúncia')}</b> · nº ${esc(d.numero || '—')}</div>
                    <div style="color:${statusCor};font-weight:700;text-transform:uppercase;font-size:11px;">${esc(d.statusOperacional || '—')}</div>
                </div>
                <div style="font-size:11px;color:var(--p3-text-muted);margin-top:2px;">${esc(dataFmt)}${d.cidade ? ' · ' + esc(d.cidade) : ''}</div>
                ${resumo ? `<div class="cip-denuncia-resumo" id="cip-denuncia-resumo-${i}" style="font-size:12.5px;color:var(--p3-text);margin-top:6px;white-space:pre-wrap;">${esc(resumoCurto)}</div>` : ''}
                ${temMais ? `<button type="button" class="cip-denuncia-vermais" data-idx="${i}" style="background:none;border:none;color:var(--p3-blue-700);font-size:11.5px;cursor:pointer;padding:2px 0;">Ver mais</button>` : ''}
                ${d.arquivoUrl ? `<div style="margin-top:6px;"><a href="${d.arquivoUrl}" target="_blank" rel="noopener" style="color:var(--p3-blue-700);font-size:12px;">📄 ${esc(d.arquivoNome || 'Abrir PDF da denúncia')} ↗</a></div>` : ''}
            </div>`;
        });
        h += '</div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // RELINT — Relatórios de Inteligência cadastrados no Supabase que
    // têm esta pessoa como envolvida (ver tb_relatorio_busca_pessoas /
    // vw_relatorios_busca_detalhe em supabase_intel.py). Pedido
    // explícito do usuário (29/08/2026): "Se houver relint... deve
    // estar em uma aba separada, de forma clicável para ver os
    // detalhes" — os dados já vêm todos na consulta (sem chamada extra
    // ao clicar), então o clique só expande/recolhe o detalhe já em
    // memória (mesmo componente visual — cip-detalhe-linha — das
    // ocorrências, mas sem "Carregando...").
    // ────────────────────────────────────────────────────────────────
    function montarCamposDetalheRelint(rel) {
        return montarHtmlDetalheCampos({
            'Nº da Ordem de Busca vinculada': rel.ordemNumero,
            'Assunto (Ordem de Busca)': rel.ordemAssunto,
            'Cidade': rel.cidade,
            'Nº Denúncia 181': rel.numeroDenuncia181,
            'Redes sociais': rel.redesSociais,
            'Câmeras no local': rel.camerasLocal ? 'Sim' : (rel.camerasLocal === false ? 'Não' : null),
            'Observação do vínculo': rel.observacaoVinculo,
            'Informações complementares': rel.informacoesComplementares,
        });
    }
    function renderRelint(r) {
        const lista = (r.inteligencia && r.inteligencia.relint) || [];
        if (!lista.length) return '<div class="cip-vazio">Nenhum relatório de inteligência (RELINT) cadastrado pra este CPF.</div>';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Relatórios de Inteligência (RELINT) — ${lista.length}</div>
            <p style="font-size:11.5px;color:var(--p3-text-muted);margin-bottom:10px;">Clique num relatório pra ver os detalhes completos.</p>`;
        h += '<div class="cip-tabela-wrap"><table class="cip-tabela"><thead><tr><th>Nº</th><th>Data</th><th>Assunto</th><th>Papel</th><th>Equipe</th><th>Status</th></tr></thead><tbody>';
        lista.forEach((rel, i) => {
            h += `<tr class="cip-linha-relint" data-idx="${i}" title="Clique pra ver os detalhes">
                <td><b>${esc(rel.numero || '—')}</b></td>
                <td style="white-space:nowrap;">${esc(rel.dataHora ? new Date(rel.dataHora).toLocaleDateString('pt-BR') : '—')}</td>
                <td>${esc(rel.assunto || '—')}</td>
                <td>${esc(rel.papel || '—')}</td>
                <td>${esc(rel.equipeResponsavel || '—')}</td>
                <td>${esc(rel.status || '—')}</td>
            </tr><tr class="cip-detalhe-linha" id="cip-det-relint-${i}"><td colspan="6"></td></tr>`;
        });
        h += '</tbody></table></div></div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // TIMELINE — junta PPE + PC antigo + SISPOL + processos por ano,
    // mais recente primeiro.
    // ────────────────────────────────────────────────────────────────
    function parseDataBrParaOrdenacao(s) {
        const m = String(s || '').match(/(\d{2})\/(\d{2})\/(\d{4})/);
        return m ? m[3] + m[2] + m[1] : '';
    }
    function renderTimeline(r) {
        const itens = [];
        (r.ocorrenciasPpe || []).forEach(o => itens.push({ data: o.dt_ocorrencia, texto: `${o.no_natureza_ocorrencia || 'Ocorrência'} (${o.tipo_envolvimento || '—'})`, fonte: 'Ocorrência' }));
        (r.ocorrenciasPcAntigo || []).forEach(o => itens.push({ data: o.data_hora_registro, texto: `Boletim ${o.attr_numero_bo || '—'}`, fonte: 'Registro anterior' }));
        (r.ocorrenciasDespacho || []).forEach(o => itens.push({ data: o.dt_ocor, texto: `${o.ds_ocor_sgrup || 'Ocorrência'} (${o.ds_oco_despc_tipo_envl || '—'})`, fonte: 'Ocorrência' }));

        itens.forEach(it => { it._ord = parseDataBrParaOrdenacao(it.data); });
        itens.sort((a, b) => b._ord.localeCompare(a._ord));

        if (!itens.length) return '<div class="cip-vazio">Nenhum evento datado encontrado pra montar a linha do tempo.</div>';

        let h = '<div class="cip-card"><div class="cip-timeline">';
        let anoAtual = null;
        itens.forEach(it => {
            const ano = (it._ord || '').slice(0, 4) || '(sem data)';
            if (ano !== anoAtual) { h += `<div class="cip-timeline-ano">${esc(ano)}</div>`; anoAtual = ano; }
            h += `<div class="cip-timeline-item">
                <div class="cip-timeline-data">${esc(it.data || '—')}</div>
                <div class="cip-timeline-texto">${esc(it.texto)} <span class="cip-fonte-tag">${esc(it.fonte)}</span></div>
            </div>`;
        });
        h += '</div></div>';
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // FONTES
    // ────────────────────────────────────────────────────────────────
    function renderFontes(r) {
        let h = '<div class="cip-card"><div class="cip-card-titulo">Etapas desta consulta</div><div id="cip-fontes-lista">';
        r.fontes.forEach(f => {
            const status = f.ok ? '<span class="cip-status-ok">✓ ok</span>' : `<span class="cip-status-erro">✗ erro: ${esc(f.erro || '')}</span>`;
            h += `<div class="cip-fonte-linha"><span>${esc(f.fonte)}</span><span>${status} — ${f.elapsedMs}ms</span></div>`;
        });
        h += `</div><p style="font-size:11px;color:var(--p3-text-muted);margin-top:10px;">
            Consultado em ${esc(r.consultadoEm)} — tempo total ${(r.tempoTotalMs / 1000).toFixed(1)}s.
        </p></div>`;
        return h;
    }

    // ────────────────────────────────────────────────────────────────
    // IMPRESSÃO — pedido explícito do usuário: "imprimir a consulta com
    // todos os dados completos". Mesmo padrão visual (capa em gradiente
    // + cartão de seção com selo numerado) de
    // js/core/modal-mudancas-movimentacao.js / relatorios/relatorio_preditiva.html.
    // Reaproveita as MESMAS funções render*(r) já usadas na tela — nunca
    // recalcula nada — então a impressão sai com o mesmo texto/números
    // que a tela mostra, incluindo a regra de não citar de onde cada
    // dado veio.
    //
    // Ocorrências ganham um render PRÓPRIO pra impressão
    // (renderOcorrenciasParaImpressao) porque a versão da tela depende
    // de clique pra abrir o detalhe — no papel isso não existe, então o
    // detalhe já carregado (ver r.detalhesOcorrencias, preenchido
    // automaticamente pras ocorrências mais recentes — ver
    // LIMITE_DETALHE_AUTOMATICO no Python) entra ABERTO, sem exigir
    // ação nenhuma. As ocorrências que nunca tiveram o detalhe buscado
    // (além do limite automático, ou de outras fontes) aparecem só com
    // o resumo da tabela — a impressão não dispara buscas novas.
    function _cipGarantirDomImpressao() {
        if (document.getElementById('cip-print-raiz')) return;
        const raiz = document.createElement('div');
        raiz.id = 'cip-print-raiz';
        document.body.appendChild(raiz);
    }

    function renderOcorrenciasParaImpressao(r) {
        const ppe = r.ocorrenciasPpe || [];
        const pcAntigo = r.ocorrenciasPcAntigo || [];
        const despc = r.ocorrenciasDespacho || [];
        if (!ppe.length && !pcAntigo.length && !despc.length) {
            return '<div class="cip-vazio">Nenhuma ocorrência encontrada.</div>';
        }
        const detalhesPorId = {};
        (r.detalhesOcorrencias || []).forEach(d => { detalhesPorId[d.idOcorrencia] = d; });

        let h = '';
        if (despc.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Ocorrências — ${despc.length}</div>`;
            despc.forEach(o => {
                const det = detalhesPorId[o._id_ocor];
                h += `<div style="padding:10px 0;border-top:1px dashed var(--p3-border);">
                    <div style="font-size:12.5px;"><b>${esc(o.id_ocor_fk || o._id_ocor || '—')}</b> — ${esc(o.dt_ocor || '—')}</div>
                    <div style="font-size:12px;color:var(--p3-text);margin-top:2px;">${esc(o.ds_ocor_sgrup || '—')}</div>
                    <div style="font-size:11px;color:var(--p3-text-muted);margin-top:2px;">Envolvimento: ${esc(o.ds_oco_despc_tipo_envl || '—')} · Situação: ${esc(o.ds_ocor_despc_envl_pess_sitc || '—')}</div>
                    ${det ? montarHtmlDetalheCampos(det.campos) : ''}
                </div>`;
            });
            h += '</div>';
        }
        if (ppe.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Ocorrências policiais — ${ppe.length}</div>${tabelaOcorrenciasPpe(ppe)}</div>`;
        }
        if (pcAntigo.length) {
            h += `<div class="cip-card"><div class="cip-card-titulo">Registros anteriores — ${pcAntigo.length} boletim(ns)</div>${tabelaOcorrenciasPcAntigo(pcAntigo)}</div>`;
        }
        return h;
    }

    // Versão pra impressão do RELINT — o detalhe fica sempre ABERTO (no
    // papel não existe clique), mesmo espírito de renderOcorrenciasParaImpressao.
    function renderRelintParaImpressao(r) {
        const lista = (r.inteligencia && r.inteligencia.relint) || [];
        if (!lista.length) return '<div class="cip-vazio">Nenhum relatório de inteligência (RELINT) cadastrado pra este CPF.</div>';
        let h = `<div class="cip-card"><div class="cip-card-titulo">Relatórios de Inteligência (RELINT) — ${lista.length}</div>`;
        lista.forEach((rel, i) => {
            h += `<div style="padding:10px 0;${i > 0 ? 'border-top:1px dashed var(--p3-border);' : ''}">
                <div style="font-size:12.5px;"><b>${esc(rel.numero || '—')}</b> — ${esc(rel.dataHora ? new Date(rel.dataHora).toLocaleDateString('pt-BR') : '—')}</div>
                <div style="font-size:12px;color:var(--p3-text);margin-top:2px;">${esc(rel.assunto || '—')}</div>
                <div style="font-size:11px;color:var(--p3-text-muted);margin-top:2px;">Papel: ${esc(rel.papel || '—')} · Equipe: ${esc(rel.equipeResponsavel || '—')} · Status: ${esc(rel.status || '—')}</div>
                ${montarCamposDetalheRelint(rel)}
            </div>`;
        });
        h += '</div>';
        return h;
    }

    function _cipMontarSecao(numero, titulo, htmlConteudo) {
        return `<div class="cpp-secao">
            <div class="cpp-secao-titulo"><div class="cpp-secao-numero">${numero}</div><div><h2>${esc(titulo)}</h2></div></div>
            <div class="cpp-conteudo">${htmlConteudo}</div>
        </div>`;
    }

    // SELEÇÃO DE MÓDULOS NA IMPRESSÃO (31/08/2026, pedido explícito do
    // usuário: "quero que cada módulo... seja separado na hora de
    // imprimir, podendo selecionar o que quer que entre... pois podem
    // ter dados que eu não queria colocar na lista"). 1 entrada por
    // seção que a impressão já sabia montar (mesmas funções render*
    // que existiam, só que agora cada uma some sozinha do relatório se
    // desmarcada, em vez de ser tudo-ou-nada). "Fontes" fica de fora —
    // nunca fez parte da impressão (é só um log técnico da consulta).
    const CIP_SECOES_IMPRESSAO = [
        { id: 'visaogeral', titulo: 'Visão Geral', label: '📊 Visão Geral', render: r => renderVisaoGeral(r) },
        { id: 'cnh', titulo: 'CNH', label: '🪪 CNH', render: r => renderCnh(r) },
        { id: 'vinculos', titulo: 'Vínculos', label: '👪 Vínculos', render: r => renderVinculos(r) },
        { id: 'enderecos', titulo: 'Endereços', label: '📍 Endereços', render: r => renderEnderecos(r) },
        { id: 'ocorrencias', titulo: 'Ocorrências', label: '🚓 Ocorrências', render: r => renderOcorrenciasParaImpressao(r) },
        { id: 'mandados', titulo: 'Mandados', label: '⛓️ Mandados', render: r => renderMandados(r) },
        { id: 'processos', titulo: 'Processos Judiciais', label: '⚖️ Processos', render: r => renderProcessos(r) },
        { id: 'veiculos', titulo: 'Veículos', label: '🚗 Veículos', render: r => renderVeiculos(r) },
        { id: 'inteligencia', titulo: 'Informações de Inteligência', label: '🕵️ Inteligência', render: r => renderInteligencia(r, true) },
        { id: 'orcrim', titulo: 'ORCRIM', label: '🎯 ORCRIM', render: r => renderOrcrim(r) },
        { id: 'relint', titulo: 'RELINT', label: '📋 RELINT', render: r => renderRelintParaImpressao(r) },
        { id: 'timeline', titulo: 'Linha do Tempo', label: '🕐 Linha do Tempo', render: r => renderTimeline(r) },
    ];
    const CIP_IMPRESSAO_LOCALSTORAGE_KEY = 'p3_cip_secoes_impressao';

    // Abre o modal de seleção — cada consulta impressa lembra da ÚLTIMA
    // escolha (localStorage, por navegador/máquina — nunca envia nada
    // pra lugar nenhum), pra não precisar desmarcar as mesmas seções
    // toda vez. Na 1ª vez (nada salvo ainda), tudo vem marcado — mesmo
    // comportamento de "imprimir tudo" que já existia.
    function abrirModalImprimir() {
        if (!ULTIMO_RESULTADO) { alert('Consulte uma pessoa primeiro.'); return; }
        let selecaoSalva = null;
        try {
            const bruto = localStorage.getItem(CIP_IMPRESSAO_LOCALSTORAGE_KEY);
            if (bruto) selecaoSalva = new Set(JSON.parse(bruto));
        } catch (e) { /* localStorage indisponível/corrompido — cai no padrão (tudo marcado) */ }

        const lista = document.getElementById('cip-mi-lista');
        lista.innerHTML = CIP_SECOES_IMPRESSAO.map(s => {
            const marcado = !selecaoSalva || selecaoSalva.has(s.id);
            return `<label style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:7px;cursor:pointer;">
                <input type="checkbox" class="cip-mi-check" value="${s.id}" ${marcado ? 'checked' : ''}>
                <span style="font-size:13px;color:var(--p3-text);">${s.label}</span>
            </label>`;
        }).join('');

        document.getElementById('cip-modal-imprimir').classList.add('aberto');
    }
    function fecharModalImprimir() {
        document.getElementById('cip-modal-imprimir').classList.remove('aberto');
    }
    window.P3ConsultaPessoaFecharModalImprimir = fecharModalImprimir;

    function imprimirConsultaCompleta(idsSelecionados) {
        const r = ULTIMO_RESULTADO;
        if (!r) { alert('Consulte uma pessoa primeiro.'); return; }
        // Sem seleção nenhuma passada (ex.: chamada antiga/direta) —
        // imprime tudo, mesmo comportamento de antes.
        const secoes = idsSelecionados
            ? CIP_SECOES_IMPRESSAO.filter(s => idsSelecionados.has(s.id))
            : CIP_SECOES_IMPRESSAO;
        if (!secoes.length) { alert('Selecione ao menos 1 módulo pra imprimir.'); return; }

        _cipGarantirDomImpressao();
        const raiz = document.getElementById('cip-print-raiz');
        const p = r.pessoa || {};
        const fmtDataHora = (d) => d ? (String(d.getDate()).padStart(2, '0') + '/' + String(d.getMonth() + 1).padStart(2, '0') + '/' + d.getFullYear()
            + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')) : '—';
        const agoraFmt = fmtDataHora(new Date());
        const consultaFmt = r.consultadoEm ? fmtDataHora(new Date(r.consultadoEm)) : agoraFmt;
        const ses = (window.P3 && P3.getSession) ? P3.getSession() : null;
        const operador = ses ? [ses.graduacao, ses.nomeGuerra].filter(Boolean).join(' ') : '—';
        const ref = (r.consultaId || r.consultadoEm || '').toString().replace(/[^a-zA-Z0-9]/g, '').slice(0, 10).toUpperCase() || '—';

        let html = `<div class="cpp-doc-head">
            <div class="cpp-head-row">
                <img class="cpp-brasao" src="../img/brasao.png" alt="Brasão" onerror="this.style.visibility='hidden'">
                <div class="cpp-head-org">
                    <div class="cpp-head-l1">POLÍCIA MILITAR DO ESTADO DE ALAGOAS</div>
                    <div class="cpp-head-l2">10º BATALHÃO DE POLÍCIA MILITAR</div>
                    <div class="cpp-head-l3">Seção de Planejamento, Ensino e Instrução — P3 · Sistema de Gerenciamento P3</div>
                </div>
            </div>
            <div class="cpp-classif">USO RESTRITO · DOCUMENTO DE APOIO À INTELIGÊNCIA · ACESSO LIMITADO À FUNÇÃO</div>
            <div class="cpp-doc-titulo">CONSULTA INTEGRADA DE PESSOAS</div>
            <table class="cpp-meta">
                <tr><th>Pessoa</th><td>${esc(p.nome || '—')}</td><th>CPF</th><td>${esc(formatarCpf(r.cpf))}</td></tr>
                <tr><th>Nascimento</th><td>${esc(p.dataNascimento || '—')}</td><th>Referência</th><td>${esc(ref)}</td></tr>
                <tr><th>Realizada em</th><td>${esc(consultaFmt)}</td><th>Emitido em</th><td>${esc(agoraFmt)} · ${esc(operador)}</td></tr>
            </table>
        </div>`;

        let n = 1;
        secoes.forEach(s => { html += _cipMontarSecao(n++, s.titulo, s.render(r)); });

        html += `<div class="cpp-doc-rodape">
            <div class="cpp-rodape-notice">Documento gerado automaticamente pelo Sistema de Gerenciamento P3 a partir das bases consultadas na data e hora indicadas. Uso restrito à finalidade funcional; dados de terceiros tratados conforme a Lei Geral de Proteção de Dados (LGPD). As informações podem ter sido atualizadas após a consulta — confirme sempre na fonte oficial competente antes de qualquer ato formal.</div>
            <div class="cpp-rodape-row">
                <div><strong>Sistema P3</strong> — 10º BPM / PMAL · Seção P3<br>Consulta realizada em ${esc(consultaFmt)} · Ref. ${esc(ref)}</div>
                <div class="cpp-assinatura"><div class="linha"></div>${esc(operador)}<br><span style="font-size:8px;color:#7a8290;">Responsável pela consulta</span></div>
            </div>
        </div>`;

        raiz.innerHTML = html;
        window.print();
    }

    // Botão "🖨️ Imprimir selecionados" dentro do modal — lê os
    // checkboxes marcados, salva a escolha (pra lembrar da próxima vez)
    // e dispara a impressão de verdade.
    function confirmarImprimir() {
        const idsSelecionados = new Set(
            Array.from(document.querySelectorAll('.cip-mi-check:checked')).map(el => el.value)
        );
        try { localStorage.setItem(CIP_IMPRESSAO_LOCALSTORAGE_KEY, JSON.stringify([...idsSelecionados])); }
        catch (e) { /* localStorage indisponível — só não lembra da próxima vez, sem quebrar a impressão */ }
        fecharModalImprimir();
        imprimirConsultaCompleta(idsSelecionados);
    }

    // ────────────────────────────────────────────────────────────────
    // "Preparar busca web" (Webmii, ver webmii_busca.py) — Chromium é
    // baixado sob demanda, não vem no .exe (ver comentário grande em
    // webmii_busca.py). Botão fica desabilitado com "✅ já instalado"
    // quando o servidor confirma que já tem o Chromium nesta máquina.
    async function atualizarStatusWebmii() {
        const btn = document.getElementById('cip-mc-btn-webmii');
        const status = document.getElementById('cip-mc-webmii-status');
        if (!btn || !status) return;
        status.style.color = 'var(--p3-text-muted)';
        status.textContent = 'Verificando...';
        try {
            const r = await P3AtualizadorLocal.webmiiStatus();
            if (r.instalado) {
                btn.disabled = true;
                btn.textContent = '✅ Já instalado';
                status.style.color = '#1e6b34';
                status.textContent = 'Pronto — a busca na web já funciona nas próximas consultas.';
            } else {
                btn.disabled = false;
                btn.textContent = '⬇️ Preparar busca web';
                status.style.color = 'var(--p3-text-muted)';
                status.textContent = 'Ainda não baixado nesta máquina.';
            }
        } catch (e) {
            status.style.color = 'var(--p3-danger)';
            status.textContent = 'Erro ao verificar: ' + e.message;
        }
    }
    async function instalarWebmiiAcao() {
        const btn = document.getElementById('cip-mc-btn-webmii');
        const status = document.getElementById('cip-mc-webmii-status');
        if (!btn || !status) return;
        btn.disabled = true;
        status.style.color = 'var(--p3-text-muted)';
        status.textContent = '⏳ Baixando (~190MB, pode levar alguns minutos)...';
        try {
            const r = await P3AtualizadorLocal.webmiiInstalar();
            if (r.ok) {
                status.style.color = '#1e6b34';
                status.textContent = '✅ ' + (r.mensagem || 'Instalado com sucesso.');
                btn.textContent = '✅ Já instalado';
            } else {
                btn.disabled = false;
                status.style.color = 'var(--p3-danger)';
                status.textContent = '❌ ' + (r.mensagem || 'Falha ao instalar.');
            }
        } catch (e) {
            btn.disabled = false;
            status.style.color = 'var(--p3-danger)';
            status.textContent = 'Erro de conexão: ' + e.message;
        }
    }

    // ────────────────────────────────────────────────────────────────
    // BOOT
    // ────────────────────────────────────────────────────────────────
    document.addEventListener('DOMContentLoaded', async function () {
        if (!requireP2OuAdmin()) return;

        if (!(await P3AtualizadorLocal.disponivel())) {
            document.getElementById('cip-aviso-servidor').style.display = 'block';
        }

        CadLoginModal.montarBadge(document.getElementById('clm-badge-container'));
        document.getElementById('cip-config-link').addEventListener('click', () => CadLoginModal.abrir());
        atualizarStatusWebmii();
        document.getElementById('cip-mc-btn-webmii').addEventListener('click', instalarWebmiiAcao);

        document.getElementById('cip-btn-consultar').addEventListener('click', consultar);
        document.getElementById('cip-btn-imprimir').addEventListener('click', abrirModalImprimir);
        { const bh = document.getElementById('cip-btn-historico'); if (bh) bh.addEventListener('click', abrirHistoricoModal); }
        document.getElementById('cip-mi-confirmar-btn').addEventListener('click', confirmarImprimir);
        document.getElementById('cip-mi-marcar-todos').addEventListener('click', () => {
            document.querySelectorAll('.cip-mi-check').forEach(el => { el.checked = true; });
        });
        document.getElementById('cip-mi-desmarcar-todos').addEventListener('click', () => {
            document.querySelectorAll('.cip-mi-check').forEach(el => { el.checked = false; });
        });
        document.getElementById('cip-input-cpf').addEventListener('keydown', function (e) {
            if (e.key === 'Enter') consultar();
        });
        document.getElementById('cip-input-cpf').addEventListener('input', function (e) {
            e.target.value = e.target.value.replace(/[^\d.\-]/g, '');
        });

        document.querySelectorAll('.cip-modo-btn').forEach(function (b) {
            b.addEventListener('click', () => alternarModoBusca(b.dataset.modo));
        });

        document.getElementById('cip-btn-buscar-nome').addEventListener('click', buscarPorNome);
        ['cip-input-nome', 'cip-input-vulgo', 'cip-input-mae', 'cip-input-pai'].forEach(function (id) {
            document.getElementById(id).addEventListener('keydown', function (e) {
                if (e.key === 'Enter') buscarPorNome();
            });
        });

        let timerFiltro = null;
        [['cip-f-cidade', 'cidade'], ['cip-f-env', 'env'], ['cip-f-tip', 'tip']].forEach(function ([id, k]) {
            const el = document.getElementById(id);
            el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', function () {
                FILTROS[k] = el.value.trim();
                clearTimeout(timerFiltro);
                timerFiltro = setTimeout(aplicarFiltros, 250);
            });
        });
        document.getElementById('cip-f-limpar').addEventListener('click', function () {
            ['cip-f-cidade', 'cip-f-env', 'cip-f-tip'].forEach(id => { document.getElementById(id).value = ''; });
            FILTROS.cidade = FILTROS.env = FILTROS.tip = '';
            aplicarFiltros();
        });
        document.getElementById('cip-aba-generica').addEventListener('click', aoClicarAbaGenerica);

        document.getElementById('cip-btn-buscar-veiculo').addEventListener('click', buscarVeiculoAcao);
        ['cip-input-placa', 'cip-input-chassi'].forEach(function (id) {
            document.getElementById(id).addEventListener('keydown', function (e) {
                if (e.key === 'Enter') buscarVeiculoAcao();
            });
        });

        document.getElementById('cip-btn-buscar-cnpj').addEventListener('click', buscarCnpjAcao);
        document.getElementById('cip-input-cnpj').addEventListener('keydown', function (e) {
            if (e.key === 'Enter') buscarCnpjAcao();
        });

        // Handoff de "🔍 Detalhes" vindo de page/denunciasRecorrentes.html
        // (ver abrirResultadoSalvoEmAba acima) — o resultado completo é
        // grande demais pra ir numa URL, então viaja por sessionStorage;
        // a chave some logo em seguida (é um handoff de 1 uso só, não um
        // cache — recarregar esta página não deve reabrir sozinha).
        let abriuResultadoSalvo = false;
        if (new URLSearchParams(location.search).get('abrirResultadoSalvo') === '1') {
            try {
                const bruto = sessionStorage.getItem('p3_cip_resultado_salvo_handoff');
                sessionStorage.removeItem('p3_cip_resultado_salvo_handoff');
                if (bruto) { abrirResultadoSalvoEmAba(JSON.parse(bruto)); abriuResultadoSalvo = true; }
            } catch (e) {
                console.warn('[consulta-pessoa] falha ao abrir resultado salvo:', e.message);
            }
        }

        // Deep-link "?cpf=..." (02/09/2026) — usado pelo botão "🔎 Consulta
        // Integrada" da aba Cérbero (js/cerbero.js) e pelo Xerife, que abrem
        // esta página numa aba nova já pronta pra consultar o CPF da pessoa.
        // Mesmo caminho de consultar() (preenche o campo e roda a busca
        // normal), então herda a mesma validação/aviso de servidor
        // indisponível. SÓ reconsulta se o handoff do resultado salvo NÃO foi
        // usado (o Xerife manda os dois: ?abrirResultadoSalvo=1&cpf=... — se a
        // aba nova herdou o sessionStorage, abre instantâneo; senão, o cpf
        // reconsulta como reserva).
        const cpfDeepLink = limparCpf(new URLSearchParams(location.search).get('cpf') || '');
        if (!abriuResultadoSalvo && cpfDeepLink.length === 11) {
            alternarModoBusca('cpf');
            document.getElementById('cip-input-cpf').value = formatarCpf(cpfDeepLink);
            consultar();
        }
    });
})();
