// ====================================================================
// Comarcas de Alagoas — mapa Cidade → Comarca → destinatário (capa TCO)
// ====================================================================
// Fonte oficial: TJAL "Comarcas: relação, quantitativo de unidades e
// respectiva jurisdição no Estado de Alagoas" (maio/2024, 54 comarcas) —
// www.tjal.jus.br/apmp/juridicaocomarca16052024.pdf.
//
// Uso: ComarcasAL.resolver('Igaci') -> { comarca, jecrim, orgao, endereco }
//   - jecrim=true  -> comarca COM Juizado Especial Criminal próprio.
//   - orgao: linha do destinatário (editável na tela).
//   - endereco: só preenchido para as comarcas que já temos; demais ''.
(function (global) {
    'use strict';

    // Comarcas COM Juizado Especial Criminal e do Torcedor (TJAL 2024).
    const COM_JECRIM = new Set([
        'Maceió', 'Arapiraca', 'Penedo', 'Delmiro Gouveia', 'Palmeira dos Índios',
        'Rio Largo', 'São Miguel dos Campos', 'Santana do Ipanema', 'União dos Palmares'
    ]);

    // Endereços conhecidos (JECrim / fórum). Demais ficam '' (editável).
    const ENDERECOS = {
        'Maceió': 'Juizado Especial Criminal e do Torcedor — Terminal Rodoviário João Paulo II, 1º piso, Av. Gov. Lamenha Filho, s/n, Maceió/AL, CEP 57043-000',
        'Palmeira dos Índios': 'Juizado Especial Cível e Criminal — Rua Otávio Cavalcante, s/n, Centro, Palmeira dos Índios/AL, CEP 57600-070, 1º andar',
        'União dos Palmares': 'Juizado Especial — BR-104, 45, União dos Palmares/AL, CEP 57800-000'
    };

    // comarca -> municípios abrangidos (jurisdição).
    const COMARCAS = [
        // 3ª entrância
        ['Maceió', ['Maceió']],
        ['Arapiraca', ['Arapiraca', 'Craíbas']],
        ['Penedo', ['Penedo']],
        // 2ª entrância
        ['Atalaia', ['Atalaia']],
        ['Capela', ['Capela']],
        ['Coruripe', ['Coruripe']],
        ['Delmiro Gouveia', ['Delmiro Gouveia']],
        ['Feira Grande', ['Feira Grande', 'Lagoa da Canoa']],
        ['Girau do Ponciano', ['Girau do Ponciano', 'Campo Grande']],
        ['Maragogi', ['Maragogi']],
        ['Marechal Deodoro', ['Marechal Deodoro']],
        ['Mata Grande', ['Mata Grande', 'Inhapi', 'Canapi']],
        ['Murici', ['Murici', 'Branquinha']],
        ['Palmeira dos Índios', ['Palmeira dos Índios', 'Estrela de Alagoas']],
        ['Pão de Açúcar', ['Pão de Açúcar', 'Palestina']],
        ['Pilar', ['Pilar']],
        ['Porto Calvo', ['Porto Calvo', 'Jacuípe', 'Jundiá', 'Japaratinga']],
        ['Rio Largo', ['Rio Largo', 'Messias']],
        ['Santana do Ipanema', ['Santana do Ipanema', 'Olivença', 'Poço das Trincheiras']],
        ['São José da Laje', ['São José da Laje', 'Ibateguara']],
        ['São José da Tapera', ['São José da Tapera', 'Carneiros', 'Senador Rui Palmeira']],
        ['São Luís do Quitunde', ['São Luís do Quitunde', 'São Luiz do Quitunde']],
        ['São Miguel dos Campos', ['São Miguel dos Campos', 'Jequiá da Praia', 'Barra de São Miguel', 'Roteiro']],
        ['União dos Palmares', ['União dos Palmares', 'Santana do Mundaú']],
        ['Viçosa', ['Viçosa', 'Mar Vermelho', 'Chã Preta']],
        // 1ª entrância
        ['Água Branca', ['Água Branca', 'Pariconha']],
        ['Anadia', ['Anadia', "Tanque d'Arca"]],
        ['Batalha', ['Batalha', 'Belo Monte', 'Jacaré dos Homens']],
        ['Boca da Mata', ['Boca da Mata']],
        ['Cacimbinhas', ['Cacimbinhas', 'Minador do Negrão', 'Dois Riachos']],
        ['Cajueiro', ['Cajueiro']],
        ['Campo Alegre', ['Campo Alegre']],
        ['Colônia Leopoldina', ['Colônia Leopoldina', 'Campestre', 'Novo Lino']],
        ['Igaci', ['Igaci']],
        ['Igreja Nova', ['Igreja Nova']],
        ['Joaquim Gomes', ['Joaquim Gomes', 'Flexeiras']],
        ['Junqueiro', ['Junqueiro']],
        ['Limoeiro de Anadia', ['Limoeiro de Anadia']],
        ['Major Isidoro', ['Major Isidoro', 'Jaramataia']],
        ['Maravilha', ['Maravilha', 'Ouro Branco']],
        ['Maribondo', ['Maribondo', 'Pindoba']],
        ['Matriz de Camaragibe', ['Matriz de Camaragibe']],
        ["Olho d'Água das Flores", ["Olho d'Água das Flores", 'Monteirópolis']],
        ['Paripueira', ['Paripueira', 'Barra de Santo Antônio']],
        ['Passo de Camaragibe', ['Passo de Camaragibe', 'São Miguel dos Milagres', 'Porto de Pedras']],
        ['Piaçabuçu', ['Piaçabuçu', 'Feliz Deserto']],
        ['Piranhas', ['Piranhas', "Olho D'Água do Casado"]],
        ['Porto Real do Colégio', ['Porto Real do Colégio', 'São Brás', "Olho d'Água Grande"]],
        ['Quebrangulo', ['Quebrangulo', 'Paulo Jacinto']],
        ['São Sebastião', ['São Sebastião']],
        ['Santa Luzia do Norte', ['Santa Luzia do Norte', 'Satuba', 'Coqueiro Seco']],
        ['Taquarana', ['Taquarana', 'Belém', 'Coité do Nóia']],
        ['Teotônio Vilela', ['Teotônio Vilela']],
        ['Traipu', ['Traipu']]
    ];

    function norm(s) {
        return (s || '').toString().normalize('NFD').replace(/[̀-ͯ]/g, '')
            .toUpperCase().replace(/[^A-Z0-9]/g, ' ').replace(/\s+/g, ' ').trim();
    }

    // município normalizado -> comarca
    const MAPA = {};
    COMARCAS.forEach(function (ent) {
        const comarca = ent[0];
        ent[1].forEach(function (m) { MAPA[norm(m)] = comarca; });
    });

    // Lista de comarcas (para selects/edição).
    const LISTA = COMARCAS.map(function (e) { return e[0]; });

    function orgaoDe(comarca) {
        if (!comarca) return '';
        return (COM_JECRIM.has(comarca) ? 'Juizado Especial Criminal da Comarca de ' : 'Juízo de Direito da Comarca de ') + comarca;
    }

    function resolver(cidade) {
        const comarca = MAPA[norm(cidade)] || '';
        return {
            cidade: cidade || '',
            comarca: comarca,                       // '' se não achou
            jecrim: comarca ? COM_JECRIM.has(comarca) : false,
            orgao: orgaoDe(comarca),                // linha do destinatário
            endereco: (comarca && ENDERECOS[comarca]) || ''
        };
    }

    global.ComarcasAL = {
        resolver: resolver,
        orgaoDe: orgaoDe,
        lista: LISTA,
        comJecrim: COM_JECRIM,
        enderecos: ENDERECOS
    };
})(typeof window !== 'undefined' ? window : this);
