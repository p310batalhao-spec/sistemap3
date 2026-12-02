// ====================================================================
// MATERIAIS APREENDIDOS — tela dinâmica
// ====================================================================
// A tabela e o formulário são montados a partir das COLUNAS que o Apps
// Script da UNIDADE retornar (action=read). Assim o 10º BPM mostra as 23
// colunas da aba "PLAN DADOS COMPLETOS" e outra unidade (com menos
// colunas na planilha dela) continua funcionando sem código duplicado.
//
// Regras de exibição pedidas:
//   • esconder a coluna de ID (chave) na tabela — fica só no formulário;
//   • mostrar normalmente "STATUS ESAJ" (é só mais uma coluna retornada);
//   • destacar as linhas PENDENTE recentes;
//   • CRUD completo (criar / editar / excluir), mantendo o sync e-SAJ.
// ====================================================================

let DATABASE_WEBAPP_URL = null;     // definido em runtime pela unidade (session.js)
let MOVIMENTACAO_WEBAPP_URL = null; // sync e-SAJ (action=sincronizar)

let allMateriais = [];
let filtradosAtivos = null;

// Metadados derivados dos dados retornados:
let COLUNAS = [];        // ordem das colunas
let PK = 'ID';           // coluna chave primária (escondida na tabela)
let COL_STATUS = null;   // "situação" do material (DEVOLVIDO, A DEVOLVER…)
let COL_DATA = null;     // data de referência (ordenação / contadores)

const sidebar = document.getElementById('form-materiais');
const overlay = document.getElementById('overlay-sidebar');

// Opções fixas conhecidas (quando a coluna existir, vira <select>).
const OPCOES_CATEGORIA = ['Aparelho de Som', 'Arma Branca', 'Cano de Escape', 'Materiais Diversos'];
const OPCOES_LOCAL = ['CISP - Palmeira dos Índios', 'CISP - Maribondo', 'Fiel Depositário Civil', 'Guarda Civil Municipal de Palmeira dos Índios'];
// STATUS ESAJ = status processual (e-SAJ/DataJud). O sync pode gravar
// valores livres (ex.: "CONCLUSO PARA JULGAMENTO (09/01/2026)"); montarSelect
// adiciona o valor atual quando não estiver na lista, pra exibir certo.
const OPCOES_STATUS_ESAJ = ['PENDENTE', 'PROTOCOLADO-ESAJ', 'ARQUIVADO', 'JULGADO-ESAJ', 'BAIXADO-ESAJ', 'SUSPENSO-ESAJ'];
// SITUAÇÃO = situação de guarda do material (dispara os termos: A DEVOLVER,
// FIEL DEPOSITÁRIO; ARQUIVADO/DEVOLVIDO também ficam disponíveis).
const OPCOES_SITUACAO = ['APREENDIDO', 'A DEVOLVER', 'DEVOLVIDO', 'ARQUIVADO', 'DESTRUÍDO', 'FIEL DEPOSITÁRIO', 'EM TRÂNSITO'];

// ====================================================================
// LOGIN E RELÓGIO
// ====================================================================
function checkLogin() {
    const graduacao = localStorage.getItem('userGraduacao');
    const nomeGuerra = localStorage.getItem('userNomeGuerra');
    const userInfoEl = document.getElementById('user-info');
    if (graduacao && nomeGuerra) {
        if (userInfoEl) userInfoEl.innerHTML = `<p>Bem Vindo(a):</p><p class="user-nome">${graduacao} ${nomeGuerra}</p>`;
    } else {
        alert('Sessão expirada ou não iniciada. Redirecionando para a tela de Login.');
        window.location.href = '../page/login.html';
    }
}

function atualizarRelogio() {
    const agora = new Date();
    const opcoesData = { weekday: 'short', day: '2-digit', month: 'long', year: 'numeric' };
    const dataFormatada = agora.toLocaleDateString('pt-BR', opcoesData);
    const horaFormatada = agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const el = document.getElementById('relogio');
    if (el) el.innerHTML = `${dataFormatada} <br> ${horaFormatada}`;
}

// ====================================================================
// HELPERS DE COLUNA
// ====================================================================
function norm(s) { return String(s || '').trim().toUpperCase(); }

// coluna de data? (qualquer cabeçalho começando com "DATA")
function ehColunaData(col) { return norm(col).startsWith('DATA'); }

// coluna que é "situação/status editável" do material
function ehColunaSituacao(col) { const n = norm(col); return n === 'SITUAÇÃO' || n === 'SITUACAO' || n === 'STATUS'; }

// coluna preenchida pelo robô e-SAJ (não editar à toa, mas deixo editável)
function ehColunaStatusEsaj(col) { return norm(col) === 'STATUS ESAJ'; }

function ehColunaEsaj(col) { return norm(col) === 'ESAJ'; }
function ehColunaCategoria(col) { return norm(col) === 'CATEGORIA'; }
function ehColunaLocal(col) { return norm(col).indexOf('LOCAL') > -1; }
function ehChave(col) { const n = norm(col); return n === 'ID' || n === 'IDMATERIAL'; }

// Descobre PK / coluna de status / coluna de data a partir das colunas.
function definirMetadados(colunas) {
    COLUNAS = colunas.slice();
    PK = colunas.find(c => norm(c) === 'ID') || colunas.find(c => norm(c) === 'IDMATERIAL') || colunas[0];
    COL_STATUS = colunas.find(c => norm(c) === 'SITUAÇÃO' || norm(c) === 'SITUACAO')
        || colunas.find(c => norm(c) === 'STATUS') || null;
    COL_DATA = colunas.find(c => norm(c) === 'DATA OCORRENCIA' || norm(c) === 'DATA OCORRÊNCIA')
        || colunas.find(c => norm(c) === 'DATA') || colunas.find(ehColunaData) || null;
}

// dd/MM/yyyy -> Date (para ordenar / medir recência). Aceita yyyy-mm-dd também.
function parseDataBR(str) {
    if (!str) return null;
    const s = String(str).trim();
    let m = s.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
    if (m) return new Date(+m[3], +m[2] - 1, +m[1]);
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(+m[1], +m[2] - 1, +m[3]);
    const d = new Date(s);
    return isNaN(d) ? null : d;
}

// ====================================================================
// CARREGAR DADOS
// ====================================================================
async function fetchData() {
    const msgCarregamento = document.getElementById('mensagem-carregamento');
    try {
        if (msgCarregamento) { msgCarregamento.style.display = 'block'; msgCarregamento.textContent = 'Carregando dados, aguarde...'; }

        const response = await fetch(`${DATABASE_WEBAPP_URL}?action=read`);
        if (!response.ok) throw new Error('Erro ao acessar Google Sheets via Apps Script');

        const data = await response.json();
        if (data && data.status === 'error') throw new Error(data.message);

        if (!data || !Array.isArray(data)) {
            allMateriais = [];
        } else {
            allMateriais = data;
        }

        // Descobre as colunas: do 1º registro; se vazio, pede ao endpoint headers.
        let colunas = allMateriais.length ? Object.keys(allMateriais[0]) : [];
        if (!colunas.length) {
            try {
                const rh = await fetch(`${DATABASE_WEBAPP_URL}?action=headers`);
                const jh = await rh.json();
                if (jh && Array.isArray(jh.headers)) colunas = jh.headers;
            } catch (e) { /* segue sem cabeçalho */ }
        }
        definirMetadados(colunas);

        // Ordena por data desc quando houver coluna de data
        if (COL_DATA) {
            allMateriais.sort((a, b) => {
                const da = parseDataBR(a[COL_DATA]), db = parseDataBR(b[COL_DATA]);
                return (db ? db.getTime() : 0) - (da ? da.getTime() : 0);
            });
        }

        montarCabecalho();
        montarFiltroTipos();
        renderTable(allMateriais);
        loadTotalCounts();
        if (msgCarregamento) msgCarregamento.style.display = 'none';
    } catch (error) {
        console.error('Erro ao buscar dados:', error);
        if (msgCarregamento) { msgCarregamento.style.display = 'block'; msgCarregamento.textContent = 'Erro ao carregar dados. Verifique a conexão.'; }
    }
}

// ====================================================================
// CABEÇALHO DINÂMICO
// ====================================================================
// Coluna fixada em 2º lugar (logo após AÇÕES): preferimos "STATUS ESAJ";
// se a unidade não tiver essa coluna, cai para a situação (COL_STATUS).
function colunaFixa() {
    return COLUNAS.find(ehColunaStatusEsaj) || COL_STATUS || null;
}

// Ordem de exibição: a coluna fixa (STATUS ESAJ) vem primeiro entre as
// colunas de dados; o resto segue a ordem original. O ID fica escondido.
// (AÇÕES é renderizada à parte, sempre como 1ª coluna da tabela.)
function colunasOrdenadas() {
    let cols = COLUNAS.filter(c => !ehChave(c));
    const fixa = colunaFixa();
    if (fixa && cols.indexOf(fixa) > -1) {
        cols = [fixa].concat(cols.filter(c => c !== fixa));
    }
    return cols;
}

function montarCabecalho() {
    const tr = document.getElementById('tabela-head-row');
    if (!tr) return;
    tr.innerHTML = '';
    const thAcoes = document.createElement('th');
    thAcoes.textContent = 'AÇÕES';
    tr.appendChild(thAcoes);
    colunasOrdenadas().forEach(col => {
        const th = document.createElement('th');
        th.textContent = col;
        tr.appendChild(th);
    });
}

function montarFiltroTipos() {
    const sel = document.getElementById('filtro-tipo');
    if (!sel) return;
    sel.innerHTML = '<option value="">Selecione o campo</option>';
    colunasOrdenadas().forEach(col => {
        const o = document.createElement('option');
        o.value = col; o.textContent = col;
        sel.appendChild(o);
    });
}

// ====================================================================
// TABELA
// ====================================================================
// Categoria de cor do card de status, por palavra-chave do valor.
//   verde = peticionado/protocolado · azul = devolvido ·
//   preto = arquivado · laranja = pendente · cinza = demais.
function categoriaStatus(valor) {
    const n = norm(valor);
    if (!n) return '';
    if (n.indexOf('PENDENTE') > -1) return 'laranja';
    if (n.indexOf('ARQUIV') > -1) return 'preto';
    if (n.indexOf('DEVOLVID') > -1) return 'azul';          // DEVOLVIDO (não "A DEVOLVER")
    if (n.indexOf('PETICION') > -1 || n.indexOf('PROTOCOL') > -1) return 'verde';
    return 'cinza';
}

function cardStatusHTML(valor) {
    if (!valor) return '';
    return '<span class="status-card ' + categoriaStatus(valor) + '">' + valor + '</span>';
}

function renderTable(dataToRender) {
    const tbody = document.querySelector('#tabela-materiais tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    const cols = colunasOrdenadas();

    (dataToRender || []).forEach(function (item) {
        const row = tbody.insertRow();

        // 1ª coluna: AÇÕES
        const acoesCell = row.insertCell();
        acoesCell.style.cssText = 'display:flex; gap:5px; flex-wrap:wrap;';

        const btnEditar = document.createElement('button');
        btnEditar.className = 'btn-editar-sidebar';
        btnEditar.style.cssText = 'background:#2c3e50; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer;';
        btnEditar.textContent = 'Editar';
        btnEditar.onclick = () => toggleSidebar(true, item);
        acoesCell.appendChild(btnEditar);

        const situacao = COL_STATUS ? norm(item[COL_STATUS]) : '';
        if (situacao === 'A DEVOLVER') {
            const btnTermo = document.createElement('button');
            btnTermo.style.cssText = 'background:#e67e22; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold;';
            btnTermo.textContent = 'TERMO';
            btnTermo.onclick = () => gerarTermo(item);
            acoesCell.appendChild(btnTermo);
        }
        if (situacao === 'FIEL DEPOSITÁRIO') {
            const btnFiel = document.createElement('button');
            btnFiel.style.cssText = 'background:#e67e22; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer; font-weight:bold;';
            btnFiel.textContent = 'TERMO FIEL DEP.';
            btnFiel.onclick = () => { localStorage.setItem('dadosTermoFiel', JSON.stringify(item)); window.open('termo_fiel.html', '_blank'); };
            acoesCell.appendChild(btnFiel);
        }

        const btnExcluir = document.createElement('button');
        btnExcluir.style.cssText = 'background:#c0392b; color:white; border:none; padding:5px 10px; border-radius:4px; cursor:pointer;';
        btnExcluir.textContent = 'Excluir';
        btnExcluir.onclick = () => excluirMaterial(item);
        acoesCell.appendChild(btnExcluir);

        // Demais colunas (STATUS/situação primeiro, depois o resto)
        cols.forEach(function (col) {
            const cell = row.insertCell();
            const valor = item[col] != null ? item[col] : '';
            if (ehColunaSituacao(col) || ehColunaStatusEsaj(col)) {
                cell.innerHTML = cardStatusHTML(valor);
            } else if (ehColunaEsaj(col) && valor) {
                const numLimpo = String(valor).replace(/\D/g, '');
                cell.innerHTML = `<a href="https://www2.tjal.jus.br/cpopg/search.do?conversationId=&cbPesquisa=NUMPROC&dadosConsulta.valorConsulta=${numLimpo}&numeroDigitado=${numLimpo}" target="_blank" style="color:#1a3d5d; font-weight:bold; text-decoration:underline;">${valor}</a>`;
            } else {
                cell.textContent = valor;
            }
        });
    });
}

// ====================================================================
// FORMULÁRIO DINÂMICO
// ====================================================================
function criarCampo(col, valor) {
    const wrap = document.createElement('div');
    wrap.className = 'formulario';
    const p = document.createElement('p');
    p.textContent = col;
    wrap.appendChild(p);

    let input;
    if (ehColunaCategoria(col)) {
        input = montarSelect(OPCOES_CATEGORIA, valor, 'Selecione a categoria');
    } else if (ehColunaLocal(col)) {
        input = montarSelect(OPCOES_LOCAL, valor, 'Selecione o local');
    } else if (ehColunaStatusEsaj(col)) {
        // STATUS ESAJ = status processual (PENDENTE, PROTOCOLADO, etc.).
        input = montarSelect(OPCOES_STATUS_ESAJ, valor, 'Selecione o status');
    } else if (ehColunaSituacao(col)) {
        // SITUAÇÃO = situação de guarda (APREENDIDO, DEVOLVIDO, etc.).
        input = montarSelect(OPCOES_SITUACAO, valor, 'Selecione a situação');
    } else if (ehColunaData(col)) {
        input = document.createElement('input');
        input.type = 'date';
        input.value = formatarDataParaInput(valor);
    } else {
        input = document.createElement('input');
        input.type = 'text';
        input.value = valor != null ? valor : '';
    }
    input.dataset.col = col;
    wrap.appendChild(input);
    return wrap;
}

function montarSelect(opcoes, valorAtual, placeholder) {
    const sel = document.createElement('select');
    const vazio = document.createElement('option');
    vazio.value = ''; vazio.textContent = placeholder || 'Selecione';
    sel.appendChild(vazio);
    const lista = opcoes.slice();
    // garante que o valor atual apareça mesmo se não estiver na lista fixa
    if (valorAtual && lista.indexOf(valorAtual) === -1) lista.push(valorAtual);
    lista.forEach(opt => {
        const o = document.createElement('option');
        o.value = opt; o.textContent = opt;
        sel.appendChild(o);
    });
    sel.value = valorAtual || '';
    return sel;
}

function montarFormulario(item) {
    const cont = document.getElementById('form-campos');
    if (!cont) return;
    cont.innerHTML = '';
    COLUNAS.forEach(col => {
        if (ehChave(col)) return; // ID fica só no hidden
        cont.appendChild(criarCampo(col, item ? item[col] : ''));
    });
}

// ====================================================================
// SALVAR (create / update)
// ====================================================================
async function salvarDados(e) {
    e.preventDefault();
    const btn = document.getElementById('btn-salvar-form');
    btn.disabled = true;
    btn.textContent = 'Processando...';

    const id = document.getElementById('form-id').value;
    const acao = id ? 'update' : 'create';

    const urlParams = new URLSearchParams();
    urlParams.append(PK, id || Date.now().toString());

    document.querySelectorAll('#form-campos [data-col]').forEach(el => {
        let v = el.value;
        if (el.type === 'date' && v) v = inputParaDataBR(v); // yyyy-mm-dd -> dd/MM/yyyy
        urlParams.append(el.dataset.col, v);
    });

    try {
        const res = await fetch(`${DATABASE_WEBAPP_URL}?action=${acao}`, {
            method: 'POST', mode: 'cors',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: urlParams.toString()
        });
        if (!res.ok) throw new Error('Erro ao salvar na planilha: ' + res.status);
        const resultadoJson = await res.json();
        if (resultadoJson.status === 'error') throw new Error(resultadoJson.message);

        alert('Operação realizada com sucesso!');
        toggleSidebar(false);
        setTimeout(fetchData, 800);
    } catch (error) {
        console.error('Erro ao salvar:', error);
        alert('Erro ao salvar: ' + error.message);
    } finally {
        btn.disabled = false;
        btn.textContent = 'SALVAR DADOS';
    }
}

// ====================================================================
// EXCLUIR
// ====================================================================
async function excluirMaterial(item) {
    const id = item[PK];
    if (!id) { alert('Registro sem ID — não é possível excluir.'); return; }
    if (!confirm('Excluir este material definitivamente da planilha?')) return;

    const urlParams = new URLSearchParams();
    urlParams.append(PK, id);
    try {
        const res = await fetch(`${DATABASE_WEBAPP_URL}?action=delete`, {
            method: 'POST', mode: 'cors',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: urlParams.toString()
        });
        const j = await res.json();
        if (j.status === 'error') throw new Error(j.message);
        alert('Material excluído.');
        setTimeout(fetchData, 600);
    } catch (e) {
        console.error('Erro ao excluir:', e);
        alert('Erro ao excluir: ' + e.message);
    }
}

// ====================================================================
// CONTADORES
// ====================================================================
function loadTotalCounts() {
    const agora = new Date();
    const anoAtual = agora.getFullYear().toString();
    const anoAnterior = (agora.getFullYear() - 1).toString();

    const estaDevolvido = (item) => COL_STATUS && norm(item[COL_STATUS]) === 'DEVOLVIDO';
    const ativos = allMateriais.filter(item => !estaDevolvido(item));

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('total-materiais', ativos.length);

    const noAno = (item, ano) => COL_DATA && String(item[COL_DATA] || '').indexOf(ano) > -1;
    set('total-ano-atual', ativos.filter(i => noAno(i, anoAtual)).length);
    set('total-ano-anterior', ativos.filter(i => noAno(i, anoAnterior)).length);
    set('total-devolvidos', allMateriais.filter(estaDevolvido).length);
}

// ====================================================================
// FILTROS
// ====================================================================
function aplicarFiltro() {
    const campo = document.getElementById('filtro-tipo').value;
    const busca = document.getElementById('filtro-valor-text').value.toLowerCase().trim();
    if (!campo || !busca) { alert('Selecione um campo e digite um valor.'); return; }
    filtradosAtivos = allMateriais.filter(i => String(i[campo] || '').toLowerCase().indexOf(busca) > -1);
    renderTable(filtradosAtivos);
    document.getElementById('btn-limpar-filtro').style.display = 'inline-block';
}

function limparFiltro() {
    document.getElementById('filtro-tipo').value = '';
    document.getElementById('filtro-valor-text').value = '';
    document.getElementById('btn-limpar-filtro').style.display = 'none';
    filtradosAtivos = null;
    renderTable(allMateriais);
}

// ====================================================================
// IMPRESSÃO
// ====================================================================
function imprimirTabela() {
    const dados = filtradosAtivos ? filtradosAtivos : allMateriais;
    if (!dados.length) return alert('Não há dados para imprimir.');
    localStorage.setItem('dadosParaImpressao', JSON.stringify(dados));
    window.open('../relatorios/relatoriomateriais.html', '_blank');
}

// ====================================================================
// SINCRONIZAÇÃO E-SAJ
// ====================================================================
function ligarSincronizacaoEsaj() {
    const btnSinc = document.getElementById('btn-sincronizar-esaj');
    if (!btnSinc) return;
    btnSinc.onclick = async function () {
        const btn = this;
        if (!confirm('Deseja atualizar os status via API DataJud? Isso pode levar alguns minutos.')) return;
        btn.disabled = true;
        btn.innerHTML = `<img width="20" height="20" src="https://img.icons8.com/material-outlined/24/ffffff/refresh.png"/> Sincronizando...`;
        try {
            const url = MOVIMENTACAO_WEBAPP_URL + '?action=sincronizar';
            const response = await fetch(url, { method: 'GET', redirect: 'follow' });
            const texto = await response.text();
            alert('✅ ' + texto);
            await fetchData();
        } catch (e) {
            console.error('Erro na sincronização:', e);
            alert('Erro ao sincronizar: ' + e.message);
        } finally {
            btn.disabled = false;
            btn.innerHTML = `<img width="20" height="20" src="https://img.icons8.com/material-outlined/24/ffffff/refresh.png"/> Sincronizar e-SAJ`;
        }
    };
}

// ====================================================================
// SIDEBAR
// ====================================================================
function toggleSidebar(show, data) {
    if (!sidebar) return;
    if (show) {
        sidebar.reset();
        document.getElementById('form-id').value = (data && data[PK]) ? data[PK] : '';
        montarFormulario(data || null);
        sidebar.classList.add('active');
        if (overlay) overlay.classList.add('active');
    } else {
        sidebar.classList.remove('active');
        if (overlay) overlay.classList.remove('active');
    }
}

function formatarDataParaInput(dataStr) {
    if (!dataStr) return '';
    const s = String(dataStr);
    if (s.indexOf('/') > -1) { const p = s.split('/'); return p[2] + '-' + p[1] + '-' + p[0]; }
    return s; // já yyyy-mm-dd
}

function inputParaDataBR(v) {
    const p = String(v).split('-');
    if (p.length === 3) return p[2] + '/' + p[1] + '/' + p[0];
    return v;
}

function gerarTermo(item) {
    localStorage.setItem('dadosTermo', JSON.stringify(item));
    window.open('../termos/termo_devolucao.html', '_blank');
}

function efetuarLogout() {
    localStorage.clear();
    window.location.href = '../page/login.html';
}

// ====================================================================
// ESTILO (cards coloridos de status) — injetado p/ não depender do CSS
// ====================================================================
function injetarEstilos() {
    if (document.getElementById('materiais-estilo-dinamico')) return;
    const st = document.createElement('style');
    st.id = 'materiais-estilo-dinamico';
    st.textContent = `
      .status-card { display:inline-block; padding:4px 10px; border-radius:6px; font-weight:700; font-size:.72rem; line-height:1.3; color:#fff; white-space:nowrap; }
      .status-card.verde  { background:#27ae60; }  /* peticionado / protocolado */
      .status-card.azul   { background:#2980b9; }  /* devolvido */
      .status-card.preto  { background:#2c3e50; }  /* arquivado */
      .status-card.laranja{ background:#e67e22; }  /* pendente */
      .status-card.cinza  { background:#7f8c8d; }  /* demais */
    `;
    document.head.appendChild(st);
}

// ====================================================================
// INICIALIZAÇÃO
// ====================================================================
document.addEventListener('DOMContentLoaded', async function () {
    checkLogin();
    injetarEstilos();

    const btnLogout = document.getElementById('btn-logout');
    if (btnLogout) btnLogout.onclick = efetuarLogout;

    const cfg = await P3.loadUnidadeConfig();
    DATABASE_WEBAPP_URL = cfg.gas.MATERIAIS;
    MOVIMENTACAO_WEBAPP_URL = cfg.gas.MATERIAIS_MOVIMENTACAO;

    atualizarRelogio();
    setInterval(atualizarRelogio, 1000);
    fetchData();

    document.getElementById('btn-adicionar-cadastro').onclick = () => toggleSidebar(true);
    document.getElementById('btn-fechar-sidebar').onclick = () => toggleSidebar(false);
    if (overlay) overlay.onclick = () => toggleSidebar(false);
    sidebar.onsubmit = salvarDados;
    document.getElementById('btn-aplicar-filtro').onclick = aplicarFiltro;
    document.getElementById('btn-limpar-filtro').onclick = limparFiltro;
    document.getElementById('btn-imprimir').onclick = imprimirTabela;
    ligarSincronizacaoEsaj();
});
